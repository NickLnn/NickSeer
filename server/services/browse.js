// The Movies and TV pages: every title with filters, the Top 250 with what this
// person has and has seen, a picture for each genre, and for TV the seasons that
// are missing from the library.
//
// Seen or not is only ever the asking person's own (finder.personOf). TMDB does the
// genres, years, length and order; the library, what was seen and the IMDb score are
// checked here, so a page of answers can take more than one page from TMDB.
import tmdb from './tmdb.js';
import ratings from './ratings.js';
import imdbdata from './imdbdata.js';
import finder from '../recommend/finder.js';
import { briefOf } from '../recommend/engine.js';
import plex from './plex.js';
import arr from './arr.js';
import watched from './watched.js';
import { load } from '../config.js';
import { normalizeSeasons } from '../lib/seasons.js';
import { cached, get, TTL_DAY } from '../lib/cache.js';
import { mapLimit } from '../lib/async.js';

export const GENRES = [[28, 'Action', ['action']], [12, 'Adventure', ['adventure']], [16, 'Animation', ['animation', 'anime']], [35, 'Comedy', ['comedy']], [80, 'Crime', ['crime']], [99, 'Documentary', ['documentary']], [18, 'Drama', ['drama']], [10751, 'Family', ['family', 'children']], [14, 'Fantasy', ['fantasy']],
  [36, 'History', ['history']], [27, 'Horror', ['horror']], [9648, 'Mystery', ['mystery']], [10749, 'Romance', ['romance']], [878, 'Science fiction', ['science fiction', 'sci-fi']], [53, 'Thriller', ['thriller']], [10752, 'War', ['war']], [37, 'Western', ['western']]];
const TV_GENRES = [[10759, 'Action and adventure', ['action', 'adventure', 'action/adventure', 'action & adventure']], [16, 'Animation', ['animation', 'anime']], [35, 'Comedy', ['comedy']], [80, 'Crime', ['crime']], [99, 'Documentary', ['documentary']], [18, 'Drama', ['drama']], [10751, 'Family', ['family']], [10762, 'Kids', ['children', 'kids']],
  [9648, 'Mystery', ['mystery']], [10764, 'Reality', ['reality']], [10765, 'Sci-fi and fantasy', ['science fiction', 'sci-fi', 'fantasy', 'sci-fi & fantasy']], [10768, 'War and politics', ['war', 'politics', 'war & politics']], [37, 'Western', ['western']]];
const genresOf = (media) => (media === 'tv' ? TV_GENRES : GENRES);
const NOT_SERIES = '10763|10766|10767';   // news, soaps and talk shows fill "most popular"
const TILES = { movie: [28, 35, 53, 878, 16, 18, 27, 10749], tv: [10759, 35, 80, 10765, 16, 18, 9648, 99] };
const PAGE = 36, LOOK = 8;           // titles in one answer; pages of TMDB read for it at most
const FIRST_YEAR = 1920;
const today = () => new Date().toISOString().slice(0, 10);
const yearOf = (c) => Number(String(c.release_date || c.first_air_date || c.year || '').slice(0, 4)) || 0;
const card = (media, c, more) => ({ id: c.id, media, title: c.title || c.name, year: String(yearOf(c) || ''), overview: c.overview || '', poster: tmdb.img(c.poster_path), backdrop: tmdb.img(c.backdrop_path, 'w1280'), rating: c.vote_average || null, ...more });

// Only what the page can ask for; anything else falls back to "no filter".
export function clean(q = {}, media = 'movie') {
  const now = new Date().getFullYear(), num = (v, lo, hi) => { const n = Math.floor(Number(v)); return n >= lo && n <= hi ? n : 0; };
  let from = num(q.from, FIRST_YEAR, now), to = num(q.to, FIRST_YEAR, now);
  if (from && to && from > to) [from, to] = [to, from];
  const imdb = Number(q.imdb);
  return { genre: genresOf(media).find((g) => g[0] === Number(q.genre))?.[0] || 0, show: ['new', 'own', 'unseen'].includes(q.show) ? q.show : 'all', from, to, imdb: imdb >= 1 && imdb <= 9.5 ? Math.round(imdb * 2) / 2 : 0,
    length: media === 'movie' && [90, 120].includes(Number(q.length)) ? Number(q.length) : 0, state: media === 'tv' && ['running', 'ended', 'mini'].includes(q.state) ? q.state : '', sort: ['new', 'best'].includes(q.sort) ? q.sort : 'pop', page: Math.max(1, num(q.page, 1, 500)) };
}

// What Plex has. The order "most popular" is by how many people voted on IMDb.
async function fromLibrary(media, s, me) {
  const names = genresOf(media).find((g) => g[0] === s.genre)?.[2], out = [], had = new Set(), imdbOf = new Map();
  for (const [k, e] of Object.entries(me.map || {})) {
    if (k.startsWith('imdb:')) { imdbOf.set(e.ratingKey, k.slice(5)); continue; }
    const m = (media === 'tv' ? /^tv:(\d+)$/ : /^movie:(\d+)$/).exec(k);
    if (!m || !me.visible(e) || had.has(e.ratingKey)) continue;
    const y = Number(e.year) || 0;
    if (names && !(e.genres || []).some((g) => names.includes(g.toLowerCase()))) continue;
    if ((s.from && y < s.from) || (s.to && (!y || y > s.to))) continue;
    had.add(e.ratingKey); out.push({ id: Number(m[1]), key: e.ratingKey, title: e.title, year: y, score: Number(e.score) || 0 });
  }
  let list = out;
  if (s.imdb || s.sort !== 'new') list = await mapLimit(out, 12, async (c) => {
    // Plex knows most IMDb numbers; TMDB is only asked when the score decides.
    const no = imdbOf.get(c.key), r = no ? await imdbdata.lookup(no).catch(() => null) : s.imdb ? await ratings.scoreOf(media, c.id) : null;
    return { ...c, imdb: r?.rating || 0, votes: r?.votes || 0 };
  });
  if (s.imdb) list = list.filter((c) => c.imdb >= s.imdb);
  if (s.length) list = (await mapLimit(list, 8, async (c) => { const b = await briefOf('movie', c.id).catch(() => null); return b?.minutes && b.minutes <= s.length ? c : null; })).filter(Boolean);
  if (s.state) list = (await mapLimit(list, 8, async (c) => { const f = await facts(c.id).catch(() => null); return f && isState(f, s.state) ? c : null; })).filter(Boolean);
  list.sort((a, b) => (s.sort === 'new' ? b.year - a.year : s.sort === 'best' ? b.imdb - a.imdb : b.votes - a.votes) || b.score - a.score || a.title.localeCompare(b.title));
  const at = (s.page - 1) * PAGE;
  const items = await mapLimit(list.slice(at, at + PAGE), 8, async (c) => { const b = await briefOf(media, c.id).catch(() => null); return b ? card(media, { ...b, id: c.id }, { inLibrary: true }) : { id: c.id, media, title: c.title, year: String(c.year || ''), inLibrary: true }; });
  return { items, total: list.length, next: at + PAGE < list.length ? s.page + 1 : null };
}

const list = (p, media = 'movie') => cached(`browse:${media === 'tv' ? 'tv:' : ''}${JSON.stringify(p)}`, TTL_DAY / 4, async () => { const d = await tmdb.discover(media, p); return { results: d.results || [], pages: Math.min(500, d.total_pages || 0), total: d.total_results || 0 }; });

async function search(media, userId, q, who = null) {
  const tv = media === 'tv', s = clean(q, media), me = who || await finder.personOf(userId);
  if (s.show === 'own') return { ...(await fromLibrary(media, s, me)), spec: s };
  const day = tv ? 'first_air_date' : 'primary_release_date', votes = tv ? { best: 300, new: 5, pop: 200 } : { best: 500, new: 20, pop: 50 };
  const p = { include_adult: 'false', sort_by: { pop: 'popularity.desc', new: day + '.desc', best: 'vote_average.desc' }[s.sort], 'vote_count.gte': votes[s.sort], [day + '.lte']: s.to && s.to < new Date().getFullYear() ? `${s.to}-12-31` : today() };
  if (s.genre) p.with_genres = s.genre;
  if (tv) p.without_genres = NOT_SERIES;
  if (s.state) Object.assign(p, { running: { with_status: '0' }, ended: { with_status: '3|4' }, mini: { with_type: '2' } }[s.state]);
  if (s.from) p[day + '.gte'] = `${s.from}-01-01`;
  if (s.length) { p['with_runtime.lte'] = s.length; p['with_runtime.gte'] = 40; }
  // TMDB's own score is close to IMDb's: it keeps the pages to look through few.
  if (s.imdb) p['vote_average.gte'] = Math.max(0, s.imdb - 1);
  const items = [], had = new Set();
  let page = s.page, pages = 0, total = 0;
  for (let n = 0; n < LOOK && items.length < PAGE; n++, page++) {
    const d = await list({ ...p, page }, media); pages = d.pages; total = d.total;
    const fits = await mapLimit(d.results, 8, async (c) => {
      if (!c.poster_path || !(c.title || c.name)) return null;
      const own = me.owned({ ...c, media });
      if ((s.show === 'new' && own) || (s.show === 'unseen' && me.seenIt({ ...c, media }, me.entryOf({ ...c, media })))) return null;
      if (s.imdb && !((await ratings.scoreOf(media, c.id))?.rating >= s.imdb)) return null;
      return card(media, c, { inLibrary: own });
    });
    for (const c of fits) if (c && !had.has(c.id)) { had.add(c.id); items.push(c); }
    if (page >= pages) { page++; break; }
  }
  // A number only when it is a true one: the library, what was seen and the IMDb
  // score are not known to TMDB.
  return { items, total: s.show === 'all' && !s.imdb ? total : null, next: page <= pages ? page : null, unknown: !!me.mixed, spec: s };
}

export const movies = (userId, q, who) => search('movie', userId, q, who);
export const shows = (userId, q, who) => search('tv', userId, q, who);

// The list itself comes from the route; here: what is on Plex and what they finished.
export async function top(userId, chart, who = null, media = 'movie') {
  const me = who || await finder.personOf(userId).catch(() => null);
  // Of a series: at least one episode watched to the end.
  const items = chart.map((c) => { const b = get(`brief:v2:${media}:${c.id}`), x = { ...c, media, release_date: c.year }; return { ...c, inLibrary: !!me && me.owned(x), seen: !!me && me.finished(x), ...(media === 'tv' ? { seasonCount: b?.seasons || null } : { minutes: b?.minutes || null }) }; });
  // The lengths that are not known yet are there the next time.
  const rest = items.filter((c) => !c.minutes && !c.seasonCount);
  if (rest.length) mapLimit(rest, 3, (c) => briefOf(media, c.id).catch(() => null)).catch(() => {});
  return { items, have: items.filter((c) => c.inLibrary).length, seen: me && !me.mixed ? items.filter((c) => c.seen).length : null };
}

// One picture per genre, each from another film.
export const genres = (force, media = 'movie') => cached(media === 'tv' ? 'browse:genres:tv:v1' : 'browse:genres:v1', TTL_DAY, async () => {
  const tv = media === 'tv', tiles = TILES[media], now = await tmdb.trending(media, 'week').catch(() => null);
  // Not the pictures that already stand at the top of the same page.
  const used = new Set((now?.results || []).slice(0, 6).map((c) => c.id)), out = [];
  const lists = await mapLimit(tiles, 4, (id) => list({ include_adult: 'false', sort_by: 'popularity.desc', 'vote_count.gte': tv ? (id === 99 ? 100 : 700) : 1500, with_genres: id, ...(tv ? { without_genres: id === 16 ? NOT_SERIES : `16|${NOT_SERIES}` } : {}), page: 1 }, media));
  tiles.forEach((id, i) => {
    // Its first genre first, so "Comedy" does not show a war film with a joke in it.
    const l = lists[i].results.filter((c) => c.backdrop_path && !used.has(c.id)), c = l.find((x) => x.genre_ids?.[0] === id) || l[0];
    if (c) { used.add(c.id); out.push({ id, name: genresOf(media).find((g) => g[0] === id)[1], backdrop: tmdb.img(c.backdrop_path, 'w780') }); }
  });
  if (!out.length) throw new Error('No pictures came back');
  return { tiles: out, all: genresOf(media).map(([id, name]) => ({ id, name })) };
}, force);

// ---- series with whole seasons missing ----
// What TMDB says about a series: does it still run, and its seasons.
const facts = (id) => cached(`season:facts:v1:${id}`, (v) => (v.over ? 7 : 1) * TTL_DAY, async () => {
  const d = await tmdb.brief('tv', id), st = String(d.status || '').toLowerCase();
  return { over: /end|cancel/.test(st), mini: /mini/i.test(d.type || ''), title: d.name, year: String(d.first_air_date || '').slice(0, 4), backdrop: tmdb.img(d.backdrop_path, 'w1280'), poster: tmdb.img(d.poster_path), overview: d.overview || '',
    seasons: (d.seasons || []).filter((s) => s.season_number > 0 && s.episode_count > 0).map((s) => ({ n: s.season_number, of: s.episode_count, air: s.air_date || '', poster: tmdb.img(s.poster_path, 'w342') })) };
});
const isState = (f, state) => (state === 'mini' ? f.mini : state === 'ended' ? f.over : !f.over);

// One series. have: { season: episodes in Plex }, sonarr: { season: [monitored,
// files, episodes] } or null, waiting: seasons in the approval queue ([] = all).
// Only seasons that began and of which there is nothing at all count as missing.
export function seasonsOf(f, have, sonarr = null, waiting = [], day = today()) {
  const out = f.seasons.filter((s) => s.air && s.air <= day), held = Object.values(have).reduce((a, n) => a + n, 0);
  // Plex and TMDB can cut the same episodes into other seasons. When every episode
  // is there, or Sonarr has no such season, nothing is missing.
  const whole = held >= out.reduce((a, s) => a + s.of, 0);
  return out.map((s) => {
    if (have[s.n] > 0) return { n: s.n, poster: s.poster, state: 'own' };
    if (whole || (sonarr && !sonarr[s.n])) return null;
    return { n: s.n, poster: s.poster, air: s.air, state: sonarr?.[s.n]?.[0] || waiting.some((w) => !w.length || w.includes(s.n)) ? 'asked' : 'miss' };
  }).filter(Boolean);
}

export async function seasons(userId, who = null) {
  const me = who || await finder.personOf(userId);
  const byKey = new Map();
  for (const [k, e] of Object.entries(me.map || {})) { const m = /^(tv|tvdb):(\d+)$/.exec(k); if (m && e.type !== 'movie' && me.visible(e)) byKey.set(e.ratingKey, { ...byKey.get(e.ratingKey), [m[1]]: Number(m[2]), e }); }
  const shows = [...byKey.values()].filter((x) => x.tv), [held, sonarr] = await Promise.all([plex.allSeasons(), arr.seasonCatalog().catch(() => null)]);
  const queue = (load().requests || []).filter((r) => r.status === 'pending' && (r.media === 'tv' || r.media === 'show'));
  let unread = 0;
  const all = (await mapLimit(shows, 8, async ({ tv, tvdb, e }) => {
    let have = held[e.ratingKey]; if (!have) return null;
    const f = await facts(tv).catch(() => null); if (!f) { unread++; return null; }
    const look = () => seasonsOf(f, have, sonarr?.['tmdb:' + tv] || sonarr?.['tvdb:' + tvdb] || null, queue.filter((r) => String(r.tmdbId) === String(tv)).map((r) => normalizeSeasons(r.seasons)));
    let parts = look();
    // Before a season is called missing: the exact numbers of this series.
    if (parts.some((s) => s.state !== 'own')) {
      const exact = await plex.seasonCounts(e.ratingKey).catch(() => null); if (!exact) { unread++; return null; }
      have = { ...have, ...Object.fromEntries(Object.entries(exact).filter(([, n]) => n > 0)) }; parts = look();
    }
    const c = { id: tv, media: 'tv', title: f.title || e.title, year: f.year, media_type: 'tv' };
    return { id: tv, media: 'tv', title: f.title || e.title, year: f.year || String(e.year || ''), backdrop: f.backdrop, poster: f.poster, overview: f.overview, over: f.over, mine: !me.mixed && me.seenIt({ ...c, name: c.title, first_air_date: f.year }, e), seasons: parts };
  })).filter((x) => x && x.seasons.length);
  if (shows.length && unread === shows.length) throw new Error('TMDB does not answer right now');
  const open = all.filter((x) => x.seasons.some((s) => s.state !== 'own')), last = (x) => x.seasons.reduce((a, s) => (s.state === 'miss' && s.air > a ? s.air : a), '');
  // First what this person watches, then what came out last.
  const items = open.filter((x) => last(x)).sort((a, b) => b.mine - a.mine || (last(b) > last(a) ? 1 : -1));
  return { items, asked: open.filter((x) => !last(x)), complete: all.length - open.length, unread };
}

// Series in the library with episodes this one person has not seen. What they
// started comes first, the last played on top; then what they never opened.
export async function ready(userId, who = null) {
  const me = who || await finder.personOf(userId), mine = me.mixed ? null : await watched.seriesOf(userId);
  if (!mine) return { nobody: true, items: [], done: 0 };
  const byKey = new Map();
  for (const [k, e] of Object.entries(me.map || {})) { const m = /^tv:(\d+)$/.exec(k); if (m && me.visible(e) && mine[e.ratingKey]) byKey.set(e.ratingKey, { id: Number(m[1]), e }); }
  let done = 0;
  const items = (await mapLimit([...byKey.values()], 8, async ({ id, e }) => {
    const w = mine[e.ratingKey], list = Object.entries(w.seasons).map(([n, s]) => ({ n: Number(n), ...s }));
    if (!list.length) return null;
    if (list.every((s) => s.seen >= s.of)) { done++; return null; }
    const f = await facts(id).catch(() => null), art = new Map((f?.seasons || []).map((s) => [s.n, s.poster]));
    return { id, media: 'tv', title: f?.title || e.title, year: f?.year || String(e.year || ''), backdrop: f?.backdrop || null, poster: f?.poster || null, overview: f?.overview || '', inLibrary: true,
      started: list.some((s) => s.seen) || w.last > 0, last: w.last, added: w.added, next: w.next, left: list.reduce((a, s) => a + s.of - s.seen, 0), link: plex.linkOf(e),
      seasons: list.map((s) => ({ n: s.n, of: s.of, seen: s.seen, poster: art.get(s.n) || '', link: plex.linkOf(e, s.key), state: s.seen >= s.of ? 'seen' : s.seen ? 'part' : 'new' })) };
  })).filter(Boolean);
  items.sort((a, b) => b.started - a.started || (a.started ? b.last - a.last : b.added - a.added) || a.title.localeCompare(b.title));
  return { items, done };
}
export default { movies, shows, top, genres, seasons, ready, seasonsOf, clean, GENRES, TV_GENRES };

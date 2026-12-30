// The recommendation brain behind Home. Every row it returns is built from ONE
// person's own watch history; only "Trending Movies" and "Trending Series"
// (routes/discover.js, buildCuratedRows) are the same for everybody.
// Results are cached per person for 24h; ?refresh=1 recomputes immediately.
import { load } from '../config.js';
import tmdb from '../services/tmdb.js';
import tautulli from '../services/tautulli.js';
import plex from '../services/plex.js';
import store from '../services/tastestore.js';
import { aiRerank } from './ai.js';
import plexauth from '../services/plexauth.js';
import watchlist from '../services/watchlist.js';
import { cached, get, ageInfo, delPrefix, TTL_DAY, TTL_HOUR } from '../lib/cache.js';
import { mapLimit } from '../lib/async.js';

// TMDB tolerates generous bursts; 8 stays well under the rate ceiling while
// turning dozens of serial round trips into a handful of waves.
const FANOUT = 8;
const MAX_PLAYS = 20000;   // all of it, normally: also used for "already watched"
const HALF_LIFE_DAYS = 30;
const DONE = 85;          // percent that counts as finished

// ---------------------------------------------------------------------------
// Whose history
// ---------------------------------------------------------------------------
const configured = (s) => !!(s?.url && (s.apikey || s.token));

// Watch history of one person. `userId` empty = the whole server, which only
// happens when nobody is signed in (login switched off).
//
// A person without any plays gets an EMPTY list. This used to fall back to
// Plex's history without a person filter, so new accounts saw "Because you
// watched ..." rows made from what other people had watched.
// Throws when every configured source is down, so that an outage is never
// mistaken for "has not watched anything".
export function personOf(userId) {
  const name = String(userId || '').trim(), lower = name.toLowerCase();
  const account = name ? (load().auth?.users || []).find((u) => String(u.username).toLowerCase() === lower || (u.plexId != null && String(u.plexId) === name)) : null;
  // The Plex number is certain; names can be changed or shared.
  return { name, account, plexId: account?.plexId != null ? String(account.plexId) : null };
}
export async function getHistory(userId) {
  const { services } = load();
  const { name, plexId } = personOf(userId);
  let failed = null, answered = false, first = [];

  if (configured(services.tautulli)) {
    try {
      let who;
      if (name) {
        who = plexId ? Number(plexId) : await tautulli.resolveUserId(name);
        if (who === undefined) await tautulli.users(); // throws if Tautulli is down
      }
      const items = name && who === undefined ? [] : await tautulli.history(MAX_PLAYS, who);
      answered = true;
      if (items.length && !name) return { source: 'tautulli', items };
      first = items;
    } catch (e) { failed = e; console.warn('[recommend] tautulli history failed:', e.message); }
  }
  if (configured(services.plex)) {
    try {
      const who = name ? await plex.accountIdFor({ plexId, name }) : null;
      const items = name && who == null ? [] : await plex.history(MAX_PLAYS, who);
      answered = true;
      // Both together: Plex's own history often starts years before Tautulli
      // was installed. A film or episode Tautulli has is not added twice.
      const has = new Set(first.map((h) => String(h.ratingKey)));
      const all = first.concat(first.length ? items.filter((h) => !has.has(String(h.ratingKey))) : items);
      return { source: first.length ? 'tautulli' : all.length ? 'plex' : 'none', items: all };
    } catch (e) { failed = e; console.warn('[recommend] plex history failed:', e.message); }
  }
  if (failed && !answered) throw failed;
  return { source: first.length ? 'tautulli' : 'none', items: first };
}

// Their own key for the Plex server, or null.
export async function tokenOf(userId) {
  const { name, account, plexId } = personOf(userId);
  if (!name) return null;
  // Only a linked account can be the owner: a name alone proves nothing.
  return plexId && await plex.accountIdFor({ plexId, name }) === 1 ? plex.ownerToken()
    : account?.plexToken ? plexauth.serverToken(account.plexToken) : null;
}

// Plex's own "watched" marks for this person and the titles they can open.
// Exact for the server's owner and for everyone who signed in with Plex.
// null = cannot be known for this person; throws when it could not be read now.
export async function getMarks(userId) {
  const { name } = personOf(userId);
  if (!name || !configured(load().services.plex)) return null;
  return cached(`plex:marks:${name.toLowerCase()}`, 20 * 60 * 1000, async () => {
    const token = await tokenOf(userId);
    return token ? await plex.marksFor(token) : { none: true };
  }).then((m) => (m.none ? null : m));
}

// ---------------------------------------------------------------------------
// Plays -> titles
// ---------------------------------------------------------------------------
// Keeps every alphabet: Plex titles can be Greek, Cyrillic, ...
export const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, 'and').replace(/[^\p{L}\p{N}]/gu, '');
const splitYear = (t) => { const m = /^(.+?)\s*\((\d{4})\)$/.exec(String(t || '').trim()); return m ? [m[1], Number(m[2])] : [String(t || '').trim(), 0]; };

// One entry per film or series, however many episodes were played. Music and
// anything else Plex can play is left out.
export function titlesOf(items, { now = Date.now() } = {}) {
  const out = new Map();
  for (const h of items || []) {
    const media = h.type === 'show' ? 'tv' : h.type === 'movie' ? 'movie' : null;
    const full = media === 'tv' ? h.grandparentTitle || h.title : h.title;
    if (!media || !full) continue;
    const [title, named] = splitYear(full);
    // An episode's year is the year of that episode, not of the series.
    const year = named || (media === 'movie' ? Number(h.year) || 0 : 0);
    const key = `${media}:${norm(title)}:${year || ''}`;
    const e = out.get(key) || { media, title, year, seenYear: 0, plays: 0, done: 0, best: 0, last: 0, keys: new Set() };
    const pct = h.watched === 1 ? 100 : h.percentComplete != null ? Number(h.percentComplete) || 0 : 100;
    e.plays += 1;
    if (pct >= DONE) e.done += 1;
    e.best = Math.max(e.best, pct);
    e.last = Math.max(e.last, Number(h.date || h.viewedAt || 0));
    e.seenYear = Math.max(e.seenYear, Number(h.year) || 0);
    const rk = media === 'tv' ? h.showKey : h.ratingKey;
    if (rk) e.keys.add(String(rk));
    out.set(key, e);
  }
  for (const e of out.values()) {
    const days = e.last ? Math.max(0, now / 1000 - e.last) / 86400 : 0;
    // Finishing it counts most and coming back for more episodes adds to it.
    // The latest things lead: half of the extra weight is gone after a month,
    // but an old favourite always keeps a quarter.
    const base = e.best / 100 + (e.media === 'tv' ? Math.min(1, Math.max(0, e.done - 1) * 0.1) : 0);
    e.weight = base * (0.25 + 0.75 * 0.5 ** (days / HALF_LIFE_DAYS));
  }
  return [...out.values()].sort((a, b) => b.weight - a.weight);
}

// Adds what only Plex's marks know. There is no date for those, so they count
// as old: enough to never suggest the title again, a little as taste. The
// stars a person gave in Plex are used too.
export function withMarks(titles, marks) {
  if (!marks) return titles;
  const byKey = new Map();
  for (const t of titles) for (const k of t.keys) byKey.set(k, t);
  const out = [...titles];
  for (const m of marks.watched) {
    let t = byKey.get(m.key);
    if (!t) {
      t = { media: m.media, title: splitYear(m.title)[0], year: m.media === 'movie' ? m.year : 0, seenYear: m.year, plays: m.done || 1, done: m.done, best: m.done ? 100 : 30, last: 0, keys: new Set([m.key]), weight: m.done ? 0.25 : 0.1 };
      out.push(t);
    }
    else { t.best = Math.max(t.best, m.done ? 100 : 30); t.done = Math.max(t.done, m.done ? 1 : 0); }
    if (m.rating >= 8) { t.weight = t.weight * 1.4 + 0.1; t.best = Math.max(t.best, 60); }
    else if (m.rating && m.rating <= 4) t.disliked = true;
  }
  return out.sort((a, b) => b.weight - a.weight);
}

// A steady "random" number from 0 to 1 for a text: the same all day, another
// one tomorrow (the day is part of the text).
export function chance(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// The titles that say something about taste: from the last `months`, and not
// given up half way. Films and series both get a fair number of places,
// otherwise a few long series push every film out. One place in six goes to
// older ones they finished, others every day, so the rest of what they have
// seen gets its turn too.
export function pickSeeds(titles, { months = 12, max = 24, now = Date.now(), salt = '' } = {}) {
  const from = now / 1000 - months * 30.44 * 86400;
  const recent = titles.filter((t) => !t.last || t.last >= from);
  const base = recent.length ? recent : titles;
  const liked = base.filter((t) => t.best >= 50 && !t.disliked);
  const pool = liked.length ? liked : base.filter((t) => !t.disliked);
  const turns = pool.length > max ? Math.floor(max / 6) : 0;
  const lead = leading(pool, max - turns);
  const older = pool.filter((t) => t.done && !lead.includes(t)).sort((a, b) => chance(salt + b.title) - chance(salt + a.title)).slice(0, turns);
  return [...lead, ...older].sort((a, b) => b.weight - a.weight);
}
function leading(pool, max) {
  const half = Math.floor(max / 2);
  const films = pool.filter((t) => t.media === 'movie'), series = pool.filter((t) => t.media === 'tv');
  const nFilms = Math.min(films.length, Math.max(half, max - series.length));
  return [...films.slice(0, nFilms), ...series.slice(0, max - nFilms)].sort((a, b) => b.weight - a.weight);
}

// Everything this person has already started, in a form candidates can be
// checked against: TMDB number, Plex number, or name (with the year).
export function seenIndex(titles, byKey = new Map()) {
  const ids = new Set(), keys = new Set(), names = new Map();
  for (const t of titles) {
    if (t.best < 10 && !t.done) continue; // opened by accident
    for (const k of t.keys) { keys.add(k); const hit = byKey.get(k); if (hit) ids.add(`${hit.media}:${hit.id}`); }
    const n = `${t.media}:${norm(t.title)}`;
    if (!names.has(n)) names.set(n, []);
    names.get(n).push(t);
  }
  return {
    ids,
    has(c, ratingKey) {
      if (ids.has(`${c.media}:${c.id}`) || (ratingKey && keys.has(String(ratingKey)))) return true;
      const y = yearOf(c);
      for (const name of [c.title, c.name, c.original_title, c.original_name]) {
        for (const t of (name && names.get(`${c.media}:${norm(name)}`)) || []) {
          if (!y) return true;
          if (t.year ? Math.abs(t.year - y) <= 1 : !t.seenYear || y <= t.seenYear + 1) return true;
        }
      }
      return false;
    }
  };
}
const yearOf = (c) => Number(String(c.release_date || c.first_air_date || '').slice(0, 4)) || 0;

// ---------------------------------------------------------------------------
// Titles -> TMDB
// ---------------------------------------------------------------------------
// Plex number -> TMDB number, from the library scan. Exact, no guessing.
export function keyIndex(map) {
  const out = new Map();
  for (const [k, entry] of Object.entries(map || {})) {
    const m = /^(movie|tv):(\d+)$/.exec(k);
    if (m && entry?.ratingKey) out.set(String(entry.ratingKey), { media: m[1], id: Number(m[2]) });
  }
  return out;
}

// For titles no longer in the library: right name AND right year. The first
// search result used to be taken blindly, so "Civil War" (2024) became
// "Captain America: Civil War".
export function chooseMatch(hits, t) {
  const same = (h) => [h.title, h.name, h.original_title, h.original_name].some((n) => n && norm(n) === norm(t.title));
  const fits = (hits || []).filter((h) => {
    const y = yearOf(h);
    if (t.year) return y && Math.abs(y - t.year) <= 1;
    return !t.seenYear || !y || y <= t.seenYear + 1;
  });
  return fits.find(same) || (t.year || t.media === 'tv' ? fits[0] : null) || null;
}

export async function resolveTitle(t, byKey = new Map()) {
  try {
    const exact = [...t.keys].map((k) => byKey.get(k)).find((h) => h && h.media === t.media);
    const hit = await cached(exact ? `seed:${t.media}:${exact.id}` : `seed:${t.media}:${norm(t.title)}:${t.year}:${t.seenYear}`, 7 * TTL_DAY, async () => {
      if (exact) { const d = await briefOf(t.media, exact.id); return { id: exact.id, genre_ids: d.genre_ids, lang: d.original_language || 'en' }; }
      const h = chooseMatch(await tmdb.searchTitle(t.year ? `${t.title} (${t.year})` : t.title, t.media), t);
      return h ? { id: h.id, genre_ids: h.genre_ids || [], lang: h.original_language || 'en' } : null;
    });
    return hit ? { ...hit, media: t.media, title: t.title, weight: t.weight, last: t.last, finished: t.done > 0 } : null;
  } catch { return null; }
}

// The title itself, in the shape TMDB's lists have.
export const briefOf = (media, id) => cached(`brief:v2:${media}:${id}`, 7 * TTL_DAY, async () => {
  const d = await tmdb.brief(media, id);
  const keep = {};
  for (const k of ['title', 'name', 'original_title', 'original_name', 'release_date', 'first_air_date', 'poster_path', 'backdrop_path', 'overview', 'vote_average', 'vote_count', 'original_language']) if (d[k] != null) keep[k] = d[k];
  return { ...keep, id: Number(id), media, genre_ids: (d.genres || []).map((g) => g.id), genre: d.genres?.[0]?.name, minutes: Number(d.runtime) || undefined, seasons: d.number_of_seasons, episodes: d.number_of_episodes };
});

// Besides what they watched: titles they said they like, asked for, or put on
// their Plex watchlist. Only ever this person's own.
export function signalsFrom({ likes = [], requests = [], listed = [], seen = [], wants = [] }, name, { months = 12, now = Date.now(), salt = '' } = {}) {
  const lower = String(name || '').trim().toLowerCase(), out = new Map();
  const from = now - months * 30.44 * 86400000;
  const fade = (at) => 0.25 + 0.75 * 0.5 ** (Math.max(0, now - (at || now)) / 86400000 / HALF_LIFE_DAYS);
  const add = (s) => { const k = `${s.media}:${s.id}`; if (s.id && (s.title || s.via === 'seen' || s.via === 'want') && !out.has(k)) out.set(k, s); };
  for (const l of likes) add({ via: 'like', media: l.media, id: Number(l.id), title: l.title, at: l.at, weight: fade(l.at) });
  const mine = lower ? requests.filter((r) => String(r.by || '').trim().toLowerCase() === lower && !r.viaAdmin && (r.at || 0) >= from) : [];
  for (const r of mine.sort((a, b) => b.at - a.at)) add({ via: 'request', media: r.media === 'movie' ? 'movie' : 'tv', id: Number(r.tmdbId), title: r.title, at: r.at, weight: 0.7 * fade(r.at) });
  for (const w of wants) if (w.at >= from) add({ via: 'want', media: w.media, id: Number(w.id), title: '', at: w.at, weight: 0.5 * fade(w.at) });
  for (const w of listed) add({ via: 'watchlist', media: w.media, id: Number(w.id), title: w.title, at: 0, weight: 0.4 });
  // Marked "Seen it" (oldest first here): as much as an undated watched mark in
  // Plex. The three latest, and three others that change every day.
  const saw = [...seen].reverse();
  const older = saw.slice(3).map((k) => [chance(salt + k), k]).sort((a, b) => b[0] - a[0]).slice(0, 3).map((x) => x[1]);
  for (const k of [...saw.slice(0, 3), ...older]) { const [media, id] = k.split(':'); add({ via: 'seen', media, id: Number(id), title: '', at: 0, weight: 0.25 }); }
  return [...out.values()];
}
async function signalsOf(userId, months, salt) {
  const { name, account } = personOf(userId);
  const listed = account ? await cached(`taste:watchlist:${name.toLowerCase()}`, 6 * TTL_HOUR, () => watchlist.latestOf(account.username).catch((e) => { console.warn('[recommend] watchlist not read:', e.message); return []; })) : [];
  return signalsFrom({ likes: store.likes(userId), requests: load().requests || [], listed, seen: [...store.seenElsewhere(userId)], wants: store.wants(userId) }, name, { months, salt });
}

// One person's titles, library and seeds, resolved. Shared by Home, AI
// Suggestions and Collections, so they all follow the same person rule.
export async function tasteOf(userId, { max = 24, months = load().recommendation.historyMonths || 12, salt = '' } = {}) {
  let marksFailed = false;
  const [{ items }, map, marks, extra] = await Promise.all([getHistory(userId), libraryOrNull(),
    getMarks(userId).catch((e) => { marksFailed = true; console.warn('[recommend] watched marks not read:', e.message); return null; }), signalsOf(userId, months, salt)]);
  const byKey = keyIndex(map);
  const titles = withMarks(titlesOf(items), marks);
  // Something they watched but marked "Not interested" says nothing good about
  // their taste, so nothing is suggested because of it.
  const no = store.notInterested(userId);
  const watchedSeeds = max ? (await mapLimit(pickSeeds(titles, { max, months, salt }), FANOUT, (t) => resolveTitle(t, byKey))).filter((s) => s && !no.has(`${s.media}:${s.id}`)) : [];
  const seen = seenIndex(titles, byKey);
  for (const s of watchedSeeds) seen.ids.add(`${s.media}:${s.id}`);
  // What they really watched says more than a wish, so those are not repeated.
  const wishes = (await mapLimit(extra.filter((s) => !no.has(`${s.media}:${s.id}`) && !seen.ids.has(`${s.media}:${s.id}`)), FANOUT, async (s) => {
    try { const d = await briefOf(s.media, s.id); return seen.has(d) ? null : { ...s, title: s.title || d.title || d.name, brief: d, genre_ids: d.genre_ids, lang: d.original_language || 'en', last: s.at / 1000, finished: true }; } catch { return null; }
  })).filter(Boolean);
  const room = { like: 20, request: 6, watchlist: 6, seen: 6, want: 6 };
  const seeds = max ? [...watchedSeeds, ...wishes.filter((s) => room[s.via]-- > 0)].sort((a, b) => b.weight - a.weight) : [];
  for (const s of wishes) if (s.via === 'like') seen.ids.add(`${s.media}:${s.id}`);
  for (const k of store.seenElsewhere(userId)) seen.ids.add(k);
  return { items, titles, seeds, wishes, seen, map, no, marks, marksFailed };
}

export async function getSeeds(userId, max = 24) { return (await tasteOf(userId, { max })).seeds; }

export function genreAffinity(seeds) {
  const affinity = new Map();
  for (const s of seeds) for (const g of s.genre_ids || []) affinity.set(g, (affinity.get(g) || 0) + s.weight);
  return affinity;
}
export async function getUserGenreAffinity(userId) { return genreAffinity(await getSeeds(userId)); }

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------
// Only for people who watch them: animation, documentary, music, family,
// kids, news, reality, soap, talk.
const OPT_IN = [16, 99, 10402, 10751, 10762, 10763, 10764, 10766, 10767];

const GENRE_IDS = { action: [28, 10759], adventure: [12, 10759], animation: [16], comedy: [35], crime: [80], documentary: [99], drama: [18], family: [10751], fantasy: [14, 10765], history: [36], horror: [27], music: [10402], musical: [10402], mystery: [9648], romance: [10749], 'science fiction': [878, 10765], 'sci-fi': [878, 10765], thriller: [53], suspense: [53, 9648], war: [10752, 10768], western: [37], biography: [36, 18], 'mini-series': [18], reality: [10764], children: [10762], anime: [16], 'action/adventure': [28, 10759], 'sci-fi & fantasy': [10765], 'action & adventure': [10759], 'war & politics': [10768] };

export function tasteFilter(seeds) {
  const total = seeds.reduce((a, s) => a + s.weight, 0) || 1;
  const affinity = genreAffinity(seeds);
  const share = (g) => (affinity.get(g) || 0) / total;
  const top = Math.max(...affinity.values(), 0.0001) / total;
  return {
    allows: (c) => (c.genre_ids || []).every((g) => !OPT_IN.includes(g) || share(g) >= 0.05),
    // The same for a library title, by the names Plex uses for genres.
    fitNames: (names) => { const g = (names || []).map((n) => GENRE_IDS[String(n).toLowerCase()]).filter(Boolean); return g.length ? g.reduce((a, ids) => a + Math.max(...ids.map(share)), 0) / g.length / top : 0; },
    // 0..1: how close its genres are to what this person watches most.
    fit: (c) => { const g = c.genre_ids || []; return g.length ? g.reduce((a, x) => a + share(x), 0) / g.length / top : 0; }
  };
}

// Released, with a poster, and liked by enough people. A title from the last
// year has had less time to collect votes.
export function goodEnough(c, { rating = 6.3, now = Date.now() } = {}) {
  const at = Date.parse(c.release_date || c.first_air_date || '');
  if (!c.poster_path || !Number.isFinite(at) || at > now) return false;
  return (c.vote_count || 0) >= (now - at < 365 * 86400000 ? 25 : 100) && (c.vote_average || 0) >= rating;
}
// Pulled towards the average when there are few votes.
const quality = (c) => { const v = c.vote_count || 0; return Math.max(0, Math.min(1, ((v * (c.vote_average || 0) + 200 * 6.5) / (v + 200) - 5.5) / 3)); };

// ---- New and coming ----
// Suggestions come from what others watched too, so they lean on older titles.
// This adds what came out in the last two months or comes in the next six: the
// list is the same for everyone, who gets which title is not.
const DAY = 86400000, NEW_DAYS = 60, COMING_DAYS = 180;
export function ageOf(c, now = Date.now()) {
  const at = Date.parse(c.release_date || c.first_air_date || c.date || '');
  return !Number.isFinite(at) ? '' : at > now ? 'coming' : now - at <= NEW_DAYS * DAY ? 'new' : '';
}
const newAndComing = (day) => cached(`fresh:v1:${day}`, TTL_DAY, async () => {
  const on = (n) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10), jobs = [];
  for (const media of ['movie', 'tv']) for (const [from, to] of [[-NEW_DAYS, 0], [1, COMING_DAYS]]) for (const page of [1, 2, 3]) jobs.push([media, from, to, page]);
  const lists = await mapLimit(jobs, FANOUT, async ([media, from, to, page]) => {
    const field = media === 'movie' ? 'primary_release_date' : 'first_air_date';
    const r = await tmdb.discover(media, { sort_by: 'popularity.desc', [`${field}.gte`]: on(from), [`${field}.lte`]: on(to), page }).catch(() => null);
    // How well known it is, next to the others of its kind.
    return (r?.results || []).map((c, i) => ({ ...c, media, _known: 1 - ((page - 1) * 20 + i) / 80 }));
  });
  if (!lists.some((l) => l.length)) throw new Error('no new titles');
  return lists.flat();
});
// The ones that fit this person, best first. `near` are the titles that came up
// next to something they watched.
export function freshFor(pool, taste, { langs = ['en'], near = new Map(), turn = () => 1, now = Date.now() } = {}) {
  const once = new Map();
  for (const c of pool || []) {
    const k = `${c.media}:${c.id}`, age = ageOf(c, now), by = near.get(k);
    if (!age || once.has(k) || !c.poster_path || !c.backdrop_path || !c.overview || !(c.genre_ids || []).length || !taste.allows(c)) continue;
    if (age === 'new' && !goodEnough(c, { now })) continue;
    const fit = taste.fit(c);
    // Without such a link it has to be close: their genres and a language they watch.
    if (!by && (fit < 0.5 || !langs.includes(c.original_language))) continue;
    once.set(k, { ...c, _age: age, _score: (0.2 + fit) * (0.4 + (age === 'new' ? quality(c) : c._known || 0)) * (by ? 1.5 : 1) * turn(k),
      ...(by ? { _via: by[1], _from: [by[0]] } : { _why: `${age === 'new' ? 'New' : 'Coming soon'}, in the genres you watch most` }) });
  }
  return [...once.values()].sort((a, b) => b._score - a._score);
}
// About one in five, a coming one and a new one in turn; none where the row has
// one of that kind nearby already.
export function weave(list, extra, { first = 8, every = 5, most = 4 } = {}) {
  const out = [...list], used = new Set();
  for (let i = 0; i < most && first + i * every < list.length; i++) {
    const at = first + i * every, age = i % 2 ? 'new' : 'coming', other = i % 2 ? 'coming' : 'new';
    const has = (a) => out.slice(at - 1, at + every - 1).some((c) => (c._age || ageOf(c)) === a);
    const next = (a) => (has(a) ? null : extra.find((c) => c._age === a && !used.has(c)));
    const c = has(age) ? null : next(age) || next(other);
    if (c) { used.add(c); out.splice(at, 0, c); }
  }
  return out.slice(0, list.length);
}

// `turn` makes room for others: it lowers what was shown on earlier days and
// shuffles close calls a little, differently every day.
export function scorePool(feeds, taste, turn = () => 1) {
  const pool = new Map();
  for (const { seed, recs, sims } of feeds) {
    const inThis = new Set();
    // TMDB's "recommendations" come from what people watch; its "similar"
    // only compares keywords, so it counts for much less.
    for (const [list, trust] of [[recs, 1], [sims, 0.3]]) {
      list.forEach((c, i) => {
        if (inThis.has(c.id)) return;
        inThis.add(c.id);
        const id = `${seed.media}:${c.id}`;
        if (!pool.has(id)) pool.set(id, { ...c, media: seed.media, _near: 0, _by: [] });
        const e = pool.get(id), part = seed.weight * trust * (1 - 0.5 * i / Math.max(1, list.length));
        e._near += part;
        e._by.push([part, seed.title, seed.via]);
      });
    }
  }
  for (const e of pool.values()) {
    e._score = e._near * (0.5 + taste.fit(e)) * (0.4 + quality(e)) * turn(`${e.media}:${e.id}`);
    e._by.sort((a, b) => b[0] - a[0]);
    e._via = e._by[0][2];
    e._from = e._by.filter((x) => x[2] === e._via).slice(0, 3).map((x) => x[1]);
  }
  return [...pool.values()].sort((a, b) => b._score - a._score);
}

// The best n: films and series in the proportion this person watches them
// (never under 30% of either), and at most a quarter because of one title.
export function mixed(ranked, n, filmShare = 0.5) {
  const share = Math.min(0.7, Math.max(0.3, filmShare));
  const perTitle = Math.max(3, Math.ceil(n / 4));
  const used = new Map(), left = [];
  const lists = { movie: [], tv: [] };
  for (const c of ranked) {
    const why = c._from?.[0];
    if (why && (used.get(why) || 0) >= perTitle) { left.push(c); continue; }
    if (why) used.set(why, (used.get(why) || 0) + 1);
    lists[c.media === 'tv' ? 'tv' : 'movie'].push(c);
  }
  const out = [];
  let films = 0;
  while (out.length < n && (lists.movie.length || lists.tv.length)) {
    const film = lists.movie.length && (!lists.tv.length || films <= share * out.length);
    if (film) films += 1;
    out.push((film ? lists.movie : lists.tv).shift());
  }
  return out.concat(left).slice(0, n);
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------
async function compute({ userId, level, day, extra = '' }) {
  const cfg = load();
  const useLevel = level || cfg.recommendation.level || 1;
  const salt = `${userId || ''}|${day}|${extra}|`;
  const { items, titles, seeds, wishes, seen, map, no, marks, marksFailed } = await tasteOf(userId, { salt });
  // Never mix people. With login switched off nobody is signed in, so the
  // history is everyone's: only usable when it is all from one person.
  if (!userId && new Set(items.map((h) => h.userId).filter((x) => x != null)).size > 1) return { cold: true, reason: 'nobody', seeds: [], rows: [] };
  // Nothing to go by yet: no personal rows. Home still shows the two trending
  // rows, and asks for a few titles they like.
  const watched = titles.filter((t) => t.best >= 50).length + store.seenElsewhere(userId).size;
  if (!seeds.length) return { cold: true, watched, seeds: [], rows: [] };

  const taste = tasteFilter(seeds);
  const rest = store.shownFactor(userId, day);
  // The Refresh button (extra) asks for something else, so it shuffles more.
  const spread = extra ? 1 : 0.6;
  const turn = (key) => rest(key) * (1 - spread / 2 + spread * chance(salt + key));
  const [feeds, trending, latest] = await Promise.all([
    mapLimit(seeds, FANOUT, async (seed) => {
      const [r, s] = await Promise.allSettled([tmdb.recommendations(seed.media, seed.id), tmdb.similar(seed.media, seed.id)]);
      return { seed, recs: r.value?.results || [], sims: s.value?.results || [] };
    }),
    // Page 1 is what the two shared trending rows show, so this starts at 2.
    mapLimit([['movie', 2], ['tv', 2], ['movie', 3], ['tv', 3]], 4, ([m, page]) => tmdb.trending(m, 'week', page)
      .then((t) => (t.results || []).map((c) => ({ ...c, media: m }))).catch(() => [])),
    newAndComing(day).catch((e) => { console.warn('[recommend] new titles:', e.message); return []; })
  ]);

  const entryOf = (c) => (map ? plex.isMediaInLibrary(map, { id: c.id, media: c.media, title: c.title || c.name, originalTitle: c.original_title || c.original_name, year: yearOf(c) || '' }) : false);
  const shown = new Set();
  const take = (list) => { for (const c of list) shown.add(`${c.media}:${c.id}`); return list; };
  const fresh = (c) => !shown.has(`${c.media}:${c.id}`);

  // Already asked for or on their list: nothing new to suggest.
  const wanted = new Set(wishes.map((s) => `${s.media}:${s.id}`));
  const missing = [], ready = [];
  // In the library, not started, and in a library they can open.
  const canPlay = (entry) => entry?.ratingKey && (!marks || marks.visible.has(String(entry.ratingKey)));
  for (const c of scorePool(feeds, taste, turn)) {
    if (!taste.allows(c) || no.has(`${c.media}:${c.id}`)) continue;
    const entry = entryOf(c);
    if (seen.has(c, entry?.ratingKey)) continue;
    if (!entry) { if (!wanted.has(`${c.media}:${c.id}`)) missing.push(c); }
    else if (canPlay(entry) && goodEnough(c, { rating: 6 })) ready.push(c);
  }
  // What they asked for and is here now comes first; then the rest of the
  // library by genre, for people who have seen most of what fits.
  const inReady = new Set(ready.map((c) => `${c.media}:${c.id}`));
  const asked = wishes.filter((s) => s.via !== 'like').map((s) => s.brief)
    .filter((c) => { const e = entryOf(c); return canPlay(e) && c.poster_path && !seen.has(c, e.ratingKey); }).slice(0, 4);
  for (const c of asked) inReady.add(`${c.media}:${c.id}`);
  const shelf = [];
  if (map && ready.length < 40) {
    for (const [k, entry] of Object.entries(map)) {
      const m = /^(movie|tv):(\d+)$/.exec(k);
      if (!m || inReady.has(k) || no.has(k) || !canPlay(entry)) continue;
      const c = { media: m[1], id: Number(m[2]), title: entry.title, release_date: entry.year || '' };
      if (!seen.has(c, entry.ratingKey)) shelf.push([k, m[1], m[2], (0.2 + taste.fitNames(entry.genres)) * (0.3 + (entry.score || 6) / 10) * turn(k)]);
    }
  }
  const more = (await mapLimit(shelf.sort((a, b) => b[3] - a[3]).slice(0, 30), FANOUT, ([, media, id]) => briefOf(media, id).catch(() => null)))
    .filter((c) => c && c.poster_path && taste.allows(c) && (c.vote_average || 0) >= 5.5 && !seen.has(c));
  // Something they may still want: not here, not asked for, not seen.
  const near = new Map(), spoken = new Map();
  for (const { seed, recs, sims } of feeds) {
    for (const c of [...recs, ...sims]) if (!near.has(`${seed.media}:${c.id}`)) near.set(`${seed.media}:${c.id}`, [seed.title, seed.via]);
    if (seed.lang) spoken.set(seed.lang, (spoken.get(seed.lang) || 0) + seed.weight);
  }
  const heard = [...spoken.values()].reduce((a, b) => a + b, 0);
  const pool = [...latest, ...feeds.flatMap(({ seed, recs, sims }) => [...recs, ...sims].map((c) => ({ ...c, media: seed.media })))];
  const recent = freshFor(pool, taste, { near, turn, langs: ['en', ...[...spoken].filter(([, w]) => w >= heard * 0.1).map(([l]) => l)] })
    .filter((c) => !no.has(`${c.media}:${c.id}`) && !wanted.has(`${c.media}:${c.id}`) && !entryOf(c) && !seen.has(c));
  const months = cfg.recommendation.historyMonths || 12;
  const since = Date.now() / 1000 - months * 30.44 * 86400;
  const lately = titles.filter((t) => t.last >= since);
  const basis = lately.length >= 5 ? lately : seeds;
  const filmShare = basis.filter((t) => t.media === 'movie').length / basis.length;

  let picks = missing.filter((c) => goodEnough(c));
  if (useLevel >= 3 && cfg.ai.provider !== 'none') {
    try { picks = [...await aiRerank(mixed(picks, 35, filmShare), seeds), ...picks.slice(35)]; } catch (e) { console.warn('[ai] rerank failed:', e.message); }
    picks = [...new Set(picks)];
  }
  const rows = [];
  const add = (title, kind, list, min, extra) => { if (list.length >= min) rows.push({ title, kind, items: normalize(take(list)), ...extra }); };

  // The first seven are the slideshow; that one keeps to titles that are out.
  const best = mixed(picks, 20, filmShare), front = new Set(best);
  add('Picked for you', 'picked', weave(best, recent.filter((c) => ![...front].some((x) => x.media === c.media && x.id === c.id))), 1);
  // Without the watched marks this would show things they have seen, so when
  // Plex could not be asked just now the row waits for the next time.
  if (!marksFailed) {
    const askedKeys = new Set(asked.map((c) => `${c.media}:${c.id}`));
    const rest1 = mixed(ready.filter((c) => !askedKeys.has(`${c.media}:${c.id}`)), 20, filmShare);
    const all = [...asked, ...rest1, ...mixed(more, 20, filmShare)];
    add('Ready to watch', 'ready', all.slice(0, 20), 3);
    // For the length filter on Home: twenty alone often has nothing short.
    if (all.length > 20) rows[rows.length - 1].more = normalize(take(all.slice(20, 40)));
  }

  // Six at most, only for titles they finished, latest first: always the three
  // latest, then others that change every day. Never the same suggestion twice
  // on the page.
  const all = feeds.filter((f) => f.seed.finished);
  const done = all.filter((f) => !f.seed.via && f.seed.last).sort((a, b) => b.seed.last - a.seed.last);
  const others = all.filter((f) => !done.slice(0, 3).includes(f)).sort((a, b) => b.seed.weight * (0.5 + chance(salt + b.seed.title)) - a.seed.weight * (0.5 + chance(salt + a.seed.title)));
  const maxRows = rows.length + 6;
  for (const { seed, recs, sims } of [...done.slice(0, 3), ...others]) {
    if (rows.length >= maxRows) break;
    const ids = new Set();
    const list = [...recs, ...sims].map((c) => ({ ...c, media: seed.media })).filter((c) => {
      if (ids.has(c.id)) return false;
      ids.add(c.id);
      if (!fresh(c) || !taste.allows(c) || !goodEnough(c, { rating: 6 })) return false;
      if (seed.genre_ids.length && !(c.genre_ids || []).some((g) => seed.genre_ids.includes(g))) return false;
      return !no.has(`${c.media}:${c.id}`) && !wanted.has(`${c.media}:${c.id}`) && !entryOf(c) && !seen.has(c);
    }).map((c, i, l) => [c, (1 - 0.6 * i / l.length) * turn(`${c.media}:${c.id}`)]).sort((a, b) => b[1] - a[1]).map((x) => x[0]);
    const t = seed.via ? null : titles.find((x) => x.media === seed.media && x.title === seed.title);
    const line = list.slice(0, 20), inLine = new Set(line.map((c) => c.id)), alike = Math.min(2, seed.genre_ids.length);
    const own = recent.filter((c) => c.media === seed.media && !inLine.has(c.id) && fresh(c) && (ids.has(c.id) || (alike && c.genre_ids.filter((g) => seed.genre_ids.includes(g)).length >= alike)))
      .sort((a, b) => ids.has(b.id) - ids.has(a.id));
    add(because(seed.via, [seed.title]), 'because', weave(line, own, { first: 2, most: 3 }), 6, { about: { media: seed.media, id: seed.id, title: seed.title, via: seed.via, plays: t?.done || 0, last: t?.last || 0 } });
  }

  // The weekly pages can overlap, and a title no one rated yet is a guess.
  const once = new Map(trending.flat().map((c) => [`${c.media}:${c.id}`, c]));
  const trend = [...once.values()].filter((c) => goodEnough(c, { rating: 6 }) && !no.has(`${c.media}:${c.id}`) && !wanted.has(`${c.media}:${c.id}`) && fresh(c) && taste.allows(c) && !entryOf(c) && !seen.has(c))
    .map((c) => ({ ...c, _score: (0.2 + taste.fit(c)) * (0.4 + quality(c)) * turn(`${c.media}:${c.id}`) })).sort((a, b) => b._score - a._score);
  add('Trending, tuned to your taste', 'trending', mixed(trend, 20, filmShare), 5);

  // Length, seasons and first genre, for the rows Home shows as more than posters.
  const long = rows.flatMap((r) => (r.kind === 'trending' ? [] : [...r.items, ...(r.more || [])]));
  await mapLimit(long, FANOUT, async (c) => { const d = await briefOf(c.media, c.id).catch(() => null); if (d) Object.assign(c, { minutes: d.minutes, seasons: d.seasons, episodes: d.episodes, genre: d.genre }); });
  await mapLimit(rows.filter((r) => r.about), FANOUT, async (r) => { const d = await briefOf(r.about.media, r.about.id).catch(() => null); r.about.backdrop = tmdb.img(d?.backdrop_path, 'w1280'); });

  return { cold: false, day, extra, watched, seeds: seeds.map((s) => s.title), rows };
}

// Public entry — cached 24h per user; force bypasses cache.
// A copy older than an hour is still served at once, but rebuilt in the
// background, so something watched last night is not missing until tomorrow.
// wait:true (the pre-warm) holds until that rebuild is done, which keeps it to
// one user at a time.
export async function recommend(opts = {}) {
  const r = await saved(opts);
  // Marked since these rows were made: gone at once, not at the next rebuild.
  const no = new Set([...store.notInterested(opts.userId), ...store.seenElsewhere(opts.userId)]);
  // Too little to go by: ask for a few titles they like (once), and let people
  // who answered change it for as long as it still matters.
  const few = r.reason !== 'nobody' && r.watched != null && r.watched < 5, picked = store.likes(opts.userId).length > 0;
  const ask = few && !picked && !store.askedAlready(opts.userId) ? 'ask' : r.reason !== 'nobody' && r.watched < 20 && (picked || few) ? 'change' : undefined;
  return { ...r, picks: ask, rows: r.rows.map((row) => ({ ...row, items: row.items.filter((c) => !no.has(`${c.media}:${c.id}`)), ...(row.more ? { more: row.more.filter((c) => !no.has(`${c.media}:${c.id}`)) } : {}) })).filter((row) => row.items.length) };
}
// Their answers changed: the saved rows are no longer right.
export function forgetRows(userId) {
  const who = String(userId || '');
  delPrefix(`recs:v6:${who ? `u:${who.toLowerCase()}` : 'default'}:`);
  delPrefix(`ai-suggest:v7:${who || 'all'}:`);
}

// Well-known, well-liked films and series of every kind to choose from.
const KINDS = { movie: [28, 35, 18, 878, 53, 10749, 16, 80, 27, 99], tv: [18, 35, 80, 10765, 10759, 16, 99, 10764] };
export const titlesToPick = () => cached('taste:pick', 7 * TTL_DAY, async () => {
  const lists = await mapLimit([...KINDS.movie.map((g) => ['movie', g]), ...KINDS.tv.map((g) => ['tv', g])], FANOUT, async ([media, g]) => {
    const field = media === 'movie' ? 'primary_release_date.gte' : 'first_air_date.gte';
    const r = await tmdb.discover(media, { with_genres: g, sort_by: 'vote_count.desc', 'vote_average.gte': 7, [field]: '2000-01-01' });
    return (r.results || []).filter((c) => c.poster_path).map((c) => ({ media, id: c.id, title: c.title || c.name, year: String(yearOf(c) || ''), poster: tmdb.img(c.poster_path, 'w342') }));
  });
  const out = [], used = new Set();
  // One of each kind, films and series in turn, then the next of each kind.
  const films = lists.slice(0, KINDS.movie.length), series = lists.slice(KINDS.movie.length);
  for (let round = 0; round < 3; round++) for (let i = 0; i < films.length; i++) for (const list of [films[i], series[i]]) {
    const c = (list || []).find((x) => !used.has(x.media + x.id));
    if (c) { used.add(c.media + c.id); out.push(c); }
  }
  return out;
});

// Called when a person really opens Home (not by the pre-warm): remembers what
// was in view, i.e. the front of each row.
export function noteHome(userId, r) {
  if (!r?.rows?.length) return;
  store.noteShown(userId, r.rows.flatMap((row) => row.items.slice(0, row.kind === 'picked' ? 12 : 6).map((c) => `${c.media}:${c.id}`)));
}
async function saved({ userId, level, force, wait } = {}) {
  const useLevel = level || load().recommendation.level;
  // The number goes up when older saved rows must not be used any more.
  const key = `recs:v6:${userId ? `u:${String(userId).toLowerCase()}` : 'default'}:${useLevel}`;
  const day = store.dayOf();
  const had = get(key);
  const old = force ? undefined : had;
  // A refresh asks for other suggestions; they then stay for the rest of the day.
  const extra = force ? String(Date.now()) : had?.day === day ? had.extra || '' : '';
  const produce = () => compute({ userId, level, day, extra });
  if (old === undefined) return cached(key, TTL_DAY, produce, !!force);
  // Level 3 asks the AI model on every build, so it is rebuilt less often.
  const maxAge = useLevel >= 3 ? 6 * TTL_HOUR : TTL_HOUR;
  // Yesterday's rows are due however new they are. People with no history yet
  // are looked at again every time: their first play should show up.
  if (!old.cold && old.day === day && TTL_DAY - (ageInfo(key)?.expiresIn ?? 0) < maxAge) return old;
  // An outage throws in getHistory(), which keeps the previous rows.
  const job = cached(key, TTL_DAY, produce, true)
    .catch((e) => { console.warn(`[recommend] refresh failed, keeping the previous rows: ${e.message}`); return old; });
  return wait ? job : old;
}

// null = Plex is not set up or not answering.
async function libraryOrNull() {
  if (!configured(load().services.plex)) return null;
  try { return await plex.libraryMap(); } catch { return null; }
}

function because(via, names) {
  const n = names.join(', ');
  return via === 'like' ? `Because you like ${n}` : via === 'request' ? `Because you requested ${n}`
    : via === 'want' ? `Because you want to see ${n}` : via === 'watchlist' ? `Because ${n} ${names.length > 1 ? 'are' : 'is'} on your watchlist` : `Because you watched ${n}`;
}
function normalize(list) {
  return (list || []).map((c) => ({
    id: c.id, media: c.media, title: c.title || c.name, year: String(yearOf(c) || ''),
    overview: c.overview, poster: tmdb.img(c.poster_path, 'w500'), backdrop: tmdb.img(c.backdrop_path, 'w1280'),
    // A score from a handful of people, or from before it is out, says nothing.
    date: c.release_date || c.first_air_date || undefined, rating: ageOf(c) === 'coming' || (ageOf(c) && (c.vote_count || 0) < 10) ? undefined : c.vote_average, why: c._why || (c._from ? because(c._via, c._from) : undefined)
  }));
}

export default { recommend, noteHome, forgetRows, titlesToPick, getSeeds, getHistory, tasteOf, titlesOf, seenIndex, keyIndex, resolveTitle, genreAffinity, getUserGenreAffinity };

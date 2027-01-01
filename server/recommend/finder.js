// finder.js — finds titles for the quick picks and for a question in someone's
// own words (ask.js). An AI may read the question, but the search below is
// NickSeer's own: the library, TMDB and this ONE person's history decide what is
// owned, what was seen and what fits. No AI is needed for the quick picks.
import engine, { tasteFilter, genreAffinity } from './engine.js';
import tmdb from '../services/tmdb.js';
import plex from '../services/plex.js';
import store from '../services/tastestore.js';
import trakt from '../services/trakt.js';
import { cached, TTL_DAY } from '../lib/cache.js';
import { mapLimit } from '../lib/async.js';
import { topicOf, labelOf, isAbout, isCentral } from './topics.js';

const FANOUT = 8;
const LOOK = 60;          // titles looked up one by one (for their length)

// name: [film number, series number, the names Plex uses]
export const GENRES = {
  action: [28, 10759, ['action', 'action/adventure', 'action & adventure']], adventure: [12, 10759, ['adventure', 'action/adventure', 'action & adventure']],
  animation: [16, 16, ['animation', 'anime']], comedy: [35, 35, ['comedy']], crime: [80, 80, ['crime']], documentary: [99, 99, ['documentary']],
  drama: [18, 18, ['drama']], family: [10751, 10751, ['family', 'children']], fantasy: [14, 10765, ['fantasy', 'sci-fi & fantasy']],
  history: [36, 0, ['history']], horror: [27, 0, ['horror']], music: [10402, 0, ['music', 'musical']], mystery: [9648, 9648, ['mystery']],
  romance: [10749, 0, ['romance']], 'sci-fi': [878, 10765, ['science fiction', 'sci-fi', 'sci-fi & fantasy']], thriller: [53, 0, ['thriller', 'suspense']],
  war: [10752, 10768, ['war', 'war & politics']], western: [37, 37, ['western']], reality: [0, 10764, ['reality']], kids: [10751, 10762, ['children', 'family']]
};
const NAMES = Object.keys(GENRES);
const idOf = (g, media) => GENRES[g][media === 'tv' ? 1 : 0];
const nameOf = (id, media) => NAMES.find((g) => idOf(g, media) === id);
const upper = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// ---------------------------------------------------------------------------
// What is asked for. Whatever comes in (an AI's answer, or the page), only
// known fields with sane values go on.
// ---------------------------------------------------------------------------
const list = (v, max, len = 80) => [...new Set((Array.isArray(v) ? v : v ? [v] : []).map((x) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, len)).filter(Boolean))].slice(0, max);
const num = (v, lo, hi) => { const n = Math.round(Number(v)); return v != null && v !== '' && Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
const kinds = (v) => list(v, 6).map((g) => g.toLowerCase().replace(/^(science fiction|scifi|sf)$/, 'sci-fi').replace(/^animated$|^anime$/, 'animation')).filter((g) => GENRES[g]);
export function clean(o = {}) {
  o = o && typeof o === 'object' ? o : {};
  const s = {
    media: ['movie', 'tv'].includes(o.media) ? o.media : '',
    genres: kinds(o.genres), without: kinds(o.without),
    maxMin: num(o.maxMin, 10, 600), minMin: num(o.minMin, 10, 600), from: num(o.from, 1900, 2100), to: num(o.to, 1900, 2100),
    lang: /^[a-z]{2}$/.test(o.lang || '') ? o.lang : '',
    people: list(o.people, 3), like: list(o.like, 3), titles: list(o.titles, 6), words: list(o.words, 4, 60),
    library: o.library === true ? true : o.library === false ? false : null,
    seen: o.seen === 'yes' ? 'yes' : '', sort: ['best', 'new'].includes(o.sort) ? o.sort : ''
  };
  s.without = s.without.filter((g) => !s.genres.includes(g));
  return s;
}
export const isEmpty = (s) => !s.genres.length && !s.without.length && !s.maxMin && !s.minMin && !s.from && !s.to && !s.lang && !s.people.length && !s.like.length && !s.titles.length && !s.words.length && s.library === null && !s.seen && !s.sort && !s.media;

export const clock = (m) => (m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`);
const language = (l) => { try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(l); } catch { return l; } };
// What NickSeer understood, one removable piece each.
export function describe(s) {
  const out = [], add = (id, label) => out.push({ id, label });
  if (s.media) add('media', s.media === 'tv' ? 'Series' : 'Movies');
  for (const g of s.genres) add('genres:' + g, upper(g));
  for (const g of s.without) add('without:' + g, 'No ' + g);
  if (s.maxMin) add('maxMin', 'Up to ' + clock(s.maxMin));
  if (s.minMin) add('minMin', 'At least ' + clock(s.minMin));
  if (s.from && s.to) add('years', s.from === s.to ? String(s.from) : `${s.from} to ${s.to}`);
  else if (s.from) add('years', `From ${s.from}`); else if (s.to) add('years', `Up to ${s.to}`);
  if (s.lang) add('lang', language(s.lang));
  for (const p of s.people) add('people:' + p, /\p{Lu}/u.test(p) ? p : p.replace(/(?<!\p{L})\p{L}/gu, (c) => c.toUpperCase()));
  for (const l of s.like) add('like:' + l, 'Like ' + l);
  for (const w of s.words) add('words:' + w, labelOf(w));
  if (s.library !== null) add('library', s.library ? 'In your library' : 'Not in your library');
  if (s.seen) add('seen', 'Seen before');
  if (s.sort) add('sort', s.sort === 'new' ? 'Newest first' : 'Best rated');
  return out;
}

// ---------------------------------------------------------------------------
// The person: history, library, what they never want to see
// ---------------------------------------------------------------------------
export async function personOf(userId) {
  const t = await cached(`finder:person:${String(userId || '').toLowerCase()}`, 10 * 60 * 1000, async () => {
    const t = await engine.tasteOf(userId || undefined, { max: 12 });
    // Nobody signed in and several people's plays: nobody's history to use.
    const mixed = !userId && new Set(t.items.map((h) => h.userId).filter((x) => x != null)).size > 1;
    const seeds = mixed ? [] : t.seeds;
    // Watched to the end, for "you have seen N of them".
    const done = engine.seenIndex(t.titles.filter((x) => x.done), engine.keyIndex(t.map));
    return { ...t, items: null, titles: null, done, seeds, mixed, taste: tasteFilter(seeds), affinity: genreAffinity(seeds) };
  });
  // Marked in the last ten minutes: counts at once.
  const no = store.notInterested(userId), saw = store.seenElsewhere(userId), all = new Set([...saw, ...trakt.seenOn(userId)]);
  const visible = (e) => e?.ratingKey && (!t.marks || t.marks.visible.has(String(e.ratingKey)));
  return {
    ...t, no,
    seenIt: (c, e) => all.has(`${c.media}:${c.id}`) || (!t.mixed && t.seen.has(c, e?.ratingKey)),
    // A series on Trakt may have been started only.
    finished: (c, e) => (c.media === 'movie' ? all : saw).has(`${c.media}:${c.id}`) || (!t.mixed && t.done.has(c, e?.ratingKey)),
    // In the library AND in a part of it this person can open.
    entryOf: (c) => { const e = t.map ? plex.isMediaInLibrary(t.map, { id: c.id, media: c.media, title: c.title || c.name, originalTitle: c.original_title || c.original_name, year: yearOf(c) || '' }) : null; return visible(e) ? e : null; },
    owned: (c) => !!(t.map && plex.isMediaInLibrary(t.map, { id: c.id, media: c.media, title: c.title || c.name, year: yearOf(c) || '' })),
    visible
  };
}

// ---------------------------------------------------------------------------
// Titles
// ---------------------------------------------------------------------------
const yearOf = (c) => Number(String(c.release_date || c.first_air_date || '').slice(0, 4)) || 0;
const quality = (c) => { const v = c.vote_count || 0; return Math.max(0, Math.min(1, ((v * (c.vote_average || 0) + 200 * 6.5) / (v + 200) - 5.5) / 3)); };
const look = (media, id) => cached(`finder:look:v2:${media}:${id}`, 7 * TTL_DAY, async () => {
  const d = await tmdb.brief(media, id, 'keywords'), out = { id: Number(id), media, genre_ids: (d.genres || []).map((g) => g.id) };
  for (const k of ['title', 'name', 'original_title', 'original_name', 'release_date', 'first_air_date', 'poster_path', 'backdrop_path', 'overview', 'vote_average', 'vote_count', 'original_language', 'tagline']) if (d[k] != null) out[k] = d[k];
  out.minutes = Number(d.runtime || d.episode_run_time?.[0] || d.last_episode_to_air?.runtime) || 0;
  const about = d.keywords?.keywords || d.keywords?.results || [];
  out.keywords = about.map((k) => k.id); out.subjects = about.map((k) => k.name);
  return out;
});
const recsOf = (media, id) => cached(`finder:recs:${media}:${id}`, TTL_DAY, async () => (await tmdb.recommendations(media, id)).results || []);
const firstOf = (kind, name) => cached(`finder:${kind}:${name.toLowerCase()}`, 7 * TTL_DAY, async () => { const l = (await tmdb.search(name, kind)).results || []; return l.find((x) => String(x.name).toLowerCase() === name.toLowerCase()) || l[0] || null; });
const discover = (media, params) => cached(`finder:discover:${media}:${JSON.stringify(params)}`, TTL_DAY / 2, async () => ((await tmdb.discover(media, params)).results || []).map((c) => ({ ...c, media })));
const quiet = (p, or) => p.catch((e) => { console.warn('[finder]', String(e.message).slice(0, 120)); return or; });
const today = () => new Date().toISOString().slice(0, 10);

// Films and series by turns, each in its own order, so neither fills the page.
export function mixed(l) {
  const tv = l.filter((x) => x.media === 'tv'), film = l.filter((x) => x.media !== 'tv');
  const [a, b] = l[0]?.media === 'tv' ? [tv, film] : [film, tv];
  return Array.from({ length: Math.max(a.length, b.length) }, (_, i) => [a[i], b[i]]).flat().filter(Boolean);
}
const wants = (s) => (s.media ? [s.media] : ['movie', 'tv']);
const hasAll = (c, names) => names.every((g) => { const id = idOf(g, c.media); return !id || (c.genre_ids || []).includes(id); });
// TMDB has no horror, romance or thriller for series, so only a list made for
// that word can be trusted to have it.
const unsure = (s, media) => s.genres.some((g) => !idOf(g, media));
const hasAny = (c, names) => names.some((g) => (c.genre_ids || []).includes(idOf(g, c.media)));

async function fromTmdb(s, pages, topics) {
  const jobs = [];
  for (const media of wants(s)) {
    const names = s.genres.filter((g) => idOf(g, media));
    // A series has no "horror" on TMDB; without a word for it, it cannot be found.
    if (s.genres.length > names.length && !topics.length) continue;
    const date = media === 'movie' ? 'primary_release_date' : 'first_air_date';
    const p = { include_adult: 'false', sort_by: s.sort === 'best' ? 'vote_average.desc' : s.sort === 'new' ? `${date}.desc` : 'popularity.desc', 'vote_count.gte': topics.length ? 40 : s.sort === 'best' ? 1000 : s.lang && s.lang !== 'en' ? 40 : 150, 'vote_average.gte': topics.length ? 5.5 : 6 };
    if (names.length) p.with_genres = [...new Set(names.map((g) => idOf(g, media)))].join(',');
    const not = s.without.map((g) => idOf(g, media)).filter(Boolean); if (not.length) p.without_genres = [...new Set(not)].join(',');
    // A length is a film's length, or one episode's. TMDB does not know it for many
    // series, so a limit every episode meets is checked below instead.
    const time = media === 'movie' || s.minMin || s.maxMin < 75;
    if (s.maxMin && time) p['with_runtime.lte'] = s.maxMin;
    if ((s.minMin || s.maxMin) && time) p['with_runtime.gte'] = s.minMin || (media === 'movie' ? 60 : 5);
    if (s.from) p[`${date}.gte`] = `${s.from}-01-01`;
    p[`${date}.lte`] = s.to && s.to < new Date().getFullYear() ? `${s.to}-12-31` : today();
    if (s.lang) p.with_original_language = s.lang;
    if (!topics.length) { for (let page = 1; page <= pages; page++) jobs.push([media, { ...p, page }]); continue; }
    // About something: only lists TMDB keeps for that subject, the well known ones too.
    const orders = s.sort ? [p.sort_by] : ['popularity.desc', 'vote_count.desc'];
    for (const t of topics.filter((x) => x.ids.length)) for (const sort_by of orders) for (let page = 1; page <= pages + 1; page++) jobs.push([media, { ...p, sort_by, with_keywords: t.ids.join('|'), page }]);
    // Several subjects at once: the few that have them all.
    const [a, ...more] = topics.map((t) => t.ids.slice(0, 3));
    if (more.length) for (const all of more.reduce((l, ids) => l.flatMap((x) => ids.map((id) => [...x, id])), a.map((id) => [id])).slice(0, 9)) jobs.push([media, { ...p, with_keywords: all.join(','), 'vote_count.gte': 20, page: 1 }]);
  }
  // TMDB has no such subject: titles that carry the word.
  for (const t of topics.filter((x) => !x.ids.length)) for (const media of wants(s)) jobs.push([media, null, t.label]);
  return (await mapLimit(jobs, FANOUT, ([m, p, text]) => quiet(p ? discover(m, p).then((l) => (p.with_keywords ? l.map((c) => ({ ...c, keywords: p.with_keywords.split(/[|,]/).map(Number) })) : l)) : cached(`finder:text:${m}:${text.toLowerCase()}`, TTL_DAY, async () => ((await tmdb.search(text, m)).results || []).map((c) => ({ ...c, media: m }))), []))).flat();
}
// An actor's titles, or titles like another one: which are about it. Read from
// title and story here; TMDB's own subjects are read for the ones that stay.
async function near(list, topics, ids = []) {
  if (!topics.length || !list.length) return list;
  const has = new Map();
  await mapLimit(topics.filter((t) => t.ids.length), 4, async (t) => {
    // Series cannot be asked for by person, so those go by their title and story.
    const ask = ids.length ? [['movie', { with_people: ids.join('|'), with_keywords: t.ids.join('|') }]]
      : [...new Set(list.map((c) => c.media))].flatMap((m) => [1, 2, 3, 4].map((page) => [m, { with_keywords: t.ids.join('|'), sort_by: 'vote_count.desc', page }]));
    for (const c of (await mapLimit(ask, 4, ([m, p]) => quiet(discover(m, p), []))).flat()) { const k = `${c.media}:${c.id}`; has.set(k, [...has.get(k) || [], ...t.ids.slice(0, 1)]); }
  });
  return list.map((c) => ({ ...c, keywords: has.get(`${c.media}:${c.id}`) || [] }));
}
async function fromPeople(s, topics) {
  const out = [], ids = [];
  await mapLimit(s.people, 3, async (name) => {
    const who = await quiet(firstOf('person', name), null);
    if (!who) return;
    ids.push(who.id);
    const d = await quiet(cached(`finder:credits:${who.id}`, TTL_DAY, async () => { const c = (await tmdb.person(who.id)).combined_credits || {}; return { cast: c.cast || [], crew: c.crew || [] }; }), { cast: [], crew: [] });
    const cast = d.cast.filter((c) => !/^(self|himself|herself|themselves)\b/i.test(c.character || '') && (c.media_type === 'movie' || (c.episode_count || 0) >= 4));
    const crew = d.crew.filter((c) => ['Director', 'Creator', 'Writer', 'Screenplay'].includes(c.job));
    for (const [from, lead] of [[cast, 'With '], [crew, 'By ']]) for (const c of from) out.push({ ...c, media: c.media_type === 'tv' ? 'tv' : 'movie', lead: lead + who.name, who: who.name, base: 1 });
  });
  // Two people named: only what they made together, when there is any.
  const by = new Map();
  for (const c of out) { const k = `${c.media}:${c.id}`; if (!by.has(k)) by.set(k, new Set()); by.get(k).add(c.who); }
  const both = out.filter((c) => by.get(`${c.media}:${c.id}`).size === s.people.length);
  return near(both.length ? both.map((c) => (s.people.length > 1 ? { ...c, lead: 'With ' + [...by.get(`${c.media}:${c.id}`)].join(' and ') } : c)) : out, topics, ids);
}
async function fromLike(s, topics) {
  const lists = await mapLimit(s.like, 3, async (name) => {
    const hits = ((await quiet(tmdb.search(name), {})).results || []).filter((h) => ['movie', 'tv'].includes(h.media_type));
    // "Dark" is Dark, not Dark Shadows; and a series when they want a series.
    const same = hits.filter((h) => [h.title, h.name, h.original_title, h.original_name].some((n) => n && n.toLowerCase() === name.toLowerCase()));
    const hit = same.find((h) => h.media_type === s.media) || same[0] || hits.find((h) => h.media_type === s.media) || hits[0];
    if (!hit) return [];
    const get = (m, id) => quiet(recsOf(m, id), []);
    const l = [...await get(hit.media_type, hit.id), ...(await quiet(tmdb.similar(hit.media_type, hit.id), {})).results || []];
    return l.filter((c) => c.id !== hit.id).map((c, i) => ({ ...c, media: hit.media_type, lead: `Like ${hit.title || hit.name}`, base: 1.4 - i / l.length }));
  });
  return near(lists.flat(), topics);
}
const fromTitles = async (s) => (await mapLimit(s.titles, FANOUT, async (t, i) => {
  const hit = (await quiet(tmdb.searchTitle(t, s.media || 'multi'), [])).find((h) => s.media || ['movie', 'tv'].includes(h.media_type));
  return hit ? { ...hit, media: s.media || hit.media_type, lead: 'Could be the one you mean', base: 10 - (i || 0), guess: true } : null;
})).filter(Boolean);
const fromSeeds = async (s, me) => (await mapLimit(me.seeds.filter((x) => (!s.media || x.media === s.media) && !unsure(s, x.media)).slice(0, 8), FANOUT, async (x) =>
  (await quiet(recsOf(x.media, x.id), [])).map((c, i, l) => ({ ...c, media: x.media, lead: x.via ? '' : `Because you watched ${x.title}`, base: 1.2 - 0.6 * i / l.length })))).flat();

// The library by itself: names and genres as Plex has them.
function fromLibrary(s, me) {
  const out = [];
  for (const [k, e] of Object.entries(me.map || {})) {
    const m = /^(movie|tv):(\d+)$/.exec(k);
    if (!m || (s.media && m[1] !== s.media) || !me.visible(e) || me.no.has(k)) continue;
    const have = (e.genres || []).map((g) => g.toLowerCase()), is = (g) => GENRES[g][2].some((n) => have.includes(n));
    if (!s.genres.every(is) || s.without.some(is)) continue;
    const y = Number(e.year) || 0;
    if ((s.from && y < s.from) || (s.to && y > s.to)) continue;
    const c = { media: m[1], id: Number(m[2]), title: e.title, release_date: e.year || '' };
    if (me.seenIt(c, e) !== (s.seen === 'yes')) continue;
    out.push({ ...c, rank: s.sort === 'new' ? y : (e.score || 5) / 10 * (s.sort === 'best' ? 1 : 0.4 + me.taste.fitNames(e.genres)) });
  }
  return out.sort((a, b) => b.rank - a.rank);
}

// ---------------------------------------------------------------------------
// The search
// ---------------------------------------------------------------------------
export async function find(userId, spec, { limit = 24, why } = {}) {
  const s = clean(spec), me = await personOf(userId);
  // What it must be about. TMDB has no horror, romance or thriller for series: there
  // the word itself is the subject.
  const topics = await Promise.all([...s.words, ...(s.media === 'tv' ? s.genres.filter((g) => !idOf(g, 'tv')) : [])].map(topicOf));
  topics.slice(s.words.length).forEach((t) => { t.kind = true; });
  const about = (x) => topics.filter((t) => isAbout(t, x));
  const named = s.people.length || s.like.length || s.titles.length;
  const special = s.people.length ? fromPeople(s, topics) : s.like.length ? fromLike(s, topics) : [];
  // Words ("time travel"), a language and people are not things Plex can be asked for.
  const shelf = !named && s.library !== false && !s.words.length && !s.lang ? fromLibrary(s, me) : [];
  const [a, b, c, d] = await Promise.all([special, fromTitles(s), named || s.library === true && !s.words.length && !s.lang ? [] : fromTmdb(s, s.library === true ? 5 : 2, topics),
    named || s.words.length || s.library === true ? [] : fromSeeds(s, me)]);
  const pool = new Map(), add = (x, base) => { const k = `${x.media}:${x.id}`, had = pool.get(k); if (!had) pool.set(k, { ...x, base: x.base ?? base }); else { had.base = Math.max(had.base, x.base ?? base) + 0.5; had.lead ||= x.lead; if (x.keywords) had.keywords = [...had.keywords || [], ...x.keywords]; } };
  for (const x of [...b, ...a, ...d]) add(x);
  for (const x of c) add(x, 0.8);

  // Cartoons, children's titles and the like, unless asked for or usually watched.
  const asked = new Set(s.genres.flatMap((g) => GENRES[g].slice(0, 2)));
  const odd = (x) => !named && !topics.length && me.seeds.length && !me.taste.allows({ genre_ids: (x.genre_ids || []).filter((g) => !asked.has(g)) });
  const hidden = new Set();
  const ok = (x) => {
    const entry = me.entryOf(x);
    if (me.no.has(`${x.media}:${x.id}`) || !x.poster_path) return false;
    if (x.guess) { x.entry = entry; return true; }          // a title they try to remember: seen or not
    if (s.media && x.media !== s.media) return false;
    if (!hasAll(x, s.genres) || hasAny(x, s.without) || odd(x)) return false;
    const y = yearOf(x);
    if ((s.from && y < s.from) || (s.to && y > s.to) || !y || (x.release_date || x.first_air_date) > today()) return false;
    if (s.lang && x.original_language !== s.lang) return false;
    if (s.library === true ? !entry : s.library === false && me.owned(x)) return false;
    if ((x.vote_count || 0) < 20 || (x.vote_average || 0) < (named || s.library || topics.length ? 5 : 6)) return false;
    const saw = me.seenIt(x, entry);
    // All they described: that is the title they mean, also when they saw it.
    if (x.all && saw) x.saw = true;
    else if (saw !== (s.seen === 'yes')) { if (!s.seen) hidden.add(`${x.media}:${x.id}`); return false; }
    x.entry = entry;
    return true;
  };
  const score = (x) => (x.guess ? 100 + x.base : x.hits && !s.sort ? 50 + 2 * x.hits + 1.5 * (x.core || 0) + quality(x) + 0.25 * Math.min(1, Math.log10(1 + (x.vote_count || 0)) / 4) + 0.2 * me.taste.fit(x) - ((x.genre_ids || []).includes(99) && !s.genres.includes('documentary') ? 2.5 : 0) : s.sort === 'best' ? quality(x) : s.sort === 'new' ? Date.parse(x.release_date || x.first_air_date) / 1e13
    : x.base * (0.3 + quality(x)) * (0.5 + me.taste.fit(x)) * (x.entry ? 1.3 : 1));
  const turns = !s.media && !named && s.sort !== 'new' ? mixed : (l) => l;
  const mark = (x) => { const l = about(x); return Object.assign(x, { hits: l.length, all: l.length === topics.length && (named || topics.length > 1), got: l.filter((t) => !t.kind).map((t) => t.label), core: l.reduce((n, t) => n + (t.kind ? 1 : isCentral(t, x)), 0) }); };
  // From a list TMDB keeps for the subject; whether it really is is read below.
  if (topics.length) for (const x of pool.values()) if (!x.guess) mark(x);
  const ranked = turns([...pool.values()].filter(ok).sort((x, y) => score(y) - score(x))).slice(0, LOOK);
  // The best of the shelf, then everything in one order.
  const have = new Set(ranked.map((x) => `${x.media}:${x.id}`));
  const full = await mapLimit([...ranked, ...turns(shelf.filter((x) => !have.has(`${x.media}:${x.id}`))).slice(0, LOOK).map((x) => ({ ...x, base: 1, shelf: true }))], FANOUT, async (x) => {
    const more = await quiet(look(x.media, x.id), null);
    return more ? { ...x, ...more } : x.shelf ? null : x;
  });
  let fits = turns(full.filter((x) => {
    if (!x || (x.shelf && !ok(x))) return false;
    if (x.guess) return true;
    // Asked for the Second World War: a war film about another war is not an answer.
    if (topics.length && !mark(x).hits && !named) return false;
    if (topics.length && x.media === 'movie' && x.minutes && x.minutes < 20 && !(s.maxMin && s.maxMin < 60)) return false;   // a sketch or a making-of
    if (s.maxMin && (!x.minutes || x.minutes > s.maxMin)) return false;
    return !(s.minMin && x.minutes < s.minMin);
  }).sort((x, y) => score(y) - score(x)));
  let partly, unmatched;
  if (topics.length) {
    let whole = fits.filter((x) => x.guess || x.hits === topics.length); const core = whole.filter((x) => x.guess || x.core >= 0.7 * topics.length), some = fits.filter((x) => !x.guess && x.hits && x.hits < topics.length);
    if (core.length >= 20) whole = core;
    // Everything they asked for. Only when that is next to nothing, what has part of
    // it follows, and the page says from where.
    if (whole.length >= 4 || (whole.length && !some.length)) fits = whole;
    else if (some.length) { fits = [...whole, ...some]; partly = whole.length; }
    else unmatched = topics.map((t) => t.label);
  }
  return { partly, items: fits.slice(0, limit).map((x) => shape(x, why ? why(x) : [x.lead, x.got?.join(' and ')].filter(Boolean).join(', '))), marksFailed: me.marksFailed, history: me.seeds.length > 0, hiddenSeen: hidden.size, unmatched };
}

// Every word of the reason is a fact NickSeer checked, not something an AI wrote.
function shape(x, lead) {
  const names = (x.genre_ids || []).map((g) => nameOf(g, x.media)).filter(Boolean).slice(0, 2).map((g, i) => (i ? g : upper(g))).join(', ');
  return {
    id: x.id, media: x.media, title: x.title || x.name, year: String(yearOf(x) || ''), overview: x.overview,
    poster: tmdb.img(x.poster_path), backdrop: tmdb.img(x.backdrop_path, 'w1280'), rating: x.vote_average, inLibrary: !!x.entry,
    // "In library" is a mark on the poster itself.
    why: [lead || names, x.minutes ? clock(x.minutes) + (x.media === 'tv' ? ' an episode' : '') : '', x.saw && 'You have seen it'].filter(Boolean).join(' · ')
  };
}

// ---------------------------------------------------------------------------
// Quick picks
// ---------------------------------------------------------------------------
export const PICKS = ['short', 'different', 'library', 'surprise'];
const shuffled = (l) => l.map((x) => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
// Never offered as "something different" to someone who does not watch them.
const NOT_NEW = ['kids', 'family', 'reality', 'music', 'animation', 'documentary'];

export async function pick(userId, kind) {
  if (kind === 'short') return find(userId, { maxMin: 120 });
  if (kind === 'library') return find(userId, { library: true, sort: 'best' });
  const me = await personOf(userId);
  if (kind === 'surprise') {
    const { items, ...rest } = await find(userId, {}, { limit: 60 });
    return { ...rest, items: mixed(shuffled(items.filter((x) => x.rating >= 6.8))).slice(0, 6) };
  }
  // Something different: the kinds of film and series this person watches least.
  const total = me.seeds.reduce((n, x) => n + x.weight, 0) || 1;
  const share = (g) => { const [m, t] = GENRES[g]; return Math.max(me.affinity.get(m) || 0, me.affinity.get(t) || 0) / total; };
  const all = NAMES.filter((g) => !NOT_NEW.includes(g)).sort((a, b) => share(a) - share(b));
  const seldom = all.filter((g) => share(g) <= 0.08);
  const rare = shuffled(seldom.length >= 3 ? seldom : all.slice(0, 3)).slice(0, 4), usual = all.slice(-2);
  const lists = await Promise.all(rare.map((g) => find(userId, { genres: [g], without: usual, sort: 'best' }, { limit: 10, why: () => (me.seeds.length ? `${upper(g)}, which you rarely watch` : upper(g)) })));
  const items = [], used = new Set();
  for (let i = 0; i < 10; i++) for (const l of lists) { const x = l.items[i]; if (x && !used.has(x.media + x.id)) { used.add(x.media + x.id); items.push(x); } }
  return { items: mixed(items).slice(0, 24), marksFailed: me.marksFailed, history: me.seeds.length > 0 };
}

// ---------------------------------------------------------------------------
// Watch together
// ---------------------------------------------------------------------------
// For two to five people who all agreed to it. The answer says nothing about any
// one of them: no "because X watched", no count of what somebody has seen.
export async function together(users, { media = '', library = false } = {}) {
  const all = await Promise.all(users.map(personOf)), kinds = media ? [media] : ['movie', 'tv'];
  // A genre counts for as much as it does for the one who cares least about it.
  const shared = NAMES.map((g) => [g, Math.min(...all.map((p) => { const sum = p.seeds.reduce((n, x) => n + x.weight, 0) || 1; return Math.max(...GENRES[g].slice(0, 2).map((id) => p.affinity.get(id) || 0)) / sum; }))])
    .filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 3).map((x) => x[0]);
  const lists = await Promise.all([
    ...all.map((p) => fromSeeds({ media, genres: [] }, p)),
    ...kinds.flatMap((m) => [...shared.map((g) => idOf(g, m)).filter(Boolean), ''].map((g) => quiet(discover(m, { ...(g ? { with_genres: g } : {}), sort_by: 'vote_count.desc', 'vote_average.gte': 7, 'vote_count.gte': 500 }), [])))
  ]);
  const pool = new Map();
  for (const l of lists) for (const x of l) { const k = `${x.media}:${x.id}`, had = pool.get(k); if (had) had.n++; else pool.set(k, { ...x, n: 1 }); }
  if (library) for (const x of fromLibrary({ media, genres: [], without: [], sort: 'best' }, all[0]).slice(0, 200)) { const k = `${x.media}:${x.id}`; if (!pool.has(k)) pool.set(k, { ...x, n: 1, shelf: true }); }
  const ok = (x) => {
    const entries = all.map((p) => p.entryOf(x));
    // "In library" only when everyone can open it.
    x.entry = entries.every(Boolean) ? entries[0] : null;
    if (library && !x.entry) return false;
    if (all.some((p, i) => p.no.has(`${x.media}:${x.id}`) || p.seenIt(x, entries[i]))) return false;
    if (x.shelf) return true;
    return !!x.poster_path && yearOf(x) > 0 && (x.release_date || x.first_air_date) <= today() && (x.vote_count || 0) >= 300 && (x.vote_average || 0) >= 6.5 && all.every((p) => !p.seeds.length || p.taste.allows(x));
  };
  const score = (x) => { const fits = all.map((p) => (p.seeds.length ? p.taste.fit(x) : 0.5)); return (0.3 + quality(x)) * (0.2 + Math.min(...fits) + 0.4 * fits.reduce((a, b) => a + b, 0) / fits.length) * (1 + 0.15 * Math.min(3, x.n - 1)) * (0.4 + 0.6 * Math.min(1, Math.log10(1 + (x.vote_count || 0)) / 4)) * (x.entry ? 1.3 : 1); };
  let list = [...pool.values()].filter(ok);
  // From the shelf: read first, a library title has no votes or genres of TMDB.
  const shelf = await mapLimit(list.filter((x) => x.shelf).slice(0, LOOK), FANOUT, async (x) => { const more = await quiet(look(x.media, x.id), null); return more ? { ...x, ...more, shelf: false } : null; });
  list = [...list.filter((x) => !x.shelf), ...shelf.filter((x) => x && ok(x))].sort((a, b) => score(b) - score(a));
  const best = (media ? list : mixed(list)).slice(0, 24);
  const full = await mapLimit(best, FANOUT, async (x) => ({ ...x, minutes: x.minutes || (await quiet(look(x.media, x.id), null))?.minutes || 0 }));
  return { items: full.map((x) => shape(x, '')), unsure: all.some((p) => p.marksFailed) || undefined };
}

export default { personOf, together, find, pick, mixed, clean, describe, isEmpty, PICKS };

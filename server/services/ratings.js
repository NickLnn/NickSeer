// ratings.js — IMDb scores for whole lists of titles.
//
// A list used to leave without scores, so every poster had to ask for its own
// after it was on screen. attach() adds the ones known already, without waiting
// for anything, and looks the unknown ones up afterwards for the next visit.
import { get, cached, TTL_DAY } from '../lib/cache.js';
import tmdb from './tmdb.js';
import omdb from './omdb.js';
import imdbdata from './imdbdata.js';

const SLOTS = 8;        // lookups at once, all visitors together (TMDB's ceiling is ~40/s)
const QUIET = 3;        // of those, for lookups nobody is waiting for
const MAX_QUEUE = 3000;

const kindOf = (m) => (m === 'tv' || m === 'show' || m === 'series' ? 'tv' : 'movie');
export const keyOf = (media, id) => kindOf(media) + ':' + id;

// TMDB number -> IMDb id. "None" is kept for 6 hours, not 30 days, and a failed
// lookup not at all: one bad moment, or a title TMDB had not linked yet, hid the
// rating for a month.
const idKey = (media, id) => `imdbid:v2:${media}:${id}`;
const imdbIdFor = (media, id) => cached(idKey(media, id), (v) => (v ? 30 * TTL_DAY : TTL_DAY / 4),
  async () => (await tmdb.externalIds(media, id))?.imdb_id || null);

// What is known this instant: { rating, imdbId }, null = IMDb has no such title
// or no score, undefined = has to be looked up.
export function known(media, id) {
  const imdbId = get(idKey(kindOf(media), id));
  if (!imdbId) return imdbId;
  const hit = get(`rating:v2:${imdbId}`);
  if (hit !== undefined) return hit ? { rating: hit.rating, imdbId } : null;
  const r = imdbdata.peek(imdbId);
  return r ? { rating: r.rating, imdbId } : undefined;
}

// --- one queue: people waiting go first --------------------------------------
const front = [];
const back = new Map();   // 'movie:1' -> { media, id }
let busy = 0, quiet = 0;

function pump() {
  while (busy < SLOTS && front.length) {
    const j = front.shift(); busy++;
    j.run().then(j.done, j.fail).finally(() => { busy--; pump(); });
  }
  while (!front.length && busy < SLOTS && quiet < QUIET && back.size) {
    const [k, { media, id }] = back.entries().next().value;
    back.delete(k); busy++; quiet++;
    // Only the IMDb number and IMDb's own daily file: a key with a daily limit
    // (OMDb) is never spent on posters nobody has looked at.
    // TMDB refused or is down: drop the rest; the next visit queues them again.
    imdbIdFor(media, id).then((x) => x && imdbdata.lookup(x)).catch(() => back.clear())
      .finally(() => { busy--; quiet--; pump(); });
  }
}

// Someone is waiting: { rating, imdbId } (rating null = no score), or null.
export async function lookup(media, id) {
  media = kindOf(media);
  const now = known(media, id);
  if (now !== undefined) return now || { rating: null, imdbId: get(idKey(media, id)) || null };
  back.delete(keyOf(media, id));
  return new Promise((done, fail) => {
    front.push({ done, fail, run: async () => {
      const imdbId = await imdbIdFor(media, id);
      if (!imdbId) return { rating: null, imdbId: null };
      return { rating: (await omdb.byImdbId(imdbId, media))?.rating ?? null, imdbId };
    } });
    pump();
  });
}

// For filters over many titles: IMDb's own file only, never a key with a daily limit.
export async function scoreOf(media, id) {
  media = kindOf(media);
  try { const x = await imdbIdFor(media, id); return (x && await imdbdata.lookup(x)) || null; } catch { return null; }
}

// --- lists ---------------------------------------------------------------------
// Every list a page can answer with, and what its titles are when they don't say.
const LISTS = { items: '', results: '', titles: '', films: 'movie', parts: 'movie', movies: 'movie', tv: 'tv', similar: '', recommendations: '', knownFor: '', crewKnownFor: '', inLibrary: '' };

function rate(it, media) {
  if (!it || typeof it !== 'object' || !Number.isInteger(it.id) || it.id <= 0 || !(it.title || it.name)) return it;
  const says = it.media || it.media_type;
  if (says === 'person') return it;
  const kind = kindOf(says || media || (it.title ? 'movie' : 'tv'));
  const r = known(kind, it.id);
  if (r === undefined) {
    if (get(idKey(kind, it.id)) === undefined && back.size < MAX_QUEUE) back.set(keyOf(kind, it.id), { media: kind, id: it.id });
    return it;
  }
  return { ...it, imdbRating: r ? r.rating : null };
}

// Always a copy: the answer is often the cached object itself, and a score
// written into it would be kept, and saved to disk, long after it changed.
export function attach(o) {
  try {
    let out = o;
    if (Array.isArray(o)) out = o.map((it) => rate(it));
    else if (o && typeof o === 'object') {
      out = { ...o };
      for (const [k, media] of Object.entries(LISTS)) if (Array.isArray(o[k])) out[k] = o[k].map((it) => rate(it, media));
      if (Array.isArray(o.rows)) out.rows = o.rows.map((r) => (Array.isArray(r?.items) ? { ...r, items: r.items.map((it) => rate(it, r.kind)) } : r));
    }
    setImmediate(pump);   // after the answer has gone out
    return out;
  } catch { return o; }
}

export default { known, lookup, scoreOf, attach, keyOf };

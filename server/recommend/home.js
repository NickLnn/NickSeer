// "Yes or no" on Home: ten titles a day to answer. Only ever uses the person's own
// suggestions and answers.
import tmdb from '../services/tmdb.js';
import store from '../services/tastestore.js';
import engine, { briefOf, chance } from './engine.js';
import { load } from '../config.js';
import { mapLimit } from '../lib/async.js';

export const CARDS = 10;
const keyOf = (c) => `${c.media}:${c.id}`;

const slim = (c, d) => ({ media: c.media, id: c.id, title: c.title, year: c.year, poster: c.poster, backdrop: c.backdrop || tmdb.img(d?.backdrop_path, 'w1280'), overview: String(c.overview || d?.overview || '').slice(0, 400), rating: c.rating ?? d?.vote_average, minutes: d?.minutes, seasons: d?.seasons, episodes: d?.episodes, genre: d?.genre, date: c.date });

// The same ten all day. What Home already shows is left out.
export async function deck(who, home, day = store.dayOf()) {
  if (home?.reason === 'nobody') return null;
  const had = store.deck(who, day);
  if (had) return had;
  const rowOf = (kind) => (home?.rows || []).find((r) => r.kind === kind)?.items || [];
  let from = [...rowOf('trending'), ...rowOf('picked').slice(12)];
  if (home?.cold) from = (await engine.titlesToPick()).map((c) => [chance(`${who}|${day}|${keyOf(c)}`), c]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  const out = new Set([...store.notInterested(who), ...store.seenElsewhere(who), ...store.likes(who).map(keyOf), ...store.wants(who).map(keyOf)]), used = new Set();
  const list = from.filter((c) => c.poster && !out.has(keyOf(c)) && !used.has(keyOf(c)) && used.add(keyOf(c))).slice(0, CARDS);
  if (list.length < 3) return null;
  const cards = await mapLimit(list, 5, async (c) => slim(c, await briefOf(c.media, c.id).catch(() => null)));
  return store.setDeck(who, day, cards);
}

// Said yes to and not asked for yet, latest first.
export async function wanted(who) {
  const asked = new Set((load().requests || []).map((r) => `${r.media === 'movie' ? 'movie' : 'tv'}:${r.tmdbId}`)), gone = new Set([...store.notInterested(who), ...store.seenElsewhere(who)]);
  const list = store.wants(who).filter((w) => Date.now() - w.at < 30 * 86400000 && !asked.has(keyOf(w)) && !gone.has(keyOf(w))).slice(0, 12);
  return (await mapLimit(list, 5, async (w) => { const d = await briefOf(w.media, w.id).catch(() => null); return d && { ...slim({ media: w.media, id: w.id, title: d.title || d.name, year: (d.release_date || d.first_air_date || '').slice(0, 4), poster: tmdb.img(d.poster_path, 'w500') }, d) }; })).filter(Boolean);
}
export default { deck, wanted };

// "Your year": what one person watched in a year. Only their own plays go in, and
// only they can open it.
import { playsOf } from '../services/watched.js';
import { library } from '../services/libstats.js';
import tmdb from '../services/tmdb.js';
import { resolveTitle, norm } from './engine.js';
import { cached, TTL_DAY } from '../lib/cache.js';
import { mapLimit } from '../lib/async.js';

const LOOK = 80;          // titles read on TMDB for genres and actors
const ONE = { 'Science Fiction': 'Sci-Fi & Fantasy', Fantasy: 'Sci-Fi & Fantasy', Action: 'Action & Adventure', Adventure: 'Action & Adventure', War: 'War & Politics' };
const NO_CAST = [10763, 10764, 10767, 99];   // news, reality, talk, documentary
const dayOf = (at) => { const d = new Date(at * 1000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

const counts = (p) => p.at && !p.ticked && (p.done || p.percent >= 10);   // less was opened by accident
export const yearsIn = (plays) => [...new Set(plays.filter(counts).map((p) => new Date(p.at * 1000).getFullYear()))].sort((a, b) => b - a);
// Sums; no lookups. `minutesOf` gives the length for plays that came without one.
export function sums(plays, year, minutesOf = () => 0) {
  const mine = plays.filter((p) => counts(p) && new Date(p.at * 1000).getFullYear() === year);
  const months = new Array(12).fill(0), days = new Map(), titles = new Map();
  let seconds = 0, guessed = 0;
  for (const p of mine) {
    const s = p.seconds || (minutesOf(p) || 0) * 60;
    if (!p.seconds) guessed += s;
    seconds += s; months[new Date(p.at * 1000).getMonth()] += s; days.set(dayOf(p.at), (days.get(dayOf(p.at)) || 0) + s);
    const name = p.ep ? p.show : p.title, k = p.ep ? `tv:${norm(name)}` : `movie:${norm(name)}:${p.year || ''}`;
    const t = titles.get(k) || { media: p.ep ? 'tv' : 'movie', title: name, year: p.ep ? 0 : p.year, seconds: 0, plays: 0, done: 0, first: p.at, last: 0, keys: new Set(), episodes: new Set() };
    t.seconds += s; t.plays++; if (p.done) t.done++; t.first = Math.min(t.first, p.at); t.last = Math.max(t.last, p.at);
    const key = p.ep ? p.showKey : p.key; if (key) t.keys.add(key);
    if (p.ep && p.done) t.episodes.add(`${p.season}:${p.episode}`);
    titles.set(k, t);
  }
  const list = [...titles.values()].sort((a, b) => b.seconds - a.seconds), busiest = [...days].sort((a, b) => b[1] - a[1])[0];
  return {
    seconds, guessed: guessed > 0, days: days.size, months, busiest: busiest ? { day: busiest[0], seconds: busiest[1] } : null, titles: list,
    films: list.filter((t) => t.media === 'movie' && t.done).length, series: list.filter((t) => t.media === 'tv').length, episodes: list.reduce((a, t) => a + t.episodes.size, 0)
  };
}
const factsOf = (media, id) => cached(`year:facts:${media}:${id}`, 7 * TTL_DAY, async () => {
  const d = await tmdb.brief(media, id, 'credits');
  return { poster: d.poster_path, genres: (d.genres || []).map((g) => ({ id: g.id, name: g.name })), cast: (d.credits?.cast || []).slice(0, 8).map((c) => ({ id: c.id, name: c.name, photo: c.profile_path })) };
});

export async function yearOf(username, year) {
  const plays = await playsOf(username);
  if (!plays) return { error: 'Sign in to see your own year.' };
  const years = yearsIn(plays);
  if (!years.length) return { years: [], empty: true };
  const y = years.includes(Number(year)) ? Number(year) : years[0];
  const lib = await library().catch(() => null), s = sums(plays, y, (p) => lib?.fileFor(p)?.minutes);
  const ids = new Map((lib?.items || []).filter((i) => i.id).map((i) => [i.key, { media: i.media, id: i.id }]));
  const top = (await mapLimit(s.titles.slice(0, LOOK), 8, async (t) => {
    const hit = await resolveTitle({ ...t, seenYear: y }, ids);
    const facts = hit ? await factsOf(t.media, hit.id).catch(() => null) : null;
    return { ...t, id: hit?.id, facts };
  }));
  const genres = new Map(), people = new Map();
  let known = 0;
  for (const t of top) {
    if (!t.facts) continue;
    known += t.seconds;
    for (const g of new Set(t.facts.genres.map((x) => ONE[x.name] || x.name))) genres.set(g, (genres.get(g) || 0) + t.seconds);
    if (t.facts.genres.some((g) => NO_CAST.includes(g.id))) continue;
    for (const c of t.facts.cast) { const p = people.get(c.id) || { ...c, titles: [], seconds: 0 }; p.titles.push(t.title); p.seconds += t.seconds; people.set(c.id, p); }
  }
  const card = (t) => t && ({ id: t.id, media: t.media, title: t.title, seconds: t.seconds, episodes: t.episodes.size || undefined, poster: tmdb.img(t.facts?.poster, 'w342') });
  const inOrder = [...top].filter((t) => t.facts).sort((a, b) => a.first - b.first);
  return {
    year: y, years, seconds: s.seconds, about: s.guessed, days: s.days, films: s.films, series: s.series, episodes: s.episodes, months: s.months.map(Math.round), busiest: s.busiest,
    genres: [...genres].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, sec]) => ({ name, share: known ? sec / known : 0 })),
    people: [...people.values()].sort((a, b) => b.titles.length - a.titles.length || b.seconds - a.seconds).slice(0, 8).map((p) => ({ id: p.id, name: p.name, photo: tmdb.img(p.photo, 'w185'), titles: p.titles.length, hint: p.titles.slice(0, 2).join(', ') })),
    topSeries: top.filter((t) => t.media === 'tv').slice(0, 6).map(card), topFilms: top.filter((t) => t.media === 'movie').sort((a, b) => b.plays - a.plays || b.seconds - a.seconds).slice(0, 6).map(card),
    first: card(inOrder[0])
  };
}
export default { yearOf, sums, yearsIn };

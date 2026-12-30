// Library page: everything on Plex next to who watched it and when.
//
//   files    Plex: size, quality, date added, watched marks of the owner
//   plays    Tautulli (real minutes, also unfinished ones) and Plex's own history
//            (finished plays only, but often years older), joined without
//            counting the same evening twice
//
// Read only. Nothing here deletes, moves or changes a file.
import plex from './plex.js';
import tautulli from './tautulli.js';
import arr from './arr.js';
import { load } from '../config.js';
import { keyIndex, briefOf, norm } from '../recommend/engine.js';
import tmdb from './tmdb.js';
import { mapLimit } from '../lib/async.js';

const DAY = 86400, MONTH = 30.44 * DAY;
const SAME_PLAY = 12 * 3600;      // the two histories note an evening at different moments
const OPENED = 10;                // percent: less was opened by accident

export const resLabel = (r) => { const v = String(r || '').toLowerCase(); return !v ? 'Unknown' : v === '4k' || v === '2160' ? '4K' : v === '1080' ? '1080p' : v === '720' ? '720p' : /^\d+$/.test(v) && Number(v) > 1080 ? '1440p' : 'SD'; };
const codecLabel = (c) => ({ hevc: 'HEVC', h265: 'HEVC', h264: 'H.264', av1: 'AV1', vc1: 'VC-1', mpeg4: 'MPEG-4', mpeg2video: 'MPEG-2', vp9: 'VP9' }[String(c || '').toLowerCase()] || String(c || '').toUpperCase() || 'Unknown');
const idOf = (p) => (p.ep ? `e:${norm(p.show)}:${p.season}:${p.episode}` : `m:${norm(p.title)}:${p.year || ''}`);

// Plex only adds what Tautulli does not have. Compared by number AND by name: a
// file that was replaced has another number in one of the two.
export function mergePlays(taut, plexPlays) {
  const mine = tickedOff(plexPlays);
  if (!taut.length) return mine;
  const at = new Map(), names = (p) => [p.key && `k:${p.key}`, p.ep ? idOf(p) : `m:${norm(p.title)}`].filter(Boolean);
  for (const p of taut) for (const k of names(p)) { if (!at.has(k)) at.set(k, []); at.get(k).push(p); }
  return taut.concat(mine.filter((p) => !names(p).some((k) => (at.get(k) || []).some((t) => p.at >= t.at - SAME_PLAY && p.at <= t.at + (t.seconds || 0) + SAME_PLAY))));
}
// "Mark as watched" on a season writes one finished play per episode, all in the
// same moment. Nobody watched those then: they count as seen, not as hours.
export function tickedOff(plays) {
  const near = new Map(), slot = (p) => `${p.who}:${Math.floor(p.at / 60)}`;
  for (const p of plays) near.set(slot(p), (near.get(slot(p)) || 0) + 1);
  const around = (p) => { const m = Math.floor(p.at / 60); return Math.max(near.get(`${p.who}:${m}`) || 0, (near.get(`${p.who}:${m}`) || 0) + Math.max(near.get(`${p.who}:${m - 1}`) || 0, near.get(`${p.who}:${m + 1}`) || 0)); };
  return plays.map((p) => (around(p) >= 3 ? { ...p, ticked: true } : p));
}
// In Plex's list the owner is number 1, in Tautulli they have their plex.tv number.
export function samePeople(plays, accounts) {
  const owner = accounts.find((a) => a.id === '1');
  const t = owner && plays.find((p) => p.from === 'tautulli' && p.name && p.name.toLowerCase() === owner.name.toLowerCase());
  return t ? plays.map((p) => (p.from === 'plex' && p.who === '1' ? { ...p, who: t.who } : p)) : plays;
}

const most = (rows, label) => { const m = new Map(); for (const r of rows) m.set(label(r), (m.get(label(r)) || 0) + r.size); return [...m].sort((a, b) => b[1] - a[1])[0]?.[0] || ''; };

export function build({ sections, movies, shows, episodes }, plays, now = Date.now() / 1000, owner = '') {
  const files = new Map(), byName = new Map();
  const empty = () => ({ plays: 0, finished: 0, seconds: 0, last: 0, first: 0, people: new Map() });
  // What one person did with one file. ticked: marked as watched, not played.
  const note = (f, who, x) => { const o = f.people.get(who) || { who, plays: 0, seconds: 0, last: 0, percent: 0, done: false, ticked: false }; o.percent = Math.max(o.percent, x.percent || 0); o.plays += x.plays || 0; o.seconds += x.seconds || 0; o.last = Math.max(o.last, x.last || 0); o.done ||= !!x.done; o.ticked ||= !!x.ticked; f.people.set(who, o); };
  const showOf = new Map(shows.map((s) => [s.key, s]));
  for (const m of movies) { const f = { ...m, ...empty() }; files.set(m.key, f); byName.set(`m:${norm(m.title)}:${m.year || ''}`, f); }
  for (const e of episodes) { const f = { ...e, ep: true, ...empty() }; files.set(e.key, f); byName.set(`e:${norm(showOf.get(e.showKey)?.title)}:${e.season}:${e.episode}`, f); }
  // A file that was replaced can get a new number in Plex; the name still fits.
  const fileFor = (p) => files.get(p.key) || byName.get(idOf(p));
  for (const p of plays) {
    const f = fileFor(p); if (!f) continue;
    if (p.ticked) { f.marked = Math.max(f.marked, 1); f.markedAt = Math.max(f.markedAt, p.at); note(f, p.who, { ticked: true, done: true, last: p.at }); continue; }
    f.seconds += p.seconds || (p.from === 'plex' ? f.minutes * 60 : 0);
    if (!p.done && p.percent < OPENED) continue;
    f.plays += 1; note(f, p.who, { plays: 1, percent: p.percent, done: p.done, last: p.at, seconds: p.seconds || (p.from === 'plex' ? f.minutes * 60 : 0) });
    if (p.done) f.finished += 1;
    f.last = Math.max(f.last, p.at); f.first = f.first ? Math.min(f.first, p.at) : p.at;
  }
  // Marked as watched in Plex without a known play still counts as watched.
  for (const f of files.values()) if (f.marked) { f.byMark = !f.plays; f.finished = Math.max(f.finished, 1); f.plays = Math.max(f.plays, 1); f.last = Math.max(f.last, f.markedAt); }

  // Plex's own mark is the owner's: it says so for them and nobody else.
  if (owner) for (const f of files.values()) if (f.marked && !f.people.get(owner)?.done) note(f, owner, { ticked: true, done: true, last: f.markedAt });
  // One line per person for a title; for a series over all its episodes.
  const watchersOf = (list) => {
    const m = new Map();
    for (const f of list) for (const p of f.people.values()) {
      const o = m.get(p.who) || { who: p.who, plays: 0, seconds: 0, last: 0, episodes: 0, percent: 0 };
      o.plays += p.plays; o.seconds += p.seconds; o.last = Math.max(o.last, p.last); o.episodes += p.done ? 1 : 0; o.percent = Math.max(o.percent, p.percent); m.set(p.who, o);
    }
    return [...m.values()].sort((a, b) => b.seconds - a.seconds || b.episodes - a.episodes || b.last - a.last);
  };
  const copiesOf = (f) => (f.copies || []).map((c) => ({ ...c, res: resLabel(c.res), codec: codecLabel(c.codec) }));
  const base = (f) => ({ key: f.key, title: f.title, year: f.year, section: f.section, genres: f.genres });
  const items = [...files.values()].filter((f) => !f.ep).map((f) => ({
    ...base(f), media: 'movie', size: f.size, versions: f.versions, spare: f.spare, res: resLabel(f.res), codec: codecLabel(f.codec), bitrate: f.bitrate, minutes: f.minutes,
    addedAt: f.addedAt, newest: f.addedAt, plays: f.plays, finished: f.finished, seconds: f.seconds, people: f.people.size, watchers: watchersOf([f]), last: f.last, first: f.first, byMark: !!f.byMark,
    ...(f.copies ? { doubles: [{ copies: copiesOf(f) }] } : {})
  }));
  const eps = new Map();
  for (const f of files.values()) if (f.ep) { if (!eps.has(f.showKey)) eps.set(f.showKey, []); eps.get(f.showKey).push(f); }
  for (const s of shows) {
    const list = eps.get(s.key) || []; if (!list.length) continue;
    const watchers = watchersOf(list), sum = (k) => list.reduce((a, e) => a + e[k], 0), firsts = list.map((e) => e.first).filter(Boolean);
    const seasons = new Map();
    for (const e of list) { const x = seasons.get(e.season) || { season: e.season, episodes: 0, watched: 0, size: 0, last: 0 }; x.episodes++; x.watched += e.finished ? 1 : 0; x.size += e.size; x.last = Math.max(x.last, e.last); seasons.set(e.season, x); }
    const doubles = list.filter((e) => e.copies).sort((a, b) => a.season - b.season || a.episode - b.episode).map((e) => ({ season: e.season, episode: e.episode, title: e.title, copies: copiesOf(e) }));
    items.push({
      ...base(s), media: 'tv', ...(doubles.length ? { doubles } : {}), size: sum('size'), versions: Math.max(...list.map((e) => e.versions)), spare: sum('spare'), res: most(list, (e) => resLabel(e.res)), codec: most(list, (e) => codecLabel(e.codec)),
      bitrate: Math.round(sum('bitrate') / list.length), minutes: Math.round(sum('minutes') / list.length),
      addedAt: Math.min(...list.map((e) => e.addedAt || Infinity)), newest: Math.max(...list.map((e) => e.addedAt)),
      episodes: list.length, watchedEpisodes: list.filter((e) => e.finished).length,
      plays: sum('plays'), finished: sum('finished'), seconds: sum('seconds'), people: watchers.length, watchers, last: Math.max(...list.map((e) => e.last)), first: firsts.length ? Math.min(...firsts) : 0,
      byMark: list.every((e) => e.byMark || !e.plays) && list.some((e) => e.byMark), seasons: [...seasons.values()].sort((a, b) => a.season - b.season)
    });
  }
  for (const i of items) if (!Number.isFinite(i.addedAt)) i.addedAt = 0;
  const known = plays.reduce((a, p) => (p.at && p.at < a ? p.at : a), Infinity);
  return { sections, items, files: [...files.values()].map((f) => ({ size: f.size, addedAt: f.addedAt, res: resLabel(f.res), codec: codecLabel(f.codec) })), playsSince: Number.isFinite(known) ? known : 0, at: now, fileFor };
}

// Nobody touched it since: the later of its newest file and its last play.
export const idleSince = (i) => Math.max(i.newest || 0, i.last || 0);
const isIdle = (i, months, now) => now - idleSince(i) >= months * MONTH;
const FILTERS = {
  never: (i) => !i.plays, watched: (i) => (i.media === 'tv' ? i.watchedEpisodes >= i.episodes : i.finished > 0),
  started: (i) => i.plays > 0 && (i.media === 'tv' ? i.watchedEpisodes < i.episodes : !i.finished), versions: (i) => i.versions > 1
};
const perGb = (i) => i.seconds / 3600 / Math.max(0.1, i.size / 1e9);
const SORTS = {
  idle: (a, b) => idleSince(a) - idleSince(b), size: (a, b) => b.size - a.size, plays: (a, b) => b.plays - a.plays || b.seconds - a.seconds, hours: (a, b) => b.seconds - a.seconds,
  added: (a, b) => b.newest - a.newest, last: (a, b) => b.last - a.last, title: (a, b) => a.title.localeCompare(b.title),
  spare: (a, b) => (b.spare || 0) - (a.spare || 0),
  value: (a, b) => perGb(a) - perGb(b) || b.size - a.size
};
const total = (l) => ({ n: l.length, size: l.reduce((a, i) => a + i.size, 0) });

export function query(lib, q = {}, now = Date.now() / 1000) {
  const months = [3, 6, 12, 24, 36].includes(Number(q.months)) ? Number(q.months) : 12, text = norm(q.q);
  const l = lib.items.filter((i) => (!q.media || i.media === q.media) && (!q.section || i.section === q.section) && (!q.res || i.res === q.res)
    && (!text || norm(i.title).includes(text)) && (q.show === 'idle' ? isIdle(i, months, now) : FILTERS[q.show] ? FILTERS[q.show](i) : true));
  l.sort((a, b) => (SORTS[q.sort] || SORTS.idle)(a, b) || a.title.localeCompare(b.title));
  const from = Math.max(0, Math.floor(Number(q.from) || 0));
  // The paths go along only where they are shown: the list of duplicates.
  const part = l.slice(from, from + 60).map(({ doubles, ...i }) => (q.show === 'versions' && doubles ? { ...i, doubles } : i));
  return { ...total(l), spare: l.reduce((a, i) => a + (i.spare || 0), 0), from, items: part };
}

// Started and not finished, one line per person. A movie: opened, not watched to the
// end. A series: at least one episode played, and episodes on Plex not seen yet.
// Somebody who only ticked episodes off never started watching here.
export const isOpen = (i, w) => w.plays > 0 && (i.media === 'tv' ? w.episodes < i.episodes : !w.episodes && w.percent >= OPENED);
export function unfinished(lib, q = {}, now = Date.now() / 1000) {
  const when = q.when === '30' ? (w) => now - w.last <= 30 * DAY : q.when === 'old' ? (w) => now - w.last > 6 * MONTH : () => true;
  const all = lib.items.filter((i) => !['movie', 'tv'].includes(q.media) || i.media === q.media).map((i) => ({ i, l: i.watchers.filter((w) => isOpen(i, w) && when(w)) })).filter((x) => x.l.length);
  const nameOf = (w) => lib.faces?.get(w.who)?.name || 'Someone', people = new Map();
  for (const { l } of all) for (const w of l) { const o = people.get(w.who) || { name: nameOf(w), thumb: lib.faces?.get(w.who)?.thumb || '', n: 0 }; o.n++; people.set(w.who, o); }
  const mine = q.person ? all.map((x) => ({ ...x, l: x.l.filter((w) => nameOf(w) === q.person) })).filter((x) => x.l.length) : all;
  const last = (x) => Math.max(...x.l.map((w) => w.last)), far = (x) => Math.max(...x.l.map((w) => (x.i.media === 'tv' ? w.episodes / x.i.episodes : w.percent / 100)));
  mine.sort((a, b) => (q.sort === 'near' ? far(b) - far(a) : q.sort === 'long' ? last(a) - last(b) : last(b) - last(a)) || a.i.title.localeCompare(b.i.title));
  const from = Math.max(0, Math.floor(Number(q.from) || 0));
  return {
    n: mine.length, all: all.length, from, people: [...people.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)),
    items: mine.slice(from, from + 24).map(({ i, l }) => ({ key: i.key, id: i.id, media: i.media, title: i.title, year: i.year, minutes: i.minutes, episodes: i.episodes, people: named(l.sort((a, b) => b.last - a.last), lib.faces).map((w) => ({ name: w.name, thumb: w.thumb, last: w.last, ...(i.media === 'tv' ? { episodes: w.episodes } : { percent: Math.min(99, Math.round(w.percent)) }) })) }))
  };
}
// Who watched the most, for the first page.
export function viewers(lib) {
  const m = new Map();
  for (const i of lib.items) for (const w of i.watchers) { const o = m.get(w.who) || { who: w.who, seconds: 0, movies: 0, episodes: 0, last: 0 }; o.seconds += w.seconds; o.last = Math.max(o.last, w.last); if (i.media === 'tv') o.episodes += w.episodes; else o.movies += w.episodes ? 1 : 0; m.set(w.who, o); }
  return named([...m.values()].filter((p) => p.seconds > 0).sort((a, b) => b.seconds - a.seconds), lib.faces);
}

export function overview(lib, now = Date.now() / 1000) {
  const { items, files } = lib, movies = items.filter((i) => i.media === 'movie'), series = items.filter((i) => i.media === 'tv');
  const split = (key) => { const m = new Map(); for (const f of files) { const x = m.get(f[key]) || { name: f[key], n: 0, size: 0 }; x.n++; x.size += f.size; m.set(f[key], x); } return [...m.values()].sort((a, b) => b.size - a.size); };
  // Month by month, the last two years; what came before is where the line starts.
  const monthOf = (s) => { const d = new Date(s * 1000); return d.getFullYear() * 12 + d.getMonth(); }, end = monthOf(now), start = end - 23, added = new Array(24).fill(0);
  let had = 0;
  for (const f of files) { const m = monthOf(f.addedAt); if (m < start) had += f.size; else added[Math.min(m, end) - start] += f.size; }
  const growth = added.map((size, i) => ({ month: `${Math.floor((start + i) / 12)}-${String((start + i) % 12 + 1).padStart(2, '0')}`, added: size, total: (had += size) }));
  const genres = new Map();
  for (const i of items) for (const g of i.genres || []) { const x = genres.get(g) || { name: g, n: 0, size: 0, seconds: 0 }; x.n++; x.size += i.size; x.seconds += i.seconds; genres.set(g, x); }
  return {
    all: total(items), movies: total(movies), series: { ...total(series), episodes: series.reduce((a, i) => a + i.episodes, 0) },
    watched: { movies: movies.filter((i) => i.finished).length, episodes: series.reduce((a, i) => a + i.watchedEpisodes, 0) },
    never: total(items.filter(FILTERS.never)), idle: total(items.filter((i) => isIdle(i, 12, now))), versions: { n: items.filter(FILTERS.versions).length, size: items.reduce((a, i) => a + (i.spare || 0), 0) },
    seconds: items.reduce((a, i) => a + i.seconds, 0), growth, quality: split('res'), codecs: split('codec').slice(0, 6),
    genres: [...genres.values()].sort((a, b) => b.seconds - a.seconds).slice(0, 10),
    people: viewers(lib).slice(0, 8), sections: lib.sections, playsSince: lib.playsSince, at: lib.at, missing: lib.missing
  };
}

// ---------------------------------------------------------------------------
// The live copy: kept for 15 minutes, then rebuilt behind the page's back.
// ---------------------------------------------------------------------------
const FRESH_MS = 15 * 60 * 1000;
let good = null, running = null;
const on = (s, k) => !!(s?.url && s[k]);
const mark = () => { const s = load().services; return JSON.stringify([s.plex?.url, s.plex?.token, s.plex?.selectedLibraries, s.tautulli?.url]); };

// Name and Plex picture of everyone in the history. Tautulli knows both; without
// it the accounts in NickSeer and the names in Plex are used.
async function facesOf(plays, accounts, owner) {
  const m = new Map(), add = (id, name, thumb) => { id = String(id ?? ''); if (!id) return; const o = m.get(id) || { name: '', thumb: '' }; o.name ||= String(name || ''); if (!o.thumb && /^https:\/\//.test(thumb || '')) o.thumb = thumb; m.set(id, o); };
  const { services, auth } = load();
  if (on(services.tautulli, 'apikey')) for (const u of await tautulli.users().catch(() => []) || []) add(u.user_id, u.friendly_name || u.username, u.thumb);
  for (const u of auth?.users || []) add(u.plexId, u.username, u.thumb);
  for (const a of accounts) add(a.id === '1' && owner ? owner : a.id, a.name);
  for (const p of plays) if (p.name) add(p.who, p.name);
  return m;
}
export const named = (watchers, faces) => (watchers || []).map(({ who, ...w }) => ({ ...w, name: faces?.get(who)?.name || 'Someone', thumb: faces?.get(who)?.thumb || '' }));

async function read() {
  const { services } = load(), missing = [];
  if (!on(services.plex, 'token')) throw new Error('Plex is not connected');
  const part = (name, job) => job.catch((e) => { console.warn(`[library] ${name} not read:`, e.message); missing.push(name); return null; });
  const [files, map, t, p, people] = await Promise.all([
    plex.allFiles(), plex.libraryMap(),
    on(services.tautulli, 'apikey') ? part('Tautulli', tautulli.plays()) : null,
    part('the Plex history', plex.plays()), plex.accounts().catch(() => [])
  ]);
  // Without any history everything would look "never watched": say so instead.
  if (!t && !p) throw new Error('No watch history could be read just now, so nothing can be said about what was watched.');
  const all = samePeople(mergePlays(t || [], p || []), people), mine = people.find((a) => a.id === '1');
  const owner = (mine && all.find((x) => x.from === 'tautulli' && x.name && x.name.toLowerCase() === mine.name.toLowerCase())?.who) || (mine ? '1' : '');
  const lib = build(files, all, Date.now() / 1000, owner), ids = keyIndex(map);
  lib.faces = await facesOf(all, people, owner);
  for (const i of lib.items) { const hit = ids.get(i.key); if (hit) i.id = hit.id; }
  return { ...lib, missing };
}
export function library(force = false) {
  const key = mark(), had = good?.key === key ? good : null;
  const again = () => (running ||= read().then((lib) => { good = { key, lib, at: Date.now() }; return lib; }).finally(() => { running = null; }));
  if (force || !had) return again();
  if (Date.now() - had.at > FRESH_MS) again().catch((e) => console.warn('[library] kept the previous copy:', e.message));
  return Promise.resolve(had.lib);
}

// Marks the file Radarr or Sonarr looks after. Without them nothing is marked.
export async function withOwner(i) {
  if (!i.doubles) return i;
  const mine = new Set(await (i.media === 'tv' ? arr.sonarrFiles(i.id, i.title) : arr.radarrFiles()).catch(() => []));
  const who = i.media === 'tv' ? 'Sonarr' : 'Radarr';
  return { ...i, doubles: i.doubles.map((d) => {
    const hit = d.copies.filter((c) => c.paths.some((p) => mine.has(arr.fileId(p, c.size))));
    // Two files with the same name and size: no telling which one it is.
    return hit.length === 1 ? { ...d, copies: d.copies.map((c) => (c === hit[0] ? { ...c, managed: who } : c)) } : d;
  }) };
}
export async function titles(q) {
  const lib = await library(), out = query(lib, q);
  out.items = await mapLimit(out.items, 8, async ({ seasons, genres, watchers, ...i }) => {
    const b = i.id ? await briefOf(i.media, i.id).catch(() => null) : null;
    return { ...await withOwner(i), faces: named(watchers.slice(0, 5), lib.faces).map(({ name, thumb }) => ({ name, thumb })), poster: tmdb.img(b?.poster_path, 'w185') };
  });
  return out;
}
export async function open(q) {
  const out = unfinished(await library(), q);
  out.items = await mapLimit(out.items, 8, async (i) => { const b = i.id ? await briefOf(i.media, i.id).catch(() => null) : null; return { ...i, poster: tmdb.img(b?.poster_path, 'w342'), backdrop: tmdb.img(b?.backdrop_path, 'w780') }; });
  return out;
}
// Who finished which film of a collection: { 603: [{ name, thumb }] }.
export async function watchedBy(ids) {
  const lib = await library(), out = {};
  for (const i of lib.items) if (i.media === 'movie' && ids.has(Number(i.id))) out[i.id] = named(i.watchers.filter((w) => w.episodes), lib.faces).map(({ name, thumb }) => ({ name, thumb }));
  return out;
}
export async function title(key) {
  const lib = await library(), i = lib.items.find((x) => x.key === String(key));
  if (!i) throw new Error('Not in the library any more');
  return { ...await withOwner(i), watchers: named(i.watchers, lib.faces), idleSince: idleSince(i), hoursPerGb: perGb(i) };
}
export default { library, titles, title, open, unfinished, watchedBy, viewers, overview, query, build, mergePlays };

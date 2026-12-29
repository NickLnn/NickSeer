// "Report a problem": something is wrong with a title you own. The report goes to
// the admins, and the person who sent it hears back when it is solved.
// Kept in <CONFIG_DIR>/problems.json.
import crypto from 'crypto';
import { jsonStore } from '../lib/store.js';

export const KINDS = {
  subtitles: 'Subtitles are wrong or missing', sound: 'No sound or wrong language', picture: 'Bad picture',
  playback: 'It does not play', wrong: 'Wrong film or episode', other: 'Something else'
};
const MAX = 500, MAX_OPEN = 20;
const store = jsonStore('problems.json', (s) => { if (!Array.isArray(s.list)) s.list = []; });
const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
const number = (v) => { const n = Number(v); return Number.isInteger(n) && n >= 0 && n < 10000 ? n : null; };
const text = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, n);

export const all = () => [...store.data().list].sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || (b.doneAt || b.at) - (a.doneAt || a.at));
export const of = (who) => (String(who || '').trim() ? all().filter((p) => same(p.by, who)) : []);
export const openCount = () => store.data().list.filter((p) => p.status === 'open').length;

// `title` comes from the library, not from the browser.
export function report(by, { media, id, title, poster, kind, season, episode, note }) {
  if (!['movie', 'tv'].includes(media) || !/^\d{1,10}$/.test(String(id))) throw new Error('bad title');
  if (!Object.hasOwn(KINDS, kind)) throw new Error('Choose what is wrong');
  const p = { id: crypto.randomUUID(), media, tmdbId: Number(id), title: text(title, 200), poster: poster || null, kind, note: text(note, 500), by: String(by || ''), at: Date.now(), status: 'open' };
  if (kind === 'other' && !p.note) throw new Error('Write a few words about it');
  if (media === 'tv') { p.season = number(season); p.episode = p.season == null ? null : number(episode); }
  const list = store.data().list, mine = list.filter((x) => x.status === 'open' && same(x.by, by));
  const had = mine.find((x) => x.media === media && x.tmdbId === p.tmdbId && x.kind === kind && x.season === p.season && x.episode === p.episode);
  if (had) return { problem: had, again: true };
  if (mine.length >= MAX_OPEN) throw new Error('You have many open reports. Wait until some are solved.');
  list.push(p);
  // The oldest solved ones make room, never an open one.
  while (list.length > MAX) { const i = list.findIndex((x) => x.status !== 'open'); if (i < 0) break; list.splice(i, 1); }
  store.save();
  return { problem: p };
}
const find = (id) => { const p = store.data().list.find((x) => x.id === id); if (!p) throw new Error('This report is gone'); return p; };
export function close(id, who, { status, reply }) {
  if (!['fixed', 'wontfix'].includes(status)) throw new Error('bad status');
  const p = find(id);
  if (p.status !== 'open') return { problem: p, already: true };
  Object.assign(p, { status, reply: text(reply, 300), doneBy: String(who || ''), doneAt: Date.now() });
  store.save();
  return { problem: p };
}
export function withdraw(id, who) {
  const p = find(id);
  if (!same(p.by, who) || !String(who || '').trim()) throw new Error('Not your report');
  store.data().list = store.data().list.filter((x) => x !== p); store.save();
}
// The account is gone: the report stays for the admins, without the name.
export function forget(who) { let n = 0; for (const p of store.data().list) if (p.by && same(p.by, who)) { p.by = ''; n++; } if (n) store.save(); }
export const label = (p) => `${p.title}${p.season != null ? ` (season ${p.season}${p.episode != null ? `, episode ${p.episode}` : ''})` : ''}`;
export default { KINDS, all, of, openCount, report, close, withdraw, forget, label };

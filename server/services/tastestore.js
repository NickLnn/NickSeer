// What NickSeer remembers about each person's suggestions, besides what Plex
// already knows:
//   no    — titles they marked "Not interested": never suggested again
//   saw   — titles they marked "Seen it": watched somewhere else, so not suggested
//   likes — titles they picked when they had not watched much yet
//   want  — titles they said yes to in "Yes or no"
//   deck  — the ten cards of today and what they answered
//   shown — on how many days a title was near the front of a row on their Home,
//           so one they keep passing over makes room for others
// Kept per person in <CONFIG_DIR>/taste.json, never shared between people.
import fs from 'fs';
import path from 'path';
import { CONFIG_DIR } from '../config.js';
import trakt from './trakt.js';

const FILE = path.join(CONFIG_DIR, 'taste.json');
const REST_DAYS = 14;       // passed-over titles may come back after this
const MAX_SHOWN = 800, MAX_NO = 5000, MAX_LIKES = 30;
const SAVE_AFTER_MS = 5000; // Home opens a lot; one write covers them

let state = null, timer = null;

function all() {
  if (state) return state;
  try { state = JSON.parse(fs.readFileSync(FILE, 'utf8')); }
  catch (e) {
    // An unreadable file is set aside, not overwritten.
    if (e.code !== 'ENOENT') { console.warn('[taste] could not read taste.json:', e.message); try { fs.renameSync(FILE, FILE + '.bad'); } catch { /* keep going */ } }
    state = {};
  }
  if (!state || typeof state !== 'object' || Array.isArray(state)) state = {};
  if (!state.people || typeof state.people !== 'object') state.people = {};
  // No prototype: a person called "constructor" is just a name.
  state.people = Object.assign(Object.create(null), state.people);
  return state;
}
const keyOf = (who) => String(who || '').trim().toLowerCase() || '(nobody)';
const EMPTY = Object.freeze({ no: {}, saw: {}, want: {}, likes: {}, shown: {} });
const read = (who) => ({ ...EMPTY, ...all().people[keyOf(who)] });
const edit = (who) => { const p = (all().people[keyOf(who)] ||= {}); for (const k of Object.keys(EMPTY)) p[k] ||= {}; return p; };
const checked = (media, id) => { if (!['movie', 'tv'].includes(media) || !/^\d{1,10}$/.test(String(id))) throw new Error('bad title'); return `${media}:${id}`; };

function save() {
  clearTimeout(timer); timer = null;
  try {
    if (!fs.existsSync(CONFIG_DIR)) fs.mkdirSync(CONFIG_DIR, { recursive: true });
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
    fs.renameSync(tmp, FILE);
    return true;
  } catch (e) { console.warn('[taste] could not save:', e.message); return false; }
}
function saveSoon() { if (!timer) { timer = setTimeout(save, SAVE_AFTER_MS); timer.unref?.(); } }

// Days counted on the server's own clock, so "tomorrow" starts at midnight.
export const dayOf = (now = Date.now()) => Math.floor((now - new Date(now).getTimezoneOffset() * 60000) / 86400000);

export function notInterested(who) { return new Set(Object.keys(read(who).no)); }
export function seenElsewhere(who) { return new Set(Object.keys(read(who).saw)); }
// The same, with what they watched on their own Trakt account.
export function seenAnywhere(who) { return new Set([...seenElsewhere(who), ...trakt.seenOn(who)]); }
export function setNotInterested(who, media, id, on) { mark('no', who, media, id, on); }
export function setSeen(who, media, id, on) { mark('saw', who, media, id, on); }
// Said yes to: [{ media, id, at }], latest first.
export function wants(who) { return Object.entries(read(who).want).map(([k, at]) => ({ media: k.split(':')[0], id: Number(k.split(':')[1]), at })).sort((a, b) => b.at - a.at); }

// Today's cards: { day, cards, said: { 'movie:1': 'want' | 'seen' | 'no' } }.
export function deck(who, day = dayOf()) { const d = read(who).deck; return d?.day === day && d.cards?.length ? d : null; }
export function setDeck(who, day, cards) { const d = (edit(who).deck = { day, cards, said: {} }); saveSoon(); return d; }
const LIST = { want: 'want', seen: 'saw', no: 'no' };
// One answer; `say` empty takes the last one back.
export function answer(who, media, id, say, day = dayOf()) {
  const k = checked(media, id), d = deck(who, day);
  if (!d?.cards.some((c) => `${c.media}:${c.id}` === k)) throw new Error('That card is not from today');
  if (say && !Object.hasOwn(LIST, say)) throw new Error('unknown answer');
  const p = edit(who), had = d.said[k];
  if (had) delete p[LIST[had]][k];
  delete d.said[k];
  if (say) { d.said[k] = say; mark(LIST[say], who, media, id, true); }
  else if (!save()) throw new Error('Could not save it');
  return d;
}
function mark(list, who, media, id, on) {
  const k = checked(media, id), marks = edit(who)[list];
  if (on) {
    marks[k] = Date.now();
    const keys = Object.keys(marks);
    if (keys.length > MAX_NO) for (const old of keys.sort((a, b) => marks[a] - marks[b]).slice(0, keys.length - MAX_NO)) delete marks[old];
  } else delete marks[k];
  if (!save()) throw new Error('Could not save it');
}

// Titles they said they like: [{ media, id, title, at }].
export function likes(who) { return Object.entries(read(who).likes).map(([k, v]) => ({ media: k.split(':')[0], id: Number(k.split(':')[1]), title: v.title, at: v.at })); }
export function setLikes(who, titles) {
  if (!Array.isArray(titles) || titles.length > MAX_LIKES) throw new Error('Too many titles');
  const next = {}, had = read(who).likes;
  for (const t of titles) { const k = checked(t?.media, t?.id); next[k] = { title: String(t.title || '').slice(0, 200), at: had[k]?.at || Date.now() }; }
  const p = edit(who);
  p.likes = next; delete p.asked;
  if (!save()) throw new Error('Could not save it');
}
// "Not now" on the question: do not ask again.
export function askedAlready(who) { return !!read(who).asked; }
export function stopAsking(who) { edit(who).asked = Date.now(); if (!save()) throw new Error('Could not save it'); }

// [days shown, last day] after one more look today.
export function nextShown(prev, today) {
  if (!prev) return [1, today];
  if (prev[1] === today) return prev;
  return [today - prev[1] > REST_DAYS ? 1 : prev[0] + 1, today];
}
// 1 = as good as new, 0.6 the day after it was shown, down to 0.1 for one passed
// over day after day. Today's
// look does not count yet, so the page stays the same during the day.
export function restFactor(entry, today) {
  if (!entry || today - entry[1] > REST_DAYS) return 1;
  const days = entry[1] === today ? entry[0] - 1 : entry[0];
  return Math.max(0.1, 0.6 ** Math.max(0, days));
}
export function shownFactor(who, today = dayOf()) {
  const { shown } = read(who);
  return (key) => restFactor(shown[key], today);
}
export function noteShown(who, keys, today = dayOf()) {
  const p = edit(who);
  let changed = false;
  for (const k of keys) { const next = nextShown(p.shown[k], today); if (next !== p.shown[k]) { p.shown[k] = next; changed = true; } }
  if (!changed) return;
  const list = Object.entries(p.shown).filter(([, v]) => today - v[1] <= REST_DAYS).sort((a, b) => b[1][1] - a[1][1]).slice(0, MAX_SHOWN);
  p.shown = Object.fromEntries(list);
  saveSoon();
}

// A new account with the same name must not inherit the old one's choices.
export function forget(who) { if (all().people[keyOf(who)]) { delete state.people[keyOf(who)]; save(); } }

export default { wants, deck, setDeck, answer, notInterested, setNotInterested, seenElsewhere, seenAnywhere, setSeen, likes, setLikes, askedAlready, stopAsking, shownFactor, noteShown, forget, dayOf };

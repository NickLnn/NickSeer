// Each person's own Trakt account (trakt.tv), when they connected one.
//   Out: "Seen it" in NickSeer is added to their history there.
//   In:  what they watched there counts as seen on their Home.
// Kept per person in <CONFIG_DIR>/trakt.json and never shared. The keys in it
// never leave the server. `net` is what the tests replace.
import { load } from '../config.js';
import { jsonStore } from '../lib/store.js';

const API = 'https://api.trakt.tv', AUTH = 'https://auth.trakt.tv';
const STALE = 60 * 60000, FRESH = 5 * 60000, AGAIN = 10 * 60000, MAX_PAGES = 200;
export const net = { fetch: (...a) => fetch(...a), wait: (ms) => new Promise((r) => setTimeout(r, ms)), clientId: () => load().trakt?.clientId || '' };

const store = jsonStore('trakt.json', (s) => { s.people = Object.assign(Object.create(null), s.people); });
const people = () => store.data().people;
const keyOf = (who) => String(who || '').trim().toLowerCase();
const titleKey = (media, id) => { if (!['movie', 'tv'].includes(media) || !/^\d{1,10}$/.test(String(id))) throw new Error('bad title'); return `${media}:${Number(id)}`; };
const keep = () => { try { store.save(); } catch { /* said in the log; kept in memory */ } };

class Refused extends Error { constructor(status, message) { super(message || `Trakt answered ${status}`); this.status = status; } }
const headers = (token) => ({ 'Content-Type': 'application/json', 'User-Agent': 'NickSeer/1.0', 'trakt-api-key': net.clientId(), 'trakt-api-version': '2', ...(token ? { Authorization: `Bearer ${token}` } : {}) });
const post = (url, body, token) => net.fetch(url, { method: 'POST', headers: headers(token), body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });

// ---- one thing at a time per person: an undo never overtakes what it undoes ----
const lines = new Map();
function inLine(k, job) {
  const next = (lines.get(k) || Promise.resolve()).catch(() => {}).then(job);
  lines.set(k, next); next.catch(() => {}).finally(() => { if (lines.get(k) === next) lines.delete(k); });
  return next;
}

// ---- keys: good for 7 days; the one that renews them works once ----
const renewing = new Map();
function renew(k) {
  if (renewing.has(k)) return renewing.get(k);
  const p = people()[k], job = (async () => {
    const r = await post(`${AUTH}/oauth/token`, { refresh_token: p.refresh, client_id: net.clientId(), redirect_uri: 'urn:ietf:wg:oauth:2.0:oob', grant_type: 'refresh_token' });
    if (r.status === 400 || r.status === 401 || r.status === 403) { p.broken = true; keep(); throw new Refused(401, 'Trakt wants you to connect again.'); }
    if (!r.ok) throw new Refused(r.status);
    setKeys(p, await r.json()); keep();
  })().finally(() => renewing.delete(k));
  renewing.set(k, job);
  return job;
}
function setKeys(p, t) { p.access = t.access_token; p.refresh = t.refresh_token; p.until = Date.now() + (Number(t.expires_in) || 604800) * 1000; delete p.broken; }

const lastPost = new Map();
async function call(k, path, body) {
  const p = people()[k];
  if (!p) throw new Refused(401, 'Not connected');
  if (p.broken) throw new Refused(401, 'Trakt wants you to connect again.');
  if (p.until - Date.now() < 60 * 60000) await renew(k);
  for (let turn = 0; ; turn++) {
    if (body) { const rest = 1100 - (Date.now() - (lastPost.get(k) || 0)); if (rest > 0) await net.wait(rest); lastPost.set(k, Date.now()); }   // one change a second
    const r = body ? await post(API + path, body, p.access) : await net.fetch(API + path, { headers: headers(p.access), signal: AbortSignal.timeout(30000) });
    if (r.ok) return { body: await r.json(), pages: Number(r.headers.get('x-pagination-page-count')) || 1 };
    if (turn) throw new Refused(r.status);
    if (r.status === 401) await renew(k);
    else if (r.status === 429) await net.wait(Math.min(10, Number(r.headers.get('retry-after')) || 2) * 1000);
    else throw new Refused(r.status);
  }
}
async function everyPage(k, path) {
  const out = [];
  for (let page = 1, last = 1; page <= last && page <= MAX_PAGES; page++) {
    const r = await call(k, `${path}?page=${page}&limit=250`);
    if (!Array.isArray(r.body)) throw new Error('Trakt sent something unexpected');
    out.push(...r.body); last = r.pages;
  }
  return out;
}

// ---- connecting: Trakt shows the person a page where they type a short code ----
const waiting = new Map();
export async function begin(who) {
  const k = keyOf(who);
  if (!k) throw new Error('Sign in first.');
  if (!net.clientId()) throw new Error('An admin has to add the Trakt code in Settings first.');
  const r = await post(`${AUTH}/oauth/device/code`, { client_id: net.clientId() });
  if (!r.ok) throw new Error([400, 401, 403, 404].includes(r.status) ? 'Trakt does not know the Client ID in Settings.' : 'Trakt does not answer just now. Try again in a minute.');
  const d = await r.json(), url = new URL(d.verification_url);
  if (url.protocol !== 'https:' || !/(^|\.)trakt\.tv$/.test(url.hostname)) throw new Error('Trakt sent something unexpected');
  waiting.set(k, { code: d.device_code, every: Math.max(1, d.interval) * 1000, next: 0, until: Date.now() + d.expires_in * 1000 });
  return { code: d.user_code, url: url.href, every: Math.max(1, d.interval), minutes: Math.round(d.expires_in / 60) };
}
// 'wait' | 'ok' | 'late' | 'no'
export async function check(who) {
  const k = keyOf(who), w = waiting.get(k);
  if (!w || Date.now() > w.until) { waiting.delete(k); return 'late'; }
  if (Date.now() < w.next) return 'wait';
  w.next = Date.now() + w.every;
  const r = await post(`${AUTH}/oauth/device/token`, { code: w.code, client_id: net.clientId() });
  if (r.status === 400) return 'wait';
  if (r.status === 429) { w.every += 1000; return 'wait'; }
  if (r.status >= 500) return 'wait';
  waiting.delete(k);
  if (!r.ok) return r.status === 418 ? 'no' : 'late';
  const old = people()[k], p = { at: 0, seen: [], added: {}, todo: {} };
  setKeys(p, await r.json()); people()[k] = p;
  try { p.name = String((await call(k, '/users/settings')).body?.user?.username || '').slice(0, 80); } catch { p.name = ''; }
  if (old?.name && old.name === p.name) { p.added = old.added; p.todo = old.todo; }
  store.save();
  await sync(who).catch((e) => console.warn('[trakt] first read failed:', e.message));
  return 'ok';
}
export async function disconnect(who) {
  const k = keyOf(who), p = people()[k];
  waiting.delete(k);
  if (!p) return;
  delete people()[k]; store.save();
  await post(`${AUTH}/oauth/revoke`, { token: p.access, client_id: net.clientId() }).catch(() => {});
}
export function forget(who) { const k = keyOf(who); waiting.delete(k); if (people()[k]) { delete people()[k]; store.save(); } }
export function state(who) {
  const p = people()[keyOf(who)];
  return { ready: !!net.clientId(), connected: !!p, ...(p ? { name: p.name, broken: !!p.broken, at: p.at, movies: p.seen.filter((x) => x[0] === 'm').length, series: p.seen.filter((x) => x[0] === 't').length, waiting: Object.keys(p.todo).length } : {}) };
}

// ---- in ----
async function read(k) {
  const p = people()[k];
  p.tried = Date.now();
  const films = await everyPage(k, '/sync/watched/movies'), shows = await everyPage(k, '/sync/watched/shows');
  if (people()[k] !== p) return;      // disconnected in the meantime
  const ids = (l, media, of) => l.map((x) => Number(x?.[of]?.ids?.tmdb)).filter((n) => n > 0).map((n) => `${media}:${n}`);
  p.seen = [...new Set([...ids(films, 'movie', 'movie'), ...ids(shows, 'tv', 'show')])]; p.at = Date.now(); keep();
  // What could not be sent before.
  for (const [key, what] of Object.entries(p.todo).slice(0, 20)) { const r = await (what === 'on' ? add(k, key) : drop(k, key)); if (r === 'later') break; }
}
export const sync = (who) => { const k = keyOf(who); return inLine(k, () => { if (!people()[k]) throw new Error('Not connected'); return read(k); }); };

const sets = new WeakMap(), NONE = Object.freeze(new Set());
// What this person watched on Trakt, as known now. Older than an hour: read again
// in the background, so no page ever waits for Trakt.
export function seenOn(who) {
  const k = keyOf(who), p = k && people()[k];
  if (!p) return NONE;
  if (!p.broken && Date.now() - p.at > STALE && Date.now() - (p.tried || 0) > AGAIN) { p.tried = Date.now(); sync(who).catch((e) => console.warn('[trakt] not read:', e.message)); }
  if (!sets.has(p.seen)) sets.set(p.seen, new Set(p.seen));
  return sets.get(p.seen);
}

// ---- out ----
const lasting = (e) => e instanceof Refused && e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status);
// Trakt does not stop duplicates, so nothing is sent that is there already.
async function add(k, key) {
  const p = people()[k], [media, id] = key.split(':'), list = media === 'movie' ? 'movies' : 'shows';
  try {
    if (Date.now() - p.at > FRESH) { delete p.todo[key]; await read(k); }
    if (p.seen.includes(key)) { delete p.todo[key]; keep(); return 'already'; }
    const r = (await call(k, '/sync/history', { [list]: [{ ids: { tmdb: Number(id) }, watched_at: 'unknown' }] })).body;
    delete p.todo[key];
    if (!((r.added?.movies || 0) + (r.added?.episodes || 0))) { keep(); return 'missing'; }
    p.seen = [...p.seen, key]; p.added[key] = []; keep();
  } catch (e) {
    console.warn('[trakt] not sent:', e.message);
    if (lasting(e)) { delete p.todo[key]; keep(); return 'refused'; }
    p.todo[key] = 'on'; keep(); return 'later';
  }
  // Which entries are ours, so that an undo takes out those and nothing else.
  try {
    const of = media === 'movie' ? 'movie' : 'show', found = (await call(k, `/search/tmdb/${id}?type=${of}`)).body.find((x) => x?.[of]?.ids?.tmdb === Number(id));
    if (found) { p.added[key] = (await everyPage(k, `/sync/history/${list}/${found[of].ids.trakt}`)).map((x) => x.id).filter(Number.isSafeInteger); keep(); }
  } catch (e) { console.warn('[trakt] own entries not read:', e.message); }
  return 'added';
}
async function drop(k, key) {
  const p = people()[k];
  if (p.todo[key] === 'on') { delete p.todo[key]; keep(); return 'removed'; }
  const ids = p.added[key];
  if (!ids?.length) { delete p.todo[key]; keep(); return p.seen.includes(key) ? 'kept' : 'none'; }
  try { await call(k, '/sync/history/remove', { ids }); }
  catch (e) { console.warn('[trakt] not taken out:', e.message); if (lasting(e)) { delete p.todo[key]; keep(); return 'kept'; } p.todo[key] = 'off'; keep(); return 'later'; }
  delete p.todo[key]; delete p.added[key]; p.seen = p.seen.filter((x) => x !== key); keep();
  return 'removed';
}
// "Seen it" pressed or undone. A whole series is only sent when they said so (all).
export function tell(who, media, id, on, all) {
  const k = keyOf(who), key = titleKey(media, id);
  return inLine(k, () => {
    const p = people()[k];
    if (!p) return 'off';
    if (!on) return drop(k, key);
    if (p.todo[key] === 'off') { delete p.todo[key]; keep(); return 'already'; }
    if (media === 'tv' && !all) return p.seen.includes(key) ? 'already' : 'ask';
    return add(k, key);
  });
}
export async function test() {
  if (!net.clientId()) throw new Error('Fill in the Client ID first.');
  const r = await net.fetch(`${API}/movies/trending?limit=1`, { headers: headers(), signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(r.status === 403 || r.status === 401 ? 'Trakt does not know this Client ID.' : `Trakt answered ${r.status}`);
  return { message: 'Trakt knows this Client ID' };
}
export const reset = () => { store.reset(); lines.clear(); waiting.clear(); lastPost.clear(); };
export default { begin, check, disconnect, forget, state, sync, seenOn, tell, test, reset };

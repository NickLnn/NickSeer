// watchlist.js — Plex watchlist requests.
//
// When someone you included adds a title to their Plex watchlist, it is put in
// the approval queue under their name. Nothing here ever adds to Radarr or
// Sonarr: every watchlist request is PENDING, whatever the "admin approves"
// switch says.
//
// Two ways to read a watchlist:
//   own     the person's own Plex token (they used Sign in with Plex)
//   friend  the server owner's token, through the same API app.plex.tv uses to
//           show a friend's watchlist. Not officially documented by Plex, and
//           it only shows lists the friend lets their friends see.
// "own" is tried first; if it fails and the person is a friend, "friend" is.
// Both give the same permanent ids (a person's uuid, a title's ratingKey), so
// switching between them neither duplicates people nor repeats titles.
//
// The first time a person's list is read, everything on it is only remembered
// (the baseline). Requests come from titles added after that.
//
// State lives in <CONFIG_DIR>/watchlist.json, not settings.json, so saving the
// Settings page can never overwrite it. It holds no tokens.
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { load, mutateRequests, CONFIG_DIR } from '../config.js';
import plexauth from './plexauth.js';
import plex from './plex.js';
import arr from './arr.js';
import tmdb from './tmdb.js';
import * as telegram from './telegram.js';
import * as discord from './discord.js';

const FILE = path.join(CONFIG_DIR, 'watchlist.json');
const COMMUNITY = 'https://community.plex.tv/api';
const DISCOVER = 'https://discover.provider.plex.tv';
const PAGE = 100;
const MAX_PAGES = 30;
// More new titles than this in one check is not someone browsing: it is a list
// that just became visible, or a bulk import. They are remembered, not requested.
export const MAX_NEW = 15;
export const EVERY_MS = 5 * 60 * 1000;

// --- state ------------------------------------------------------------------
let state = null;
function read() {
  if (state) return state;
  try { state = JSON.parse(fs.readFileSync(FILE, 'utf8')); }
  catch (e) {
    if (e.code !== 'ENOENT') console.warn('[watchlist] could not read watchlist.json:', e.message);
    state = {};
  }
  if (!state || typeof state !== 'object') state = {};
  state.enabled = !!state.enabled;
  if (!state.people || typeof state.people !== 'object') state.people = {};
  // plexId -> uuid, so an account is still recognised after its token expires.
  if (!state.links || typeof state.links !== 'object') state.links = {};
  return state;
}
function write() {
  try {
    if (!fs.existsSync(CONFIG_DIR)) fs.mkdirSync(CONFIG_DIR, { recursive: true });
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, FILE);
  } catch (e) { console.warn('[watchlist] could not save watchlist.json:', e.message); }
}

// --- Plex -------------------------------------------------------------------
function headers(token) {
  return {
    accept: 'application/json', 'content-type': 'application/json',
    'X-Plex-Token': token, 'X-Plex-Product': 'NickSeer', 'X-Plex-Client-Identifier': plexauth.clientId()
  };
}
async function getJson(url, token, opts = {}) {
  const res = await fetch(url, { ...opts, headers: headers(token), signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`Plex answered ${res.status}`);
  return res.json();
}
async function community(query, variables) {
  const token = load().services?.plex?.token;
  if (!token) throw new Error('The Plex server is not set up in Settings yet.');
  const j = await getJson(COMMUNITY, token, { method: 'POST', body: JSON.stringify({ query, variables }) });
  if (j.errors?.length) throw new Error('Plex: ' + String(j.errors[0]?.message || 'error').slice(0, 160));
  return j.data || {};
}

const uuids = new Map();   // plexId -> { uuid, username }
async function identity(plexId, token) {
  if (plexId && uuids.has(plexId)) return uuids.get(plexId);
  const u = await getJson('https://plex.tv/api/v2/user', token);
  if (!u.uuid) throw new Error('Plex did not return an account id.');
  const out = { uuid: String(u.uuid), username: String(u.username || u.title || '') };
  if (plexId) uuids.set(plexId, out);
  return out;
}

// Everyone whose watchlist can be read: your Plex friends, plus NickSeer
// accounts that signed in with Plex. The server owner is left out.
//   { id, name, account, role, own (token or null), friend }
export async function people() {
  const c = load();
  const users = c.auth?.users || [];
  const token = c.services?.plex?.token;
  if (!token) throw new Error('The Plex server is not set up in Settings yet.');
  const [owner, friends, linked] = await Promise.all([
    identity('', token).catch(() => null),
    community('query { allFriendsV2 { user { id username displayName } } }').then((d) => ({ list: (d.allFriendsV2 || []).map((f) => f.user).filter((u) => u?.id) })).catch((e) => ({ list: [], error: e.message })),
    Promise.all(users.filter((u) => u.plexId && u.plexToken).map(async (u) => {
      const links = read().links;
      try { const me = await identity(String(u.plexId), u.plexToken); links[u.plexId] = me.uuid; return { u, uuid: me.uuid }; }
      catch { return links[u.plexId] ? { u, uuid: links[u.plexId] } : null; }
    }))
  ]);
  const out = new Map();
  for (const l of linked) {
    if (l) out.set(l.uuid, { id: l.uuid, name: l.u.username, account: l.u.username, role: l.u.role || 'user', own: l.u.plexToken, friend: false });
  }
  for (const f of friends.list) {
    const id = String(f.id);
    if (out.has(id)) { out.get(id).friend = true; continue; }
    // An account with the same name, if it is not linked to a different Plex
    // account and is not an admin.
    const names = [f.username, f.displayName].filter(Boolean).map((n) => String(n).toLowerCase());
    const acc = users.find((u) => !u.plexId && u.role !== 'admin' && names.includes(String(u.username).toLowerCase()));
    out.set(id, { id, name: f.username || f.displayName || 'Plex friend', account: acc?.username || null, role: acc ? 'user' : null, own: null, friend: true });
  }
  if (owner) out.delete(owner.uuid);
  return { list: [...out.values()].sort((a, b) => a.name.localeCompare(b.name)), error: friends.error || null };
}

const mediaOf = (t) => ({ movie: 'movie', show: 'tv' }[String(t || '').toLowerCase()] || null);

async function readOwn(token) {
  const items = [];
  for (let p = 0; p < MAX_PAGES; p++) {
    const j = await getJson(`${DISCOVER}/library/sections/watchlist/all?includeGuids=1&X-Plex-Container-Start=${p * PAGE}&X-Plex-Container-Size=${PAGE}`, token);
    const mc = j?.MediaContainer;
    if (!mc) throw new Error('Plex: unexpected watchlist answer');
    const page = mc.Metadata || [];
    for (const m of page) if (m.ratingKey) items.push({ key: String(m.ratingKey), title: m.title || '', media: mediaOf(m.type), guids: m.Guid || null });
    if (!page.length || items.length >= Number(mc.totalSize ?? mc.size ?? 0)) break;
  }
  return items;
}

async function readFriend(id) {
  const items = [];
  let after = null;
  for (let p = 0; p < MAX_PAGES; p++) {
    const d = await community('query W($uuid: ID!, $first: PaginationInt!, $after: String) { user(id: $uuid) { watchlist(first: $first, after: $after) { nodes { id title type } pageInfo { hasNextPage endCursor } } } }', { uuid: id, first: PAGE, after });
    const w = d.user?.watchlist;
    if (!w) throw new Error('This watchlist is private.');
    for (const n of w.nodes || []) if (n?.id) items.push({ key: String(n.id), title: n.title || '', media: mediaOf(n.type), guids: null });
    if (!w.pageInfo?.hasNextPage || !w.pageInfo.endCursor) break;
    after = w.pageInfo.endCursor;
  }
  return items;
}

async function readList(p) {
  if (p.own) {
    try { return { items: await readOwn(p.own), via: 'own' }; }
    catch (e) { if (!p.friend) throw e; }
  }
  return { items: await readFriend(p.id), via: 'friend' };
}

// The latest titles on one account's watchlist, for that person's own
// suggestions: [{ media, id, title }]. Read with their own Plex sign-in, or as
// a friend only if you included them in Settings. Nothing is requested here.
export async function latestOf(username, max = 8) {
  const u = (load().auth?.users || []).find((x) => String(x.username).toLowerCase() === String(username || '').toLowerCase());
  if (!u) return [];
  let items = null;
  if (u.plexToken) {
    try {
      const j = await getJson(`${DISCOVER}/library/sections/watchlist/all?includeGuids=1&sort=watchlistedAt:desc&X-Plex-Container-Start=0&X-Plex-Container-Size=${max}`, u.plexToken);
      items = (j?.MediaContainer?.Metadata || []).map((m) => ({ key: String(m.ratingKey), title: m.title || '', media: mediaOf(m.type), guids: m.Guid || null }));
    } catch { /* the sign-in expired: try as a friend */ }
  }
  if (!items) {
    const st = read();
    if (!st.enabled) return [];
    const p = (await people()).list.find((x) => x.account === u.username && x.friend && st.people[x.id]);
    if (!p) return [];
    items = await readFriend(p.id);
  }
  const out = await Promise.all(items.filter((i) => i.media).slice(0, max).map(async (i) => ({ media: i.media, title: i.title, id: await tmdbIdOf(i).catch(() => null) })));
  return out.filter((i) => i.id);
}

// --- one new title ----------------------------------------------------------
async function tmdbIdOf(item) {
  let guids = item.guids;
  if (!guids) {
    const j = await getJson(`${DISCOVER}/library/metadata/${encodeURIComponent(item.key)}`, load().services?.plex?.token);
    guids = j?.MediaContainer?.Metadata?.[0]?.Guid || [];
  }
  const ids = Object.fromEntries(guids.map((g) => String(g.id || '').split('://')).filter((x) => x.length === 2));
  if (Number(ids.tmdb) > 0) return Number(ids.tmdb);
  const list = item.media === 'tv' ? 'tv_results' : 'movie_results';
  for (const [src, id] of [['imdb_id', ids.imdb], ['tvdb_id', ids.tvdb]]) {
    if (!id) continue;
    const hit = (await tmdb.find(id, src))?.[list]?.[0];
    if (hit?.id) return Number(hit.id);
  }
  return null;
}

// Radarr / Sonarr by id. Sonarr's ids are compared per id space: a TMDB id can
// be some other series' TVDB id.
async function inArr(media, tmdbId, tvdbId) {
  if (media === 'movie') return (await arr.monitoredSet('radarr')).has(String(tmdbId));
  const slugs = (await arr.monitoredCatalog('sonarr'))?.slugs || {};
  return !!(slugs['tmdb:' + tmdbId] || (tvdbId && slugs['tvdb:' + tvdbId]));
}

// 'requested' | 'skipped'. Throws when something could not be checked right
// now (TMDB or Plex down): the title is then tried again at the next check.
async function consider(item, person, stillOn) {
  if (!item.media) return 'skipped';
  const tmdbId = await tmdbIdOf(item);
  if (!tmdbId) { console.warn(`[watchlist] no TMDB match for "${item.title}"`); return 'skipped'; }
  let d;
  try { d = await tmdb.details(item.media, tmdbId); }
  catch (e) { if (/^TMDB 404\b/.test(String(e.message))) return 'skipped'; throw e; }
  const title = String(d.title || d.name || item.title).slice(0, 300);
  const tvdbId = item.media === 'tv' && d.external_ids?.tvdb_id ? Number(d.external_ids.tvdb_id) : null;
  const lib = await plex.libraryMap();
  if (plex.isMediaInLibrary(lib, { id: tmdbId, media: item.media, tvdbId, imdbId: d.external_ids?.imdb_id || d.imdb_id, title, year: d.release_date || d.first_air_date })) return 'skipped';
  if (await inArr(item.media, tmdbId, tvdbId)) return 'skipped';

  const rq = {
    id: crypto.randomUUID(), status: 'pending', media: item.media, tmdbId, ...(tvdbId ? { tvdbId } : {}),
    title, poster: d.poster_path ? tmdb.img(d.poster_path, 'w500') : '',
    by: person.account || person.name, byRole: person.role || 'guest', source: 'watchlist', at: Date.now(),
    qualityProfileId: null, rootFolder: '', tags: [], newTags: [], ...(item.media === 'tv' ? { seasons: [] } : {})
  };
  // Checked and stored in one go, on the current list. A title someone already
  // asked for — waiting, approved or declined — is not asked for again.
  let added = false;
  mutateRequests((cur) => {
    if (!stillOn()) return;
    const known = cur.some((r) => ['pending', 'approved', 'declined'].includes(r.status)
      && String(r.tmdbId) === String(tmdbId) && (r.media === 'show' ? 'tv' : r.media) === item.media);
    if (known) return;
    cur.unshift(rq); added = true;
  });
  if (!added) return 'skipped';
  telegram.notify('pending', rq); discord.notify('pending', rq);
  return 'requested';
}

// --- the check --------------------------------------------------------------
async function check() {
  const st = read();
  if (!st.enabled) return;
  const on = Object.keys(st.people);
  const last = { at: Date.now(), requested: 0, error: null };
  try {
    if (on.length) {
      const { list, error } = await people();
      const byId = new Map(list.map((p) => [p.id, p]));
      for (const id of on) {
        const rec = st.people[id];
        const stillOn = () => read().enabled && read().people[id] === rec;
        if (!rec || !stillOn()) continue;
        const p = byId.get(id);
        if (!p) { rec.error = error || 'No longer a Plex friend, and not signed in with Plex.'; continue; }
        rec.name = p.name;
        try {
          const { items, via } = await readList(p);
          if (!stillOn()) continue;
          rec.via = via; rec.error = null; rec.note = null; rec.count = items.length;
          if (!rec.since) { rec.seen = items.map((i) => i.key); rec.since = Date.now(); continue; }
          const seen = new Set(rec.seen || []);
          const fresh = items.filter((i) => !seen.has(i.key));
          if (fresh.length > MAX_NEW) {
            rec.note = `${fresh.length} titles appeared at once, so they were not requested.`;
            rec.seen = [...seen, ...fresh.map((i) => i.key)];
            console.log(`[watchlist] ${p.name}: ${rec.note}`);
            continue;
          }
          for (const item of fresh) {
            if (!stillOn()) break;
            try {
              const r = await consider(item, p, stillOn);
              if (!stillOn()) break;
              if (r === 'requested') { last.requested++; console.log(`[watchlist] ${p.name}: requested "${item.title}"`); }
              rec.seen.push(item.key);
            } catch (e) { console.warn(`[watchlist] ${p.name}: "${item.title}" will be tried again: ${e.message}`); }
          }
        } catch (e) { rec.error = e.message; }
      }
    }
  } catch (e) { last.error = e.message; console.warn('[watchlist] check failed:', e.message); }
  st.last = last;
  write();
}

// One check at a time. A call during a check runs one more after it, so a
// person switched on meanwhile gets their baseline straight away.
let running = null, again = false;
export function run() {
  if (running) { again = true; return running; }
  running = (async () => {
    try { do { again = false; await check(); } while (again); }
    finally { running = null; }
  })();
  return running;
}

// For Settings. Never includes a token.
export async function status() {
  const st = read();
  let found = { list: [], error: null };
  try { found = await people(); } catch (e) { found.error = e.message; }
  const list = found.list.map((p) => ({ id: p.id, name: p.name, account: p.account, method: p.own ? 'own' : 'friend' }));
  // Someone included earlier who can't be found right now stays visible.
  for (const [id, rec] of Object.entries(st.people)) if (!list.some((p) => p.id === id)) list.push({ id, name: rec.name || 'Unknown', account: null, method: null });
  return {
    ok: true, enabled: st.enabled, everyMinutes: EVERY_MS / 60000, last: st.last || null, error: found.error,
    people: list.map((p) => {
      const r = st.people[p.id];
      return { ...p, on: !!r, count: r?.count ?? null, since: r?.since || null, error: r?.error || null, note: r?.note || null };
    })
  };
}

// Switching a person (or the whole feature) off forgets what was on the list,
// so switching it on again starts from a new baseline instead of requesting
// everything added in between.
export function configure({ enabled, people: ids }) {
  const st = read();
  const next = {};
  const want = Array.isArray(ids) ? [...new Set(ids.filter((x) => typeof x === 'string' && /^[\w-]{1,64}$/.test(x)))].slice(0, 200) : Object.keys(st.people);
  const on = enabled === undefined ? st.enabled : enabled === true;
  for (const id of want) {
    const old = st.people[id];
    next[id] = on && st.enabled && old ? old : { name: old?.name || '', seen: [], since: null };
  }
  st.people = next; st.enabled = on;
  write();
}

export function start() {
  const tick = () => { if (read().enabled) run().catch((e) => console.warn('[watchlist]', e.message)); };
  setTimeout(tick, 60 * 1000).unref();
  setInterval(tick, EVERY_MS).unref();
}

export default { latestOf, people, run, status, configure, start, MAX_NEW, EVERY_MS };

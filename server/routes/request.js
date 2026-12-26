import collections from '../services/collections.js';
// Requesting. The "admin approves" gate respects the auth.approvals TOGGLE
// (Settings → Users), not just whether login is required. If you're still
// seeing "will be approved automatically" for non-admins, this file MUST be
// in place AND the toggle (see auth-toggles.js) must be switched ON.
//
// Rule (mustQueue):
//   • Login not required at all           → always direct-add
//   • Login required, approvals toggle OFF → direct-add for everyone
//   • Login required, approvals toggle ON, requester is NOT admin → queue as pending
//   • Requester IS admin → always direct-add
import express from '../mini.js';
import { logDirect, roleOf } from '../lib/requestlog.js';
import { normalizeSeasons, seasonStates, seasonsCovered } from '../lib/seasons.js';
import arr from '../services/arr.js';
import tautulli from '../services/tautulli.js';
import plex from '../services/plex.js';
import tmdb from '../services/tmdb.js';
import auth from '../services/auth.js';
import { load, setRequests } from '../config.js';
import { allow, retryAfter } from '../lib/ratelimit.js';
import * as telegram from '../services/telegram.js';
import * as discord from '../services/discord.js';
import crypto from 'crypto';
import { cleanQuality, cleanType, suggestProfile, suggestRoot, sumStorage } from '../lib/quality.js';

const router = express.Router();
function kindFor(media) { return media === 'tv' || media === 'show' ? 'sonarr' : 'radarr'; }
function isAlreadyExists(msg) { const m = String(msg || '').toLowerCase(); return m.includes('has already been added') || m.includes('movieexistsvalidator') || m.includes('seriesexistsvalidator'); }
function userFrom(req) { const tok = (req.headers['authorization'] || '').replace(/^Bearer\s+/i, ''); return auth.verifyToken(tok); }

// Non-admins get the simple request window (quality / type / storage total)
// when login is on. With login off everyone is the owner, so the full one.
function isSimple(isAdmin) { return auth.isEnabled() && !isAdmin; }

// The profile and root folder NickSeer suggests for a simple request; see
// server/lib/quality.js. Nothing the browser sends about profiles, folders or
// tags is used: a non-admin never chooses those.
async function simpleOptions(kind, body) {
  const quality = cleanQuality(body.quality);
  const type = cleanType(body.type);
  const [profiles, roots] = await Promise.all([arr.qualityProfiles(kind).catch(() => []), arr.rootFolders(kind).catch(() => [])]);
  return { qualityProfileId: suggestProfile(profiles, quality, null), rootFolder: suggestRoot(roots, type, ''), tags: [], newTags: [], quality, type };
}

// Free space on every disk the Radarr and Sonarr root folders sit on, added
// up. Cached for a minute: every request window asks for it.
let storageMemo = { at: 0, value: null };
async function storageTotal(c) {
  if (storageMemo.value && Date.now() - storageMemo.at < 60000) return storageMemo.value;
  const kinds = ['radarr', 'sonarr'].filter((k) => c.services?.[k]?.url && c.services?.[k]?.apikey);
  const parts = await Promise.all(kinds.map(async (k) => {
    const [roots, disks] = await Promise.all([arr.rootFolders(k).catch(() => []), arr.diskSpace(k).catch(() => [])]);
    return { roots, disks };
  }));
  const { free, total } = sumStorage(parts);
  storageMemo = { at: Date.now(), value: { free, total } };
  return storageMemo.value;
}

function mustQueue(c, isAdmin) {
  if (!auth.isEnabled()) return false;
  if (isAdmin) return false;
  return !!c.auth?.approvals;
}

router.get('/options', async (req, res) => {
  const media = req.query.media || 'movie';
  const kind = kindFor(media);
  const c = load();
  const u = userFrom(req);
  const isAdmin = u && u.role === 'admin';
  const out = { kind, media, autoApprove: !mustQueue(c, isAdmin), servers: [{ id: kind, name: `${cap(kind)} (Default)` }], profiles: [], rootFolders: [], tags: [], requestAs: null };
  const s = c.services[kind];
  if (isSimple(isAdmin)) {
    // No profiles, root folders or tags leave the server for a non-admin.
    if (s?.url && s?.apikey) { out.simple = true; out.defaultQuality = '1080'; out.storage = await storageTotal(c).catch(() => null); out.servers = []; }
    else out.error = `${cap(kind)} is not configured — ask the admin to add it in Settings.`;
  } else if (s?.url && s?.apikey) {
    const [profiles, roots, tags] = await Promise.all([arr.qualityProfiles(kind).catch(() => []), arr.rootFolders(kind).catch(() => []), arr.tags(kind).catch(() => [])]);
    out.profiles = (profiles || []).map((p) => ({ id: p.id, name: p.name }));
    out.rootFolders = (roots || []).map((f) => ({ path: f.path, label: `${f.path}${f.freeSpace ? ` (${fmt(f.freeSpace)})` : ''}` }));
    out.tags = (tags || []).map((t) => ({ id: t.id, label: t.label }));
    out.defaultProfileId = s.qualityProfileId ?? out.profiles[0]?.id ?? null;
    out.defaultRootFolder = s.rootFolder || out.rootFolders[0]?.path || '';
  } else out.error = `${cap(kind)} is not configured — add it in Settings first.`;
  if (u) out.requestAs = { name: u.username, email: '' };
  else { try { const users = await tautulli.users(); const owner = (users || []).find((x) => x.is_admin) || (users || [])[0]; if (owner) out.requestAs = { name: owner.friendly_name || owner.username, email: owner.email || '' }; } catch { /* optional */ } }
  res.json(out);
});

// Per-season status for the request window (UI/UX audit). Combines Sonarr
// (monitored + downloaded), Plex (episodes in the library) and NickSeer's own
// approval queue. Each source is optional: one that is not set up or does not
// answer is simply left out, and the window falls back to "Not requested".
router.get('/seasons', async (req, res) => {
  const tmdbId = Number(req.query.tmdbId);
  if (!Number.isInteger(tmdbId) || tmdbId <= 0) return res.status(400).json({ ok: false, error: 'tmdbId required' });
  const c = load();
  const pending = (c.requests || [])
    .filter((r) => r.status === 'pending' && (r.media === 'tv' || r.media === 'show') && String(r.tmdbId) === String(tmdbId))
    .map((r) => normalizeSeasons(r.seasons));
  let d = null;
  try { d = await tmdb.details('tv', tmdbId); } catch { /* TMDB down: Sonarr / Plex / queue still answer */ }
  const tvdbId = d?.external_ids?.tvdb_id ? Number(d.external_ids.tvdb_id) : null;
  const tmdbCounts = {};
  for (const s of d?.seasons || []) if (s.season_number > 0) tmdbCounts[s.season_number] = s.episode_count || 0;
  const sonarrOn = !!(c.services?.sonarr?.url && c.services?.sonarr?.apikey);
  const plexOn = !!(c.services?.plex?.url && c.services?.plex?.token);
  const [sonarr, plexCounts] = await Promise.all([
    sonarrOn && tvdbId ? arr.existingSeries({ tvdbId }).catch(() => null) : null,
    plexOn ? (async () => {
      const owned = plex.isMediaInLibrary(await plex.libraryMap(), { id: tmdbId, media: 'tv', tvdbId, title: d?.name, year: d?.first_air_date });
      return owned?.ratingKey ? plex.seasonCounts(owned.ratingKey) : null;
    })().catch(() => null) : null
  ]);
  const numbers = [...new Set([
    ...Object.keys(tmdbCounts).map(Number),
    ...(sonarr?.seasons || []).map((s) => Number(s.seasonNumber)),
    ...Object.keys(plexCounts || {}).map(Number)
  ])].filter((n) => n > 0).sort((a, b) => a - b);
  res.json({ ok: true, inSonarr: !!sonarr, inPlex: !!plexCounts, seasons: seasonStates({ numbers, tmdbCounts, sonarr, plexCounts, pending }) });
});

// Submissions drive real writes into Radarr/Sonarr and were previously
// unlimited for any signed-in user. This is the web UI's endpoint only —
// Requestrr posts to /api/v1/request, which is deliberately untouched.
const REQ_MAX = 10;              // submissions...
const REQ_WINDOW_MS = 60000;     // ...per minute, per user

// What the admin approves must be what Radarr/Sonarr will add (audit S7).
// The browser used to supply the title and poster next to the TMDB id, and
// they were stored as sent: a request could carry movie A's id with movie B's
// title and poster — the admin approved "B", Radarr downloaded A. Now both
// come from TMDB by the id itself (TV also gets its TVDB id, which the Sonarr
// webhook matches on). The browser's values are used only if TMDB cannot be
// reached; an id TMDB does not know is refused.
async function describe(media, id) {
  try {
    const d = await tmdb.details(media, id);
    return {
      found: true,
      title: String(d.title || d.name || '').slice(0, 300),
      poster: d.poster_path ? tmdb.img(d.poster_path, 'w500') : '',
      tvdbId: media === 'tv' && d.external_ids?.tvdb_id ? Number(d.external_ids.tvdb_id) : null
    };
  } catch (e) {
    if (/^TMDB 404\b/.test(String(e.message))) return { found: false };
    console.warn(`[request] TMDB lookup for ${media} ${id} failed, using the title sent by the browser: ${e.message}`);
    return { found: null };
  }
}

router.post('/', async (req, res) => {
  const body = (req.body && typeof req.body === 'object') ? req.body : {};
  // Only the two kinds there are; "show" is the older name for tv.
  const media = body.media === 'show' ? 'tv' : body.media;
  const tmdbId = Number(body.tmdbId);
  if ((media !== 'movie' && media !== 'tv') || !Number.isInteger(tmdbId) || tmdbId <= 0) {
    return res.status(400).json({ ok: false, error: 'media (movie or tv) and a numeric tmdbId are required' });
  }
  // number[] for series (empty = every season), undefined for movies — the
  // same shape the UI already sends, but no longer trusted to be that shape.
  const seasons = media === 'tv' ? normalizeSeasons(body.seasons) : undefined;
  const who = req.user?.username || req.user?.plexId || req.ip || 'anon';
  if (!allow('request:' + who, REQ_MAX, REQ_WINDOW_MS)) {
    const wait = retryAfter('request:' + who, REQ_MAX, REQ_WINDOW_MS);
    console.warn('[ratelimit] request throttled for ' + who);
    return res.status(429).json({ ok: false, rateLimited: true, error: 'Too many requests in a row. Try again in ' + wait + 's.' });
  }
  const kind = kindFor(media);
  const c = load();
  const u = userFrom(req);
  const isAdmin = u && u.role === 'admin';
  // Profile / root folder / tags stay the requester's choice, but only values
  // Radarr/Sonarr really has are kept. See arr.sanitizeOptions().
  // A non-admin picks quality + type; the profile and folder are suggested
  // from those. See simpleOptions() and server/lib/quality.js.
  const simple = isSimple(isAdmin);
  const [{ qualityProfileId, rootFolder, tags, newTags, quality, type }, info] = await Promise.all([simple ? simpleOptions(kind, body) : arr.sanitizeOptions(kind, body), describe(media, tmdbId)]);
  const picked = simple ? { quality, type, suggested: true } : {};
  if (info.found === false) return res.status(400).json({ ok: false, error: 'TMDB does not know this title.' });

  // From TMDB; the browser's text only as a fallback when TMDB is unreachable.
  const title = info.found ? info.title : (typeof body.title === 'string' ? body.title.slice(0, 300) : '');
  let fullPoster = info.found ? info.poster : (typeof body.poster === 'string' ? body.poster.slice(0, 500) : '');
  if (fullPoster && !fullPoster.startsWith('http')) {
    fullPoster = `https://image.tmdb.org/t/p/w500${fullPoster.startsWith('/') ? '' : '/'}${fullPoster}`;
  }
  const tvdbId = info.found ? info.tvdbId : null;

  if (mustQueue(c, isAdmin)) {
    const all = load().requests || [];
    // Already waiting? For a series only if that request covers these seasons —
    // a pending "season 1" must not swallow a new "season 2" request.
    if (all.find((r) => r.status === 'pending' && String(r.tmdbId) === String(tmdbId) && r.media === media
        && (media !== 'tv' || seasonsCovered(normalizeSeasons(r.seasons), seasons)))) {
      return res.json({ ok: true, code: 'pending', already: true });
    }
    const rq = { id: crypto.randomUUID(), status: 'pending', media, tmdbId, ...(tvdbId ? { tvdbId } : {}), title: title || '', poster: fullPoster, by: u ? u.username : 'guest', byRole: roleOf(u), ...(u?.actingAdmin ? { viaAdmin: u.actingAdmin } : {}), source: 'app', at: Date.now(), qualityProfileId: qualityProfileId || null, rootFolder: rootFolder || '', tags, newTags, seasons, ...picked };
      all.unshift(rq);
      setRequests(all);
      telegram.notify('pending', rq); discord.notify('pending', rq);
      return res.json({ ok: true, code: 'pending' });
  }

  // Every direct add is recorded — see server/lib/requestlog.js.
  const logBase = { media, tmdbId, ...(tvdbId ? { tvdbId } : {}), title: title || '', poster: fullPoster, by: u ? u.username : 'guest', byRole: roleOf(u), source: 'app', seasons, ...picked };
  try {
    const tagIds = [...tags];
    for (const label of newTags) { if (!label) continue; const id = await arr.ensureTag(kind, label); if (!tagIds.includes(id)) tagIds.push(id); }
    const result = await arr.add(kind, tmdbId, { qualityProfileId: qualityProfileId ? Number(qualityProfileId) : undefined, rootFolder: rootFolder || undefined, tags: tagIds, seasons });
    logDirect(logBase, { kind: 'added', arrId: result?.id });
    try { plex.invalidateLibrary(); } catch { /* ignore */ }
      const done = { title, media, tmdbId, poster: fullPoster, by: u ? u.username : 'guest', qualityProfileId, rootFolder, seasons, ...picked };
      telegram.notify('autoApproved', done); discord.notify('autoApproved', done);
      res.json({ ok: true, kind, id: result.id, title: result.title || result.movie?.title });
  } catch (e) {
    if (isAlreadyExists(e.message)) { logDirect(logBase, { kind: 'exists' }); telegram.notify('exists', { title, media, tmdbId, poster: fullPoster, by: u ? u.username : 'guest' }); discord.notify('exists', { title, media, tmdbId, poster: fullPoster, by: u ? u.username : 'guest' }); return res.status(200).json({ ok: false, code: 'exists', kind, error: `Already added to ${cap(kind)}.` }); }
      logDirect(logBase, { kind: 'failed', error: e.message });
      telegram.notify('failed', { title, media, tmdbId, poster: fullPoster, by: u ? u.username : 'guest' }); discord.notify('failed', { title, media, tmdbId, poster: fullPoster, by: u ? u.username : 'guest' });
      res.status(200).json({ ok: false, error: e.message });
  }
});

function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
function fmt(bytes) { const gb = bytes / 1073741824; return gb > 1024 ? (gb / 1024).toFixed(2) + ' TB' : gb.toFixed(0) + ' GB'; }


router.post('/collection', async (req, res) => {
  const { collectionId } = req.body || {};
  if (!collectionId) return res.status(400).json({ ok: false, error: 'collectionId required' });
  const cu = userFrom(req);
  const simple = isSimple(cu && cu.role === 'admin');
  const { qualityProfileId, rootFolder, tags, quality, type } = simple ? await simpleOptions('radarr', req.body || {}) : await arr.sanitizeOptions('radarr', req.body);
  const picked = simple ? { quality, type, suggested: true } : {};

  try {
    const col = await collections.getCollection(collectionId);
    if (!col || !col.parts) return res.status(404).json({ ok: false, error: 'collection not found' });
    
    const missingParts = col.parts.filter(p => !p.inLibrary && !p.isPending);
    if (!missingParts.length) return res.json({ ok: true, requestedCount: 0, message: 'All movies already in library or requested' });

    const c = load();
    const u = userFrom(req);
    const isAdmin = u && u.role === 'admin';
    const kind = 'radarr';
    const isQueue = mustQueue(c, isAdmin);

    const results = [];
    const allReqs = isQueue ? (load().requests || []) : null;

    const partBase = (part) => ({ media: 'movie', tmdbId: part.id, title: part.title || '', poster: part.poster || '', by: u ? u.username : 'guest', byRole: roleOf(u), source: 'collection', collection: col.name });
    for (const part of missingParts) {
      if (isQueue) {
        if (!allReqs.find(r => r.status === 'pending' && String(r.tmdbId) === String(part.id) && r.media === 'movie')) {
          allReqs.unshift({
            id: crypto.randomUUID(),
            status: 'pending',
            media: 'movie',
            tmdbId: part.id,
            title: part.title || '',
            poster: part.poster || '',
            by: u ? u.username : 'guest',
            byRole: roleOf(u),
            source: 'collection',
            at: Date.now(),
            qualityProfileId: qualityProfileId || null,
            rootFolder: rootFolder || '',
            tags,
            ...picked
          });
        }
        results.push({ id: part.id, title: part.title, status: 'pending' });
      } else {
        try {
          const added = await arr.add(kind, part.id, {
            qualityProfileId: qualityProfileId ? Number(qualityProfileId) : undefined,
            rootFolder: rootFolder || undefined,
            tags
          });
          results.push({ id: part.id, title: part.title, status: 'added', radarrId: added?.id });
          logDirect(partBase(part), { kind: 'added', arrId: added?.id });
        } catch (e) {
          if (isAlreadyExists(e.message)) {
            results.push({ id: part.id, title: part.title, status: 'exists' });
            logDirect(partBase(part), { kind: 'exists' });
          } else {
            results.push({ id: part.id, title: part.title, status: 'error', error: e.message });
            logDirect(partBase(part), { kind: 'failed', error: e.message });
          }
        }
      }
    }

    if (isQueue) setRequests(allReqs);
    try { plex.invalidateLibrary(); } catch {}

    res.json({
      ok: true,
      collectionName: col.name,
      requestedCount: results.filter(r => r.status === 'added' || r.status === 'pending').length,
      results
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

export default router;

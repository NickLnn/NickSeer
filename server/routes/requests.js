// Approvals queue. When "admin approves" is on, non-admin requests are stored
// as pending; an admin approves (→ sends to Radarr/Sonarr) or declines.
import express from '../mini.js';
import auth from '../services/auth.js';
import arr from '../services/arr.js';
import plex from '../services/plex.js';
import { load, setRequests, mutateRequests } from '../config.js';
import { notify } from '../services/telegram.js';
import { normalizeSeasons } from '../lib/seasons.js';
import { notify as discordNotify } from '../services/discord.js';

const router = express.Router();

function userFrom(req) {
  const tok = (req.headers['authorization'] || '').replace(/^Bearer\s+/i, '');
  return auth.verifyToken(tok); // {username, role} or null
}
function isAlreadyExists(msg) { const m = String(msg || '').toLowerCase(); return m.includes('has already been added') || m.includes('movieexistsvalidator') || m.includes('seriesexistsvalidator'); }
function kindFor(media) { return media === 'tv' || media === 'show' ? 'sonarr' : 'radarr'; }

function formatPoster(p) {
  if (!p) return '';
  return p.startsWith('http') ? p : `https://image.tmdb.org/t/p/w500${p.startsWith('/') ? '' : '/'}${p}`;
}

// Fill in missing posters, in the background, when the Requests tab is opened.
//
// It used to take the whole request list, edit it in place across many slow
// lookups, then write that list back (setRequests). Anything done in those
// seconds — Clear, Approve, Decline, a new request — was overwritten by the
// stale copy (audit S11). Now it only READS the list, looks posters up, and
// writes just the posters it found into the CURRENT list (mutateRequests),
// for rows that still exist and still lack one.
let lastHealTime = 0;
const HEAL_MAX = 25;   // lookups per run; the rest wait for the next one
async function findPoster(rq) {
  const tmdb = (await import('../services/tmdb.js')).default;
  const url = (p) => (p ? `https://image.tmdb.org/t/p/w500${p}` : '');
  if (rq.media === 'tv' || rq.media === 'show') {
    if (rq.tvdbId) {
      const r = await tmdb.find(rq.tvdbId, 'tvdb_id').catch(() => null);
      if (r?.tv_results?.[0]?.poster_path) return url(r.tv_results[0].poster_path);
    }
    if (rq.tmdbId) {
      const r = await tmdb.details('tv', rq.tmdbId).catch(() => null);
      if (r?.poster_path) return url(r.poster_path);
    }
    const m = await arr.lookup('sonarr', rq.tmdbId, { tvdbId: rq.tvdbId }).catch(() => null);
    const item = Array.isArray(m) ? m[0] : m;
    const img = item?.images?.find((x) => x.coverType === 'poster') || item?.images?.[0];
    return img?.remoteUrl || '';
  }
  if (rq.tmdbId) {
    const r = await tmdb.details('movie', rq.tmdbId).catch(() => null);
    if (r?.poster_path) return url(r.poster_path);
  }
  return '';
}

async function healMissingPosters() {
  if (Date.now() - lastHealTime < 60000) return;   // at most once a minute
  lastHealTime = Date.now();
  const snapshot = (load().requests || []).filter((r) => r && r.id);
  const found = new Map();
  for (const rq of snapshot) {
    if (rq.poster && !String(rq.poster).startsWith('http')) { found.set(rq.id, formatPoster(rq.poster)); continue; }
    if (rq.poster || !(rq.tmdbId || rq.tvdbId)) continue;
    if (found.size >= HEAL_MAX) break;
    try { const p = await findPoster(rq); if (p) found.set(rq.id, p); } catch { /* next time */ }
  }
  if (!found.size) return;
  mutateRequests((cur) => {
    for (const r of cur) {
      if (!found.has(r.id)) continue;
      // Only if it still needs one (an edit in the meantime wins).
      if (!r.poster || !String(r.poster).startsWith('http')) r.poster = found.get(r.id);
    }
    return cur;
  });
}

// List requests (admin sees all; a user sees their own).
router.get('/', (req, res) => {
  const u = userFrom(req);
  const all = load().requests || [];

  // Background heal missing posters for existing requests
  healMissingPosters().catch(() => {});

  const mappedAll = all.map(r => ({ ...r, poster: formatPoster(r.poster) }));
  if (u && u.role === 'admin') return res.json({ ok: true, admin: true, requests: mappedAll });
  // A user's own requests, without the server's folder paths: non-admins do
  // not see root folders (see server/lib/quality.js).
  const mine = u ? mappedAll.filter((r) => r.by === u.username).map(({ rootFolder, ...r }) => r) : [];
  res.json({ ok: true, admin: false, requests: mine });
});

// Requests being sent to Radarr/Sonarr right now. While one is in here, a
// second Approve, a Decline or an Edit of it is refused: the add takes
// seconds, and a double tap or a second admin used to send it twice (two
// "approved" messages) or decline it halfway through.
const approving = new Set();
const BUSY = 'It is being approved right now.';

// Why a request can't be decided any more, or '' if it can (still pending).
function notPending(t) {
  if (!t) return 'This request no longer exists.';
  if (t.status !== 'pending') return `It was already ${t.status}.`;
  return '';
}

// Approve → actually add to Radarr/Sonarr. Only a request still pending.
router.post('/:id/approve', async (req, res) => {
  const u = userFrom(req);
  if (auth.isEnabled() && (!u || u.role !== 'admin')) return res.status(200).json({ ok: false, error: 'Admin only' });
  const id = req.params.id;
  if (approving.has(id)) return res.status(200).json({ ok: false, error: BUSY, busy: true });
  const rq = (load().requests || []).find((r) => r.id === id);
  const why = notPending(rq);
  if (why) return res.status(200).json({ ok: false, error: why, stale: true });
  // Claimed before the first await, so nothing can slip in between the check
  // and the add. The stored status stays "pending" until Radarr/Sonarr has
  // said yes — if it fails (or NickSeer restarts) the request is simply still
  // pending and can be approved again.
  approving.add(id);
  // Write "approved" onto the CURRENT list (the copy read above is seconds old
  // by now) and return what was saved.
  const markApproved = (extra) => {
    let saved = null;
    mutateRequests((cur) => {
      const t = cur.find((r) => r.id === id);
      if (!t) return;
      Object.assign(t, { status: 'approved', decidedAt: Date.now(), decidedBy: u ? u.username : 'admin' }, extra);
      saved = { ...t };
    });
    return saved || { ...rq, status: 'approved', ...extra };
  };
  try {
    const result = await addNow(rq);
    const done = markApproved({});
    try { plex.invalidateLibrary(); } catch { /* ignore */ }
    notify('approved', done); discordNotify('approved', done);
    res.json({ ok: true, id: result.id });
  } catch (e) {
    if (isAlreadyExists(e.message)) { markApproved({ note: 'already in library' }); return res.json({ ok: true, exists: true }); }
    notify('failed', rq); discordNotify('failed', rq);
    res.status(200).json({ ok: false, error: e.message });
  } finally {
    approving.delete(id);
  }
});

router.post('/:id/decline', (req, res) => {
  const u = userFrom(req);
  if (auth.isEnabled() && (!u || u.role !== 'admin')) return res.status(200).json({ ok: false, error: 'Admin only' });
  if (approving.has(req.params.id)) return res.status(200).json({ ok: false, error: BUSY, busy: true });
  // Only a request still waiting can be declined. A page open for a while (or
  // a second admin) could otherwise turn an approved request — already in
  // Radarr/Sonarr — into "declined" and notify the requester of it.
  let rq = null, was = null;
  mutateRequests((cur) => {
    const t = cur.find((r) => r.id === req.params.id);
    if (!t) return;
    was = t.status;
    if (t.status !== 'pending') return;
    t.status = 'declined'; t.decidedAt = Date.now(); t.decidedBy = u ? u.username : 'admin';
    rq = { ...t };
  });
  if (!rq) return res.status(200).json({ ok: false, error: notPending(was ? { status: was } : null), stale: true });
  notify('declined', rq); discordNotify('declined', rq);
  res.json({ ok: true });
});


// Edit a pending request's settings (admin only).
router.patch('/:id', async (req, res) => {
  const u = userFrom(req);
  if (auth.isEnabled() && (!u || u.role !== 'admin')) return res.status(200).json({ ok: false, error: 'Admin only' });
  const all = load().requests || [];
  const rq = all.find((r) => r.id === req.params.id);
  if (!rq) return res.status(200).json({ ok: false, error: 'not found' });
  if (rq.status !== 'pending') return res.status(200).json({ ok: false, error: 'Only pending requests can be edited' });
  if (approving.has(rq.id)) return res.status(200).json({ ok: false, error: BUSY, busy: true });
  // Same rule as a new request: only values Radarr/Sonarr really offers.
  const b = (req.body && typeof req.body === 'object') ? req.body : {};
  const clean = await arr.sanitizeOptions(kindFor(rq.media), b);
  // Re-read after the await: the array fetched above may be stale by now.
  mutateRequests((cur) => {
    const t = cur.find((r) => r.id === rq.id);
    if (!t || t.status !== 'pending') return;
    if (b.qualityProfileId !== undefined) t.qualityProfileId = clean.qualityProfileId;
    if (b.rootFolder !== undefined) t.rootFolder = clean.rootFolder;
    if (b.tags !== undefined) t.tags = clean.tags;
    if (b.newTags !== undefined) t.newTags = clean.newTags;
    // The admin has now chosen: no longer "suggested".
    if (b.qualityProfileId !== undefined || b.rootFolder !== undefined) delete t.suggested;
  });
  res.json({ ok: true, request: (load().requests || []).find((r) => r.id === rq.id) });
});
router.post('/clear', (req, res) => {
  const u = userFrom(req);
  if (auth.isEnabled() && (!u || u.role !== 'admin')) return res.status(200).json({ ok: false, error: 'Admin only' });
  setRequests((load().requests || []).filter((r) => r.status === 'pending'));
  res.json({ ok: true });
});

async function addNow(rq) {
  const kind = kindFor(rq.media);
  const tagIds = [...(rq.tags || [])];
  for (const label of (rq.newTags || [])) { if (!label) continue; const id = await arr.ensureTag(kind, label); if (!tagIds.includes(id)) tagIds.push(id); }
  const idToUse = (kind === 'sonarr' && rq.tvdbId) ? `tvdb:${rq.tvdbId}` : rq.tmdbId;
  return arr.add(kind, idToUse, { qualityProfileId: rq.qualityProfileId ? Number(rq.qualityProfileId) : undefined, rootFolder: rq.rootFolder || undefined, tags: tagIds, seasons: normalizeSeasons(rq.seasons) });
}

export { userFrom, isAlreadyExists, kindFor, addNow };
export default router;

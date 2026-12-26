import express from '../mini.js';
import crypto from 'crypto';
import { load, mutateRequests } from '../config.js';
import tmdb from '../services/tmdb.js';
import arr from '../services/arr.js';
import { normalizeSeasons } from '../lib/seasons.js';
import * as telegram from '../services/telegram.js';
import * as discord from '../services/discord.js';

const router = express.Router();

const isTv = (m) => m === 'tv' || m === 'show';
const open = (r) => r.status !== 'available' && r.status !== 'declined';

// How complete is a request in Sonarr? Uses Sonarr's own per-season numbers:
// `episodeCount` = monitored episodes that have aired, `episodeFileCount` =
// of those, the ones on disk. Unaired episodes of a running season do not
// count, so a season that is fully downloaded "so far" is complete.
//   requested seasons []  -> every season except specials (0)
// Returns { complete, have, need, missing: [season numbers] } or null when a
// requested season is not in Sonarr at all yet.
export function seasonProgress(series, requested) {
  const all = (series?.seasons || []).filter((s) => s.seasonNumber > 0);
  const want = requested.length ? requested : all.map((s) => s.seasonNumber);
  let have = 0, need = 0; const missing = [];
  for (const n of want) {
    const s = (series?.seasons || []).find((x) => x.seasonNumber === n);
    if (!s) { if (requested.length) return null; continue; }
    const st = s.statistics || {};
    const aired = Number(st.episodeCount) || 0;
    const files = Math.min(Number(st.episodeFileCount) || 0, aired || Infinity);
    need += aired; have += aired ? files : 0;
    if (aired === 0 || files < aired) missing.push(n);
  }
  return { complete: want.length > 0 && missing.length === 0 && need > 0, have, need, missing };
}

router.post('/', async (req, res) => {
  // Shared secret. This endpoint flips a queued request to "available" and
  // fires Telegram/Discord notifications, so it must not be open to anyone
  // who can reach the hostname. Radarr and Sonarr both support a query
  // string on the webhook URL: .../api/v1/webhook?token=<secret>
  const secret = load().webhook?.secret || '';
  if (!secret) return res.status(503).json({ error: 'webhook secret not configured' });
  const supplied = String(req.query?.token || req.headers['x-webhook-token'] || '');
  const a = Buffer.from(supplied);
  const b = Buffer.from(secret);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: 'unauthorized' });
  }

  try {
    const payload = req.body;
    if (!payload || !payload.eventType) {
      return res.status(400).json({ error: 'Missing eventType' });
    }

    // We only care about Download/Import events ("Test" from the arr's
    // Settings → Connect button lands here too and is simply acknowledged).
    if (payload.eventType !== 'Download') {
      return res.json({ ok: true, status: 'ignored', reason: 'Not a Download event' });
    }

    // ---- Radarr: one file is the whole movie ------------------------------
    if (payload.movie && payload.movie.tmdbId) {
      const tmdbId = String(payload.movie.tmdbId);
      const done = [];
      mutateRequests((all) => {
        for (const r of all) {
          if (r.media === 'movie' && String(r.tmdbId) === tmdbId && open(r)) {
            r.status = 'available'; r.availableAt = Date.now(); done.push({ ...r });
          }
        }
        return all;
      });
      for (const r of done) { telegram.notify('available', r); discord.notify('available', r); }
      return res.json({ ok: true, status: done.length ? 'available' : 'ignored', matched: done.length, title: payload.movie.title || '' });
    }

    // ---- Sonarr: one event PER EPISODE --------------------------------------
    // It used to mark the whole request available (and notify) on the first
    // episode of the first season, and matched by TMDB id only — so a request
    // stored with just a TVDB id never matched, and a TVDB id TMDB could not
    // map returned 404 (Sonarr then shows the connection as failing).
    if (payload.series && (payload.series.tvdbId || payload.series.tmdbId)) {
      const tvdbId = payload.series.tvdbId ? String(payload.series.tvdbId) : null;
      let tmdbId = payload.series.tmdbId ? String(payload.series.tmdbId) : null;   // Sonarr v4 sends it
      const matches = (r) => isTv(r.media) && open(r) && (
        (tvdbId && r.tvdbId != null && String(r.tvdbId) === tvdbId) ||
        (tmdbId && r.tmdbId != null && String(r.tmdbId) === tmdbId));

      let candidates = (load().requests || []).filter(matches);
      if (!candidates.length && !tmdbId && tvdbId) {
        // Older Sonarr: no tmdbId in the payload — map it, but only if needed.
        const m = await tmdb.find(tvdbId, 'tvdb_id').catch(() => null);
        if (m?.tv_results?.[0]) { tmdbId = String(m.tv_results[0].id); candidates = (load().requests || []).filter(matches); }
      }
      if (!candidates.length) return res.json({ ok: true, status: 'ignored', reason: 'No open request for this series' });

      // Completeness from Sonarr itself. If Sonarr cannot be asked, nothing is
      // marked: the next episode's event will try again.
      let series = null;
      try { series = payload.series.id ? await arr.sonarrSeries(payload.series.id) : null; }
      catch (e) { console.warn(`[webhook] Sonarr series ${payload.series.id} lookup failed: ${e.message}`); }
      if (!series) return res.json({ ok: true, status: 'pending-check', reason: 'Could not read the series from Sonarr' });

      const ids = new Set(candidates.map((r) => r.id));
      const done = [];
      const progress = [];
      mutateRequests((all) => {
        for (const r of all) {
          if (!ids.has(r.id) || !matches(r)) continue;   // re-checked: the list may have changed during the await
          const p = seasonProgress(series, normalizeSeasons(r.seasons));
          if (!p) continue;
          r.progress = { have: p.have, need: p.need, missing: p.missing, at: Date.now() };
          if (r.tvdbId == null && tvdbId) r.tvdbId = Number(tvdbId);
          if (p.complete) { r.status = 'available'; r.availableAt = Date.now(); done.push({ ...r }); }
          else progress.push({ title: r.title, have: p.have, need: p.need, missing: p.missing });
        }
        return all;
      });
      for (const r of done) { telegram.notify('available', r); discord.notify('available', r); }
      return res.json({ ok: true, status: done.length ? 'available' : 'in-progress', matched: candidates.length, available: done.length, progress });
    }

    // Unknown shape: acknowledge, so the arr does not mark the connection broken.
    return res.json({ ok: true, status: 'ignored', reason: 'Unrecognized payload (no movie or series)' });

  } catch (e) {
    console.error('[webhook] error processing payload:', e);
    res.status(500).json({ error: e.message });
  }
});

export default router;

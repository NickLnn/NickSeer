// public.js — Unauthenticated public endpoints for login screen wallpaper.
// Returns real weekly trending backdrops and poster mosaic URLs.
import express from '../mini.js';
import { load } from '../config.js';
import { cached, TTL_DAY } from '../lib/cache.js';

const router = express.Router();

async function tmdbTrendingMedia() {
  const t = load().tmdb || {};
  if (!t.apiKey && !t.readToken) return { backdrops: [], posters: [] };
  const headers = { accept: 'application/json' };
  const build = (media) => {
    const url = new URL(`https://api.themoviedb.org/3/trending/${media}/week`);
    if (t.readToken) headers.Authorization = `Bearer ${t.readToken}`;
    else url.searchParams.set('api_key', t.apiKey);
    url.searchParams.set('language', t.language || 'en-US');
    return url;
  };

  const grab = async (media) => {
    try {
      const res = await fetch(build(media), { headers, signal: AbortSignal.timeout(8000) });
      if (!res.ok) return [];
      const d = await res.json();
      return (d.results || []).filter((r) => r.poster_path && r.backdrop_path);
    } catch {
      return [];
    }
  };

  const [mv, tv] = await Promise.all([grab('movie'), grab('tv')]);
  const combined = [...mv, ...tv];
  
  // Shuffle/interleave movies and TV
  combined.sort(() => Math.random() - 0.5);

  const seenBackdrops = new Set();
  const seenPosters = new Set();
  const backdrops = [];
  const posters = [];

  for (const item of combined) {
    if (item.backdrop_path && !seenBackdrops.has(item.backdrop_path)) {
      seenBackdrops.add(item.backdrop_path);
      backdrops.push(`https://image.tmdb.org/t/p/w1280${item.backdrop_path}`);
    }
    if (item.poster_path && !seenPosters.has(item.poster_path)) {
      seenPosters.add(item.poster_path);
      posters.push(`https://image.tmdb.org/t/p/w342${item.poster_path}`);
    }
    if (posters.length >= 36 && backdrops.length >= 16) break;
  }

  return { backdrops, posters };
}

router.get('/backdrops', async (req, res) => {
  try {
    const data = await cached('public:trending-wallpaper:v2', 7 * TTL_DAY, tmdbTrendingMedia, req.query.refresh === '1');
    res.json(data);
  } catch (e) {
    res.status(200).json({ backdrops: [], posters: [], error: e.message });
  }
});

import auth from '../services/auth.js';

// `role` is deliberately omitted — see the note on /api/auth/profiles.
router.get('/profiles', (req, res) => {
  const tok = (req.headers['authorization'] || '').replace(/^Bearer\s+/i, '');
  res.json({ ok: true, profiles: auth.visibleProfiles(tok ? auth.verifyToken(tok) : null) });
});

// ---------------------------------------------------------------------------
// Consolidated boot payload
// ---------------------------------------------------------------------------
// Replaces the four serialized requests the client used to make before it
// could paint anything: /api/auth/status -> /api/auth/me -> /api/health ->
// /api/auth/me (again, from updateRoleVisibility). One round trip now.
router.get('/bootstrap', (req, res) => {
  const c = load();
  const tok = (req.headers['authorization'] || '').replace(/^Bearer\s+/i, '');
  const u = tok ? auth.verifyToken(tok) : null;

  res.json({
    auth: {
      enabled: auth.isEnabled(),
      hasAdmin: auth.hasAnyAdmin(),
      plexLogin: c.plexAuth?.enabled !== false,
      approvals: !!c.auth?.approvals
    },
    me: u ? { ok: true, user: u } : { ok: false },
    firstVisit: !!u && !u.actingAdmin && auth.isNew(u.username),
    health: { ok: true, app: c.app.name, configured: !!c.configured },
    isAdmin: u?.role === 'admin',
    ui: { titlePage: c.app?.titlePage === 'classic' ? 'classic' : 'new', homePage: c.app?.homePage === 'rows' ? 'rows' : 'blocks' }
  });
});

// (Removed 2026-11-14: /api/public/plex/pin and /plex/check/:id. They were an
// unauthenticated second copy of the Plex sign-in that called functions which
// do not exist; the real flow is /api/auth/plex/* in routes/auth.js.)

export default router;
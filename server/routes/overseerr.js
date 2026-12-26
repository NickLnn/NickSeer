import express from '../mini.js';
import { logDirect, roleOf } from '../lib/requestlog.js';
import { normalizeSeasons } from '../lib/seasons.js';
import { load, setRequests } from '../config.js';
import crypto from 'crypto';
import auth from '../services/auth.js';
import tmdb from '../services/tmdb.js';
import arr from '../services/arr.js';
import * as telegram from '../services/telegram.js';
import * as discord from '../services/discord.js';
import fs from 'fs';

const router = express.Router();

// Request tracing. Was unconditional appendFileSync on EVERY /api/v1 call —
// a blocking write on the hot path, an unbounded file, and it recorded full
// request bodies in plaintext next to the source. Opt in with
// REQUESTRR_DEBUG=1 when you actually need to diagnose a payload.
if (process.env.REQUESTRR_DEBUG === '1') {
  router.use((req, res, next) => {
    try {
      fs.appendFile('requestrr_debug.log',
        `${new Date().toISOString()} | ${req.method} ${req.url} | Body: ${JSON.stringify(req.body)}\n`,
        () => {});
    } catch (e) { /* never let tracing break a request */ }
    next();
  });
}

// Middleware to validate X-Api-Key.
// Hardened: no hardcoded fallback (a publicly-known default key on any
// unconfigured install), and a constant-time comparison.
router.use((req, res, next) => {
  const cfg = load();
  const validKey = cfg.services?.overseerr?.apikey || cfg.api?.key || process.env.NICKSEER_API_KEY || '';
  if (!validKey) {
    return res.status(503).json({ error: 'Overseerr API key not configured' });
  }
  const providedKey = String(req.headers['x-api-key'] || '');
  const a = Buffer.from(providedKey);
  const b = Buffer.from(validKey);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  next();
});

// 1. Settings Mock (Requestrr connection test)
router.get('/settings/main', (req, res) => {
  res.json({
    apiKey: req.headers['x-api-key'] || 'nickseer-requestrr-key',
    appLanguage: 'en',
    applicationTitle: 'NickSeer (Overseerr Mock)',
    applicationUrl: 'http://localhost:5056',
    trustProxy: false,
    csrfProtection: false,
    hideAvailable: false,
    localLogin: true,
    discoverRegion: 'US'
  });
});

// 2. Services Mock (Radarr / Sonarr)
router.get('/service/radarr', (req, res) => {
  const { services } = load();
  if (services.radarr?.url && services.radarr?.apikey) {
    res.json([{ id: 1, name: 'Radarr', isDefault: true, activeProfileId: 1, activeDirectory: '/' }]);
  } else {
    res.json([]);
  }
});
router.get('/service/radarr/:id', (req, res) => {
  res.json({
    server: { baseUrl: '' },
    profiles: [{ id: 1, name: 'Default Profile' }],
    rootFolders: [{ id: 1, path: '/movies' }],
    tags: []
  });
});


router.get('/service/sonarr', (req, res) => {
  const { services } = load();
  if (services.sonarr?.url && services.sonarr?.apikey) {
    res.json([{ id: 1, name: 'Sonarr', isDefault: true, activeProfileId: 1, activeDirectory: '/' }]);
  } else {
    res.json([]);
  }
});
router.get('/service/sonarr/:id', (req, res) => {
  res.json({
    server: { baseUrl: '' },
    profiles: [{ id: 1, name: 'Default Profile' }],
    rootFolders: [{ id: 1, path: '/tv' }],
    languageProfiles: [{ id: 1, name: 'English' }],
    tags: []
  });
});


// 3. User Mock
router.get('/user', (req, res) => {
  // Permanent ids (auth.ensureRequestrrIds) — never the list position, which
  // shifted every later account whenever one was deleted (audit S3).
  const users = auth.ensureRequestrrIds();

  // Format as Overseerr users. Permissions: 2 = Admin, 32 = Auto-Approve, 4 = Request
  const results = users.map((u) => ({
    id: u.rid,
    email: u.username + '@nickseer.local',
    username: u.username,
    plexUsername: u.username,
    permissions: 2 | 32 | 4,
    userType: 1,
    settings: { discordId: null, telegramChatId: null }
  }));
  
  // If no users, return a default admin
  if (results.length === 0) {
    results.push({
      id: 1,
      email: 'admin@nickseer.local',
      username: 'admin',
      plexUsername: 'admin',
      permissions: 2 | 32 | 4,
      userType: 1,
      settings: {}
    });
  }

  res.json({ pageInfo: { pages: 1, pageSize: 50, results: results.length, page: 1 }, results });
});

router.get('/user/:id', (req, res) => {
  // The account behind that permanent id; the old generic answer is kept for
  // an id that matches nobody, so Requestrr's checks behave as before.
  const u = auth.findByRequestrrId(req.params.id);
  res.json({
    id: Number(req.params.id) || 1,
    email: (u ? u.username : 'admin') + '@nickseer.local',
    username: u ? u.username : 'admin',
    plexUsername: u ? u.username : 'admin',
    permissions: 2 | 32 | 4,
    settings: {}
  });
});

router.get('/user/:id/settings/notifications', (req, res) => {
  res.json({ discordId: null, telegramChatId: null });
});

router.get('/user/:id/settings/permissions', (req, res) => {
  res.json({ permissions: 2 | 32 | 4 });
});

// 4. Search
router.get('/search', async (req, res) => {
  const query = req.query.query;
  if (!query) return res.json({ page: 1, totalPages: 1, totalResults: 0, results: [] });
  
  // Handle tvdb: ID search Requestrr uses
  if (query.startsWith('tvdb:')) {
    try {
      const tvdbId = query.split(':')[1];
      const tmdbRes = await tmdb.find(tvdbId, 'tvdb_id').catch(() => null);
      const tvResults = tmdbRes?.tv_results || [];
      if (tvResults.length) {
        const results = tvResults.map(r => ({
          ...r,
          id: r.id,
          title: r.name || r.title || '',
          name: r.name || r.title || '',
          posterPath: r.poster_path || '',
          backdropPath: r.backdrop_path || '',
          releaseDate: r.first_air_date || r.release_date || '',
          firstAirDate: r.first_air_date || r.release_date || '',
          mediaType: 'tv',
          seasons: [],
          mediaInfo: { status: 1, requests: [], seasons: [], tvdbId: Number(tvdbId), tmdbId: r.id },
          externalIds: { tvdbId: Number(tvdbId) }
        }));
        return res.json({ page: 1, totalPages: 1, totalResults: results.length, results });
      }

      // Fallback: lookup directly in Sonarr
      try {
        const sonarrLookup = await arr.lookup('sonarr', null, { tvdbId });
        const seriesList = Array.isArray(sonarrLookup) ? sonarrLookup : (sonarrLookup ? [sonarrLookup] : []);
        if (seriesList.length) {
          const results = seriesList.map(s => {
            const pImg = s.images?.find(x => x.coverType === 'poster') || s.images?.[0];
            return {
              // TMDB has no id for this show. A bare TVDB number here would be
              // read back as a TMDB id; -<tvdbId> cannot be (see resolveTvIds).
              id: -Number(tvdbId),
              title: s.title || '',
              name: s.title || '',
              posterPath: pImg?.remoteUrl || pImg?.url || '',
              backdropPath: '',
              releaseDate: s.year ? `${s.year}-01-01` : '',
              firstAirDate: s.year ? `${s.year}-01-01` : '',
              mediaType: 'tv',
              seasons: (s.seasons || []).map(sn => ({ id: sn.seasonNumber, seasonNumber: sn.seasonNumber })),
              mediaInfo: { status: 1, requests: [], seasons: [], tvdbId: Number(tvdbId) },
              externalIds: { tvdbId: Number(tvdbId) }
            };
          });
          return res.json({ page: 1, totalPages: 1, totalResults: results.length, results });
        }
      } catch {}

      return res.json({ page: 1, totalPages: 1, totalResults: 0, results: [] });
    } catch(e) {
      return res.json({ page: 1, totalPages: 1, totalResults: 0, results: [] });
    }
  }
  
  try {
    const data = await tmdb.search(query, 'multi');
    // Overseerr wraps the results and adds mediaInfo
    const results = (data.results || []).map(r => {
      const isMovie = r.media_type === 'movie' || (r.title && !r.name);
      const title = r.title || r.name || '';
      const name = r.name || r.title || '';
      const releaseDate = r.release_date || r.first_air_date || '';
      const firstAirDate = r.first_air_date || r.release_date || '';
      return {
        ...r,
        id: r.id,
        title,
        name,
        posterPath: r.poster_path || '',
        backdropPath: r.backdrop_path || '',
        releaseDate,
        firstAirDate,
        mediaType: r.media_type || (isMovie ? 'movie' : 'tv'),
        seasons: [],
        mediaInfo: { status: 1, requests: [], seasons: [] }
      };
    });
    res.json({ page: 1, totalPages: 1, totalResults: results.length, results });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ---------------------------------------------------------------------------
// Which series does a number from Requestrr mean?
// ---------------------------------------------------------------------------
// Requestrr only speaks Seerr. It never invents an id: it echoes back the `id`
// this mock gave it — search result -> GET /tv/<id> -> POST /request
// { mediaId: <id>, mediaType: "tv" } (its field is called TheTvDbId, but it is
// just `jsonMedia.Id`). The ids this mock hands out are TMDB ids, as in Seerr.
//
// Both /tv/:id and /request used to try the number as a TVDB id FIRST. TMDB
// and TVDB numbers overlap, so a show whose TMDB id is also another show's
// TVDB id came back as that other show ("Dexter: Resurrection", TMDB 259909,
// was answered with "Debra!", TVDB 259909). Measured 2026-11-14: 9 of 59
// well-known series.
//
// Now:
//   positive number   TMDB id first; TVDB only if TMDB has no such series
//   negative number   -<tvdbId>: the one case where this mock has no TMDB id
//                     to hand out (a `tvdb:` search TMDB does not know, found
//                     through Sonarr). Unambiguous when it comes back.
//   explicit tvdbId   (body field) is a TVDB id
//   tvdbFirst         legacy non-Seerr callers that say mediaType "series" /
//                     "show" and put a TVDB id in mediaId (2026-09-02 notes)
// Returns { tmdbId, tvdbId, data?, brief? }; ids are null when unknown.
async function resolveTvIds(rawId, { tvdbId = null, tvdbFirst = false } = {}) {
  const byTvdb = async (id) => {
    try {
      const m = (await tmdb.find(id, 'tvdb_id'))?.tv_results?.[0];
      return m ? { tmdbId: m.id, tvdbId: Number(id), brief: m } : null;
    } catch (e) { console.warn('[overseerr] tmdb.find by tvdb_id failed:', e.message); return null; }
  };
  const byTmdb = async (id) => {
    try {
      const d = await tmdb.details('tv', id);
      return d && d.id ? { tmdbId: d.id, tvdbId: d.external_ids?.tvdb_id ? Number(d.external_ids.tvdb_id) : null, data: d, brief: d } : null;
    } catch { return null; }   // 404: no series with that TMDB id
  };
  const n = Number(rawId);
  const explicit = Number(tvdbId);
  if (explicit > 0) {
    const hit = await byTvdb(explicit);
    if (hit) return hit;
    // TMDB does not know that TVDB id; a different, positive mediaId can still be a TMDB id.
    if (n > 0 && n !== explicit) { const t = await byTmdb(n); if (t) return { ...t, tvdbId: t.tvdbId || explicit }; }
    return { tmdbId: null, tvdbId: explicit };
  }
  if (n < 0) return (await byTvdb(-n)) || { tmdbId: null, tvdbId: -n };
  if (!(n > 0)) return { tmdbId: null, tvdbId: null };
  for (const f of (tvdbFirst ? [byTvdb, byTmdb] : [byTmdb, byTvdb])) {
    const hit = await f(n);
    if (hit) return hit;
  }
  return { tmdbId: null, tvdbId: null };
}

// A series TMDB does not know, described from Sonarr, in TMDB's field names so
// the rest of getMediaInfo can treat it the same. Its id is -<tvdbId>.
async function sonarrOnlySeries(tvdbId) {
  try {
    const found = await arr.lookup('sonarr', null, { tvdbId });
    const s = Array.isArray(found) ? found[0] : found;
    if (!s) return null;
    return {
      id: -Number(tvdbId),
      name: s.title || '',
      overview: s.overview || '',
      first_air_date: s.year ? `${s.year}-01-01` : '',
      status: s.status || '',
      poster_path: '',
      backdrop_path: '',
      networks: s.network ? [{ id: 0, name: s.network }] : [],
      seasons: (s.seasons || []).map((sn) => ({ id: sn.seasonNumber, season_number: sn.seasonNumber, episode_count: sn.statistics?.totalEpisodeCount || 0, name: sn.seasonNumber === 0 ? 'Specials' : `Season ${sn.seasonNumber}` })),
      external_ids: { tvdb_id: Number(tvdbId) }
    };
  } catch { return null; }
}

// 5. Media Info (Movie / TV)
const getMediaInfo = async (media, id) => {
  try {
    const numericId = Number(id);
    if (!numericId && numericId !== 0) return null;

    let data = null;
    let tvdbId = null;

    if (media === 'tv') {
      const r = await resolveTvIds(numericId);
      tvdbId = r.tvdbId || null;
      if (r.data) data = r.data;
      else if (r.tmdbId) data = await tmdb.details('tv', r.tmdbId).catch(() => r.brief || null);
      else if (r.tvdbId) data = await sonarrOnlySeries(r.tvdbId);
    } else {
      try { data = await tmdb.details(media, numericId); } catch { /* not found */ }
    }
    if (!data) return null;

    // Library availability check
    let status = 1; // 1 = Unknown, 2 = Pending, 3 = Processing, 4 = Partially Available, 5 = Available
    const { load: loadApp } = await import('../config.js');
    const cfg = loadApp();
    let map = {};
    try {
      const plexSvc = (await import('../services/plex.js')).default;
      // Was `libraryMap(true)` (libraryMapSync never existed, so the fallback
      // always ran): a FORCED full Plex rescan on every Requestrr lookup.
      map = await plexSvc.libraryMap();
    } catch (e) {}

    // Same rule as the app (plex.isMediaInLibrary), audit S10.
    const plexMod = (await import('../services/plex.js')).default;
    if (plexMod.isMediaInLibrary(map, { id: data.id, media, title: data.title || data.name, originalTitle: data.original_title || data.original_name, year: (data.release_date || data.first_air_date || '').slice(0, 4), imdbId: data.external_ids?.imdb_id, tvdbId: data.external_ids?.tvdb_id || tvdbId })) {
      status = 5; // Available
    }

    if (data.external_ids && data.external_ids.tvdb_id) {
      tvdbId = tvdbId || data.external_ids.tvdb_id;
    }

    // Match any existing requests in NickSeer queue
    const allRequests = cfg.requests || [];
    // By namespace only: a TMDB id is compared with stored TMDB ids, a TVDB id
    // with stored TVDB ids. (It also compared the raw number with stored TVDB
    // ids, which matched other shows' requests.)
    const matchingRequests = allRequests.filter(r =>
      r.media === media && (
        (data.id > 0 && String(r.tmdbId) === String(data.id)) ||
        (tvdbId && String(r.tvdbId) === String(tvdbId))
      )
    );

    // If pending or approved requests exist and not in Plex, update status
    const hasPending = matchingRequests.some(r => r.status === 'pending');
    const hasApproved = matchingRequests.some(r => r.status === 'approved');
    if (status !== 5) {
      if (hasApproved) status = 3; // Processing
      else if (hasPending) status = 2; // Pending
    }

    // Map requests to Overseerr JSONRequest schema
    const mappedRequests = matchingRequests.map((r, idx) => ({
      id: idx + 1,
      status: r.status === 'approved' ? 2 : r.status === 'declined' ? 3 : 1, // MediaRequestStatus
      seasons: normalizeSeasons(r.seasons).map(n => ({
        id: n,
        seasonNumber: n,
        status: r.status === 'approved' ? 5 : 2
      }))
    }));

    // Requested season numbers
    const reqSeasonNumbers = new Set(
      matchingRequests
        .filter(r => r.status === 'pending' || r.status === 'approved')
        .flatMap(r => normalizeSeasons(r.seasons))
    );

    const title = data.title || data.name || '';
    const name = data.name || data.title || '';
    const releaseDate = data.release_date || data.first_air_date || '';
    const firstAirDate = data.first_air_date || data.release_date || '';

    // Poster fallback for TV if TMDB has no poster
    let posterPath = data.poster_path || '';
    if (!posterPath && media === 'tv') {
      try {
        const sonarrMatch = await arr.lookup('sonarr', data.id, { tvdbId }).catch(() => null);
        const seriesItem = Array.isArray(sonarrMatch) ? sonarrMatch[0] : sonarrMatch;
        if (seriesItem?.images?.length) {
          const posterImg = seriesItem.images.find(img => img.coverType === 'poster') || seriesItem.images[0];
          if (posterImg?.remoteUrl) {
            posterPath = posterImg.remoteUrl;
          }
        }
      } catch {}
    }

    // Root seasons array
    const seasons = (data.seasons || []).map(s => ({
      id: s.id,
      seasonNumber: s.season_number,
      episodeCount: s.episode_count || 0,
      name: s.name || `Season ${s.season_number}`,
      overview: s.overview || '',
      posterPath: s.poster_path || '',
      airDate: s.air_date || '',
      status: (s.season_number > 0 && status === 5) ? 5 : (reqSeasonNumbers.has(s.season_number) ? 2 : 1)
    }));

    // mediaInfo seasons array
    const mediaInfoSeasons = (data.seasons || []).map(s => ({
      id: s.id,
      seasonNumber: s.season_number,
      status: (s.season_number > 0 && status === 5) ? 5 : (reqSeasonNumbers.has(s.season_number) ? 2 : 1)
    }));

    return {
      ...data,
      id: data.id,
      title,
      name,
      posterPath: posterPath || data.poster_path || '',
      backdropPath: data.backdrop_path || '',
      releaseDate,
      firstAirDate,
      overview: data.overview || '',
      status: data.status || '',
      inProduction: !!data.in_production,
      networks: (data.networks || []).map(n => ({ name: n.name, id: n.id })),
      seasons,
      mediaInfo: {
        id: data.id,
        status,
        status4k: 1,
        tmdbId: data.id,
        tvdbId: tvdbId ? Number(tvdbId) : null,
        requests: mappedRequests,
        seasons: mediaInfoSeasons
      },
      externalIds: {
        tvdbId: tvdbId ? Number(tvdbId) : null,
        imdbId: data.external_ids?.imdb_id || null
      }
    };
  } catch (e) {
    return null;
  }
};

router.get('/movie/:id', async (req, res) => {
  const data = await getMediaInfo('movie', req.params.id);
  if (!data) return res.status(404).json({ error: 'Not found' });
  res.json(data);
});

router.get('/tv/:id', async (req, res) => {
  const data = await getMediaInfo('tv', req.params.id);
  if (!data) return res.status(404).json({ error: 'Not found' });
  res.json(data);
});

// Helper to determine queueing
function mustQueue(c, isAdmin) {
  if (!auth.isEnabled()) return false;
  if (isAdmin) return false;
  return !!c.auth?.approvals;
}

// 6. Request
router.post('/request', async (req, res) => {
  let { mediaType, mediaId, seasons, tvdbId, title: bodyTitle, poster: bodyPoster } = req.body || {};
  // "all", numbers, numeric strings or {seasonNumber} objects -> number[].
  // Empty means every season. See lib/seasons.js.
  seasons = normalizeSeasons(seasons);
  // These are stored and later rendered/notified; only strings are meaningful.
  if (typeof bodyTitle !== 'string') bodyTitle = '';
  if (typeof bodyPoster !== 'string') bodyPoster = '';
  
  // Support payload aliases
  mediaType = mediaType || req.body?.media_type || req.body?.type;
  mediaId = mediaId ?? req.body?.media_id ?? req.body?.tmdbId ?? req.body?.tmdb_id ?? req.body?.id;
  tvdbId = tvdbId ?? req.body?.tvdb_id ?? req.body?.theTvDbId ?? req.body?.thetvdbId;

  // Requestrr / external requesters might send variants of media types.
  // "series" / "show" is not Seerr's dialect (Requestrr says "tv"); callers
  // that use it put a TVDB id in mediaId, so that order is kept for them.
  const legacyTvdbFirst = mediaType === 'series' || mediaType === 'show';
  if (mediaType === 'series' || mediaType === 'show') mediaType = 'tv';
  if (mediaType === 'movies') mediaType = 'movie';

  // If tvdbId was provided but not mediaId, use tvdbId as mediaId
  if (!mediaId && tvdbId) mediaId = tvdbId;
  
  if (!mediaType || !mediaId) return res.status(400).json({ error: 'Missing mediaType or mediaId' });
  
  // Resolve User ID from Requestrr
  const xApiUser = req.headers['x-api-user'] || req.body?.userId;
  let username = 'Requestrr Bot';
  let userObj = null;
  
  const cfg = load();
  if (xApiUser) {
    // Permanent id (was the list position, index + 1 — see auth.ensureRequestrrIds).
    userObj = auth.findByRequestrrId(xApiUser);
    if (userObj) {
      username = userObj.username;
    } else {
      username = `Requestrr User #${xApiUser}`;
    }
  }

  let title = bodyTitle || (mediaType === 'tv' ? `TV Show (ID: ${mediaId})` : `Movie (ID: ${mediaId})`);
  let poster = bodyPoster || req.body?.posterPath || req.body?.banner || '';
  if (typeof poster !== 'string') poster = '';
  let resolvedTmdbId = null;
  let resolvedTvdbId = tvdbId ? Number(tvdbId) : null;

  if (mediaType === 'tv') {
    // 1. Which series is this? Requestrr sends back the id this mock gave it
    //    (a TMDB id, or -<tvdbId>) — see resolveTvIds. It used to be tried as a
    //    TVDB id first, which requested a different show whenever the numbers
    //    overlapped.
    const found = await resolveTvIds(mediaId, { tvdbId: resolvedTvdbId, tvdbFirst: legacyTvdbFirst });
    resolvedTmdbId = found.tmdbId || null;
    resolvedTvdbId = found.tvdbId || resolvedTvdbId;
    if (found.brief) {
      title = found.brief.name || found.brief.title || title;
      if (!poster && found.brief.poster_path) poster = tmdb.img(found.brief.poster_path) || '';
    }

    // 2. If poster is still empty, query Sonarr for TVDB artwork
    if (!poster) {
      try {
        const sonarrMatch = await arr.lookup('sonarr', resolvedTmdbId || (Number(mediaId) > 0 ? mediaId : null), { tvdbId: resolvedTvdbId }).catch(() => null);
        const seriesItem = Array.isArray(sonarrMatch) ? sonarrMatch[0] : sonarrMatch;
        if (seriesItem) {
          if (title.startsWith('TV Show (ID:') || title.startsWith('TMDB ID:')) {
            title = seriesItem.title || title;
          }
          if (!resolvedTvdbId && seriesItem.tvdbId) resolvedTvdbId = seriesItem.tvdbId;
          if (seriesItem.images?.length) {
            const p = seriesItem.images.find(x => x.coverType === 'poster') || seriesItem.images.find(x => x.coverType === 'banner') || seriesItem.images[0];
            if (p?.remoteUrl || p?.url) {
              poster = p.remoteUrl || p.url;
            }
          }
        }
      } catch (e) {
        console.warn('[overseerr:request] sonarr poster fallback lookup failed:', e.message);
      }
    }

    // Nothing resolved at all (TMDB unreachable): keep the old behaviour and
    // pass the number on as a TMDB id. Never when a TVDB id is known — a
    // TVDB-only series has no TMDB id, and -<tvdbId> is not one.
    if (!resolvedTmdbId && !resolvedTvdbId) resolvedTmdbId = Number(mediaId) || mediaId;
  } else {
    // Movie flow
    resolvedTmdbId = Number(mediaId) || mediaId;
    try {
      const tmdbData = await tmdb.details('movie', mediaId);
      if (tmdbData) {
        title = tmdbData.title || tmdbData.name || title;
        if (!poster && tmdbData.poster_path) {
          poster = tmdb.img(tmdbData.poster_path) || '';
        }
      }
    } catch (e) {
      console.warn('[overseerr:request] tmdb movie details failed:', e.message);
    }
    if (!poster) {
      try {
        const radarrMatch = await arr.lookup('radarr', mediaId).catch(() => null);
        const movieItem = Array.isArray(radarrMatch) ? radarrMatch[0] : radarrMatch;
        if (movieItem?.images?.length) {
          const p = movieItem.images.find(x => x.coverType === 'poster') || movieItem.images[0];
          if (p?.remoteUrl || p?.url) poster = p.remoteUrl || p.url;
        }
      } catch {}
    }
  }

  // Ensure poster is a fully qualified URL
  if (poster && !poster.startsWith('http')) {
    poster = `https://image.tmdb.org/t/p/w500${poster.startsWith('/') ? '' : '/'}${poster}`;
  }

  const kind = mediaType === 'tv' ? 'sonarr' : 'radarr';
  const isAdmin = userObj && userObj.role === 'admin';
  
  if (mustQueue(cfg, isAdmin)) {
    const all = load().requests || [];
    if (all.find((r) => r.status === 'pending' && r.media === mediaType && (
      (resolvedTvdbId && r.tvdbId && String(r.tvdbId) === String(resolvedTvdbId)) ||
      (resolvedTmdbId && r.tmdbId && String(r.tmdbId) === String(resolvedTmdbId)) ||
      (String(r.tmdbId) === String(mediaId))
    ))) {
      return res.json({ id: Math.floor(Math.random() * 100000), status: 1, media: { tmdbId: resolvedTmdbId ?? Number(mediaId), status: 2 } });
    }
    
    const rq = {
      id: crypto.randomUUID(),
      status: 'pending',
      media: mediaType,
      tmdbId: resolvedTmdbId,
      tvdbId: resolvedTvdbId || null,
      title: title,
      poster: poster,
      by: username,
      byRole: userObj ? roleOf(userObj) : 'external',
      source: 'discord',
      external: xApiUser ? String(xApiUser) : null,
      at: Date.now(),
      qualityProfileId: null,
      rootFolder: '',
      tags: [],
      newTags: [],
      seasons
    };
    
    all.unshift(rq);
    setRequests(all);
    telegram.notify('pending', rq); discord.notify('pending', rq);
    return res.json({ id: Math.floor(Math.random() * 100000), status: 1, media: { tmdbId: resolvedTmdbId ?? Number(mediaId), status: 2 } });
  }
  
  // Requestrr requests that bypass the queue used to leave no trace at all —
  // and because every mock user reports discordId: null, Requestrr falls back
  // to its "default user", which maps onto a real (often admin) account. Record
  // the raw X-API-User it sent so the log shows what actually happened.
  const logBase = {
    media: mediaType, tmdbId: resolvedTmdbId, tvdbId: resolvedTvdbId || null,
    title, poster, by: username,
    byRole: userObj ? roleOf(userObj) : 'external',
    source: 'discord',
    external: xApiUser ? String(xApiUser) : null,
    seasons
  };
  try {
    const idToUse = (mediaType === 'tv' && resolvedTvdbId) ? `tvdb:${resolvedTvdbId}` : resolvedTmdbId;
    const added = await arr.add(kind, idToUse, { seasons });
    logDirect(logBase, { kind: 'added', arrId: added?.id });
    telegram.notify('autoApproved', { title, poster, media: mediaType, tmdbId: resolvedTmdbId, tvdbId: resolvedTvdbId, by: username, seasons });
    discord.notify('autoApproved', { title, poster, media: mediaType, tmdbId: resolvedTmdbId, tvdbId: resolvedTvdbId, by: username, seasons });
    res.json({ id: Math.floor(Math.random() * 100000), status: 2, media: { tmdbId: resolvedTmdbId ?? Number(mediaId), status: 5 } }); // 5 = Available
  } catch (e) {
    if (e.message && e.message.toLowerCase().includes('already')) {
      logDirect(logBase, { kind: 'exists' });
      telegram.notify('exists', { title, poster, media: mediaType, tmdbId: resolvedTmdbId, tvdbId: resolvedTvdbId, by: username });
      discord.notify('exists', { title, poster, media: mediaType, tmdbId: resolvedTmdbId, tvdbId: resolvedTvdbId, by: username });
      return res.json({ id: Math.floor(Math.random() * 100000), status: 2, media: { tmdbId: resolvedTmdbId ?? Number(mediaId), status: 3 } }); // 3 = Processing / Available
    }
    logDirect(logBase, { kind: 'failed', error: e.message });
    telegram.notify('failed', { title, poster, media: mediaType, tmdbId: resolvedTmdbId, tvdbId: resolvedTvdbId, by: username });
    discord.notify('failed', { title, poster, media: mediaType, tmdbId: resolvedTmdbId, tvdbId: resolvedTvdbId, by: username });
    res.status(500).json({ error: e.message });
  }
});

// 7. Issue Reporting
router.post('/issue', (req, res) => {
  const { mediaId, mediaType, title, issueType, message } = req.body || {};
  // Dispatch a telegram notification to the admin!
  telegram.notify('issue', { title: title || `TMDB ID: ${mediaId}`, media: mediaType, message, issueType });
  res.json({ id: Math.floor(Math.random() * 100000), status: 1 });
});


// Catch-all to prevent HTML fallback
router.use((req, res) => {
  res.status(404).json({ error: 'Not found in NickSeer Mock API' });
});

export default router;


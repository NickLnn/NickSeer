import collections from '../services/collections.js';
import browse from '../services/browse.js';
import { buildPersonView, pickPeople, pickMakers, seriesDirectors } from '../services/personview.js';
// Discovery routes. Every list leaves with the IMDb scores already known
// (ratings.attach), so a poster shows its badge from the first frame.
import express from '../mini.js';
import tmdb from '../services/tmdb.js';
import omdb from '../services/omdb.js';
import ratings from '../services/ratings.js';
import plex from '../services/plex.js';
import arr from '../services/arr.js';
import boxoffice from '../services/boxoffice.js';
import streamcharts from '../services/streamcharts.js';
import tautulli from '../services/tautulli.js';
import engine from '../recommend/engine.js';
import store from '../services/tastestore.js';
import finder from '../recommend/finder.js';
import home from '../recommend/home.js';
import { understand, tidy } from '../recommend/ask.js';
import { aiRerank, outside } from '../recommend/ai.js';
import { load, update } from '../config.js';
import { cached, TTL_DAY, TTL_HOUR } from '../lib/cache.js';
import { twoPhase } from '../lib/twophase.js';
import { mapLimit } from '../lib/async.js';
import { allow } from '../lib/ratelimit.js';

// Matches the recommendation engine: 8 concurrent upstream calls keeps us well
// under the TMDB rate ceiling while collapsing serial round trips into waves.
const FANOUT = 8;

const router = express.Router();
const WITH_TITLES = /\/(home|deck|rows|streaming|trending|imdb-top|ai-suggest|new|anticipated|boxoffice|boxoffice\/alltime|search|(movies|shows)\/(browse|top)|shows\/seasons|(top|person|collection|movie|tv)\/[^/]+)$/;
router.use((req, res, next) => {
  if (req.method === 'GET' && WITH_TITLES.test(req.path)) { const send = res.json; res.json = (o) => send(ratings.attach(o)); }
  next();
});
// `?refresh=1` bypasses every cache layer and triggers the full upstream
// fan-out, and was previously available to anyone, unlimited — a trivial way to
// burn the TMDB quota and break discovery for every user.
//
// Rather than blocking it (which would silently break the Refresh button), it
// is rate limited per user. Over the limit we simply serve cached data, so the
// button still feels responsive and nothing errors.
const FORCE_MAX = 3;              // forced refreshes...
const FORCE_WINDOW_MS = 60000;    // ...per minute, per user
const isForce = (req) => {
  if (req.query.refresh !== '1' && req.query.force !== '1') return false;
  // Some handlers call isForce() more than once per request (e.g. /boxoffice
  // tries two cache keys); decide once so one request spends one token.
  if (req._forceAllowed !== undefined) return req._forceAllowed;
  // The internal boot pre-warm loops back through HTTP and must not be limited.
  // req.isWarm is set by the auth guard in index.js only after it has checked
  // the socket is loopback and the API key matches. The raw header is not
  // proof of anything: any signed-in user could send it to skip this limit.
  if (req.isWarm) { req._forceAllowed = true; return true; }
  const who = req.user?.username || req.user?.plexId || req.ip || 'anon';
  req._forceAllowed = allow(`force:${who}`, FORCE_MAX, FORCE_WINDOW_MS);
  if (!req._forceAllowed) console.warn(`[ratelimit] refresh throttled for ${who} on ${req.path}`);
  return req._forceAllowed;
};
function mondayKey() { const d = new Date(); const dow = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - dow); return d.toISOString().slice(0, 10); }
function fmtMoney(n) { if (n == null) return null; if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B'; if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M'; if (n >= 1e3) return '$' + Math.round(n).toLocaleString('en-US'); return '$' + n; }
async function libMap() { const c = load(); if (c.services.plex?.url && c.services.plex?.token) { try { return await plex.libraryMap(); } catch { return {}; } } return {}; }
async function ownedSet() { return new Set(Object.keys(await libMap())); }
async function posterFor(title, year, media) {
  if (!title) return null;
  return cached(`poster:${(media || 'multi')}:${title.toLowerCase()}:${year || ''}`, TTL_DAY, async () => {
    try { const found = await tmdb.searchTitle(title, media === 'show' ? 'tv' : (media || 'multi')); let list = found.filter((r) => r.poster_path); if (year) { const y = String(year); const exact = list.find((r) => (r.release_date || r.first_air_date || '').startsWith(y)); if (exact) list = [exact, ...list]; } const hit = list[0]; return hit ? { id: hit.id, media: hit.media_type || (hit.title ? 'movie' : 'tv'), poster: tmdb.img(hit.poster_path), backdrop: tmdb.img(hit.backdrop_path, 'w1280') } : null; } catch { return null; }
  }, false);
}
function tuning() { const t = load().aiTuning || {}; return { minRating: Number.isFinite(t.minRating) ? t.minRating : 6.2, minVotes: Number.isFinite(t.minVotes) ? t.minVotes : 80, maxCandidates: Number.isFinite(t.maxCandidates) ? t.maxCandidates : 50, historyDays: Number.isFinite(t.historyDays) ? t.historyDays : 60, englishOnly: t.englishOnly === undefined ? false : !!t.englishOnly }; }

// Whose history/taste a personalised route should use. A signed-in user is
// always themselves; only an admin may pass ?userId= to browse as someone else
// (the "Who's watching?" picker). Returns '' when nobody is signed in.
function viewAs(req) {
  const self = req.user?.username || req.user?.plexId || '';
  const asked = String(req.query?.userId || '').trim();
  if (asked && req.user?.role === 'admin') return asked;
  return self;
}

router.get('/home', async (req, res) => { try { const userId = viewAs(req) || req.query.userId; const r = await engine.recommend({ userId, force: isForce(req) }); res.json(r); if (!req.isWarm) engine.noteHome(userId, r); } catch (e) { res.status(200).json({ error: e.message, rows: [] }); } });
// "Not interested": one person's own list. Same person rule as Home.
const personFor = (req) => viewAs(req) || req.query.userId || '';
router.get('/not-interested', (req, res) => { const who = personFor(req); res.json({ titles: [...store.notInterested(who)], seen: [...store.seenElsewhere(who)] }); });
router.post('/not-interested', (req, res) => {
  const { media, id, on, kind } = req.body || {};
  // kind 'seen' = "Seen it": watched somewhere Plex does not know about.
  try { store[kind === 'seen' ? 'setSeen' : 'setNotInterested'](personFor(req), media, id, on !== false); res.json({ ok: true }); }
  catch (e) { res.status(400).json({ error: e.message }); }
});
// "Yes or no": ten titles a day.
router.get('/deck', async (req, res) => {
  const who = personFor(req);
  try {
    const d = await home.deck(who, await engine.recommend({ userId: who }));
    res.json(d ? { items: d.cards, said: d.said, wanted: ratings.attach(await home.wanted(who)) } : { items: [], said: {}, wanted: [] });
  } catch (e) { console.warn('[deck]', e.message); res.status(200).json({ error: 'Could not be read just now.', items: [] }); }
});
router.post('/deck', async (req, res) => {
  const { media, id, say } = req.body || {}, who = personFor(req);
  try { const d = store.answer(who, media, id, say || ''); res.json({ ok: true, said: d.said, wanted: ratings.attach(await home.wanted(who)) }); }
  catch (e) { res.status(400).json({ error: e.message }); }
});
// Titles a person says they like, for a Home of their own from the first day.
router.get('/likes', async (req, res) => {
  try { res.json({ picked: store.likes(personFor(req)), titles: await engine.titlesToPick() }); }
  catch (e) { res.status(200).json({ error: e.message, titles: [] }); }
});
router.post('/likes', (req, res) => {
  const who = personFor(req);
  try {
    if (req.body?.later) store.stopAsking(who);
    else { store.setLikes(who, req.body?.titles); engine.forgetRows(who); }
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

router.get('/rows', async (req, res) => {
  const media = req.query.media === 'tv' ? 'tv' : 'movie';
  try { res.json(await cached(`rows:curated:${media}`, TTL_DAY, () => buildCuratedRows(media), isForce(req))); }
  catch (e) { res.status(200).json({ error: e.message, rows: [] }); }
});
async function buildCuratedRows(media = 'movie') {
  const rows = [];
  const push = (title, items, kind, brand) => { if (items && items.length) rows.push({ title, kind, brand, items: items.map(mini) }); };
  const [tm, tv] = await Promise.allSettled([tmdb.trending('movie', 'week'), tmdb.trending('tv', 'week')]);
  if (tm.status === 'fulfilled') push('Trending Movies', (tm.value.results || []).slice(0, 20), 'movie');
  if (tv.status === 'fulfilled') push('Trending Series', (tv.value.results || []).slice(0, 20), 'tv');
  const uniqueProviders = Array.from(new Map(tmdb.STREAMING.map((s) => [s.key, s])).values());
  const results = await Promise.allSettled(uniqueProviders.map((s) => tmdb.topByProvider(s.key, media, 10)));
  const seen = new Set();
  results.forEach((r, i) => {
    if (r.status === 'fulfilled' && r.value.items.length) {
      const brandKey = uniqueProviders[i].key;
      if (!seen.has(brandKey)) {
        seen.add(brandKey);
        push(`${r.value.provider} · Top 10`, r.value.items, media, brandKey);
      }
    }
  });
  if (!rows.length) return { error: 'TMDB not configured or unavailable', rows: [] };
  return { rows };
}

// Dedicated streaming endpoint with explicit media query support and deduplication
router.get('/streaming', async (req, res) => {
  const media = req.query.media === 'tv' ? 'tv' : 'movie';
  try {
    const { rows } = await streamcharts.serviceRows(media, isForce(req));
    res.json({ rows: rows.map((r) => ({
      title: `${r.label} · Top 10`, kind: media, brand: r.key, source: r.source, week: r.week, country: r.country,
      items: r.items.map((x) => ({ ...mini(x), rank: x.rank }))
    })) });
  } catch (e) {
    res.status(200).json({ error: e.message, rows: [] });
  }
});

// IMDb ratings for posters that did not get theirs with the list (services/ratings.js).
// Keyed 'movie:1' / 'tv:1'; the plain number is for pages opened before that.
router.post('/imdb-ratings', async (req, res) => {
  const out = {}, urls = {};
  const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 50) : [];
  await Promise.all(items.map(async (it) => {
    const id = Number(it?.id);
    if (!Number.isInteger(id) || id <= 0) return;
    const r = await ratings.lookup(it.media, id).catch(() => null);
    if (!r?.imdbId) return;
    for (const k of [ratings.keyOf(it.media, id), String(id)]) {
      urls[k] = 'https://www.imdb.com/title/' + r.imdbId + '/';
      if (r.rating) out[k] = r.rating;
    }
  }));
  res.json({ ratings: out, urls, keyed: true });
});

// batch media status (inLibrary ✓ vs requested ⏳)
router.post('/media-status', async (req, res) => {
  const items = (req.body && req.body.items) || [];
  if (!items.length) return res.json({ statuses: {} });

  try {
    const [lMap, rCat, sCat] = await Promise.all([
      libMap(),
      arr.monitoredCatalog('radarr').catch(() => ({ set: [], titles: {} })),
      arr.monitoredCatalog('sonarr').catch(() => ({ set: [], titles: {} }))
    ]);

    const rSet = new Set(rCat?.set || []);
    const sSet = new Set(sCat?.set || []);
    const rTitles = rCat?.titles || {};
    const sTitles = sCat?.titles || {};

    const pendingRequests = (load().requests || []).filter((r) => r.status === 'pending');
    // By type and number: movie 777 and series 777 are different titles.
    const pendingIds = new Set(pendingRequests.map((r) => ratings.keyOf(r.media, r.tmdbId)));

    const statuses = {};
    for (const item of items.slice(0, 100)) {
      const id = item.id;
      if (!id) continue;
      const sId = String(id);
      const media = item.media === 'tv' || item.media === 'show' ? 'tv' : 'movie';
      const key = (media === 'tv' ? 'tv:' : 'movie:') + sId;
      const titleNorm = item.title ? String(item.title).toLowerCase().replace(/[^a-z0-9]/g, '') : null;

      const inLibrary = Boolean(
        plex.isMediaInLibrary
          ? plex.isMediaInLibrary(lMap, { id, media, title: item.title, year: item.year })
          : lMap[key] || lMap[sId]
      );

      if (inLibrary) {
        statuses[key] = statuses[sId] = { status: 'in_library', label: 'In library' };
      } else {
        const isMonitored = media === 'tv'
          ? (sSet.has(sId) || (titleNorm && sTitles[titleNorm]))
          : (rSet.has(sId) || (titleNorm && rTitles[titleNorm]));
        const isPending = pendingIds.has(key);
        if (isMonitored || isPending) {
          statuses[key] = statuses[sId] = { status: 'requested', label: 'Requested' };
        }
      }
    }

    res.json({ statuses, keyed: true });
  } catch (err) {
    res.status(200).json({ statuses: {}, error: err.message });
  }
});

// real brand logos
async function tmdbProvidersRaw(media, region) { try { const d = await tmdb.watchProviders(media, region); return d.results || []; } catch { return []; } }
const brandLogos = (force) => cached('brand-logos', TTL_DAY, async () => {
      const region = (load().tmdb?.region) || 'US';
      const [mv, tv] = await Promise.all([tmdbProvidersRaw('movie', region), tmdbProvidersRaw('tv', region)]);
      const all = [...mv, ...tv]; const out = {};
      for (const svc of tmdb.STREAMING) { let hit = null; for (const alias of svc.aliases) { hit = all.find((p) => (p.provider_name || '').toLowerCase() === alias.toLowerCase()) || all.find((p) => (p.provider_name || '').toLowerCase().includes(alias.toLowerCase())); if (hit) break; } if (hit && hit.logo_path) out[svc.key] = 'https://image.tmdb.org/t/p/original' + hit.logo_path; }
      return out;
    }, force);
router.get('/brand-logos', async (req, res) => {
  try { res.json(await brandLogos(isForce(req))); }
  catch (e) { res.status(200).json({ error: e.message }); }
});

// IMDb Top (chart/list) — items carry imdbRating from the chart when available.
router.get('/imdb-top', async (req, res) => {
  const media = req.query.media === 'tv' ? 'tv' : 'movie';
  try { res.json(await chartOf(media, isForce(req))); }
  catch (e) { res.status(200).json({ error: e.message, items: [] }); }
});

// The Movies page. "Seen" is always the asking person's own.
const chartOf = (media, force) => cached(`imdb-top:v2:${media}`, TTL_DAY, async () => { const t = await tmdb.imdbTop(media, 250); return { source: t.source, items: t.items.map((c, i) => ({ rank: i + 1, ...mini(c) })) }; }, force);
router.get('/movies/genres', async (req, res) => { try { res.json(await browse.genres(isForce(req))); } catch (e) { res.status(200).json({ error: e.message, tiles: [], all: browse.GENRES.map(([id, name]) => ({ id, name })) }); } });
router.get('/movies/top', async (req, res) => { try { const c = await chartOf('movie', isForce(req)); res.json({ source: c.source, ...(await browse.top(viewAs(req) || req.query.userId || '', c.items)) }); } catch (e) { res.status(200).json({ error: e.message, items: [] }); } });
router.get('/movies/browse', async (req, res) => {
  if (!allow(`browse:${req.user?.username || req.user?.plexId || req.ip || 'anon'}`, 90, 60000)) return res.status(200).json({ error: 'A lot at once. Try again in a minute.', items: [] });
  try { res.json(await browse.movies(viewAs(req) || req.query.userId || '', req.query)); } catch (e) { console.warn('[browse]', e.message); res.status(200).json({ error: 'The list could not be loaded just now.', items: [] }); }
});

// The TV page, the same way, and the series with seasons missing.
router.get('/shows/genres', async (req, res) => { try { res.json(await browse.genres(isForce(req), 'tv')); } catch (e) { res.status(200).json({ error: e.message, tiles: [], all: browse.TV_GENRES.map(([id, name]) => ({ id, name })) }); } });
router.get('/shows/top', async (req, res) => { try { const c = await chartOf('tv', isForce(req)); res.json({ source: c.source, ...(await browse.top(viewAs(req) || req.query.userId || '', c.items, null, 'tv')) }); } catch (e) { res.status(200).json({ error: e.message, items: [] }); } });
router.get('/shows/browse', async (req, res) => {
  if (!allow(`browse:${req.user?.username || req.user?.plexId || req.ip || 'anon'}`, 90, 60000)) return res.status(200).json({ error: 'A lot at once. Try again in a minute.', items: [] });
  try { res.json(await browse.shows(viewAs(req) || req.query.userId || '', req.query)); } catch (e) { console.warn('[browse]', e.message); res.status(200).json({ error: 'The list could not be loaded just now.', items: [] }); }
});
router.get('/shows/seasons', async (req, res) => { try { res.json(await browse.seasons(viewAs(req) || req.query.userId || '')); } catch (e) { console.warn('[seasons]', e.message); res.status(200).json({ error: 'The seasons could not be read just now.' }); } });

// Only ever the asking person's own (viewAs).
router.get('/shows/ready', async (req, res) => { try { res.json(await browse.ready(viewAs(req) || req.query.userId || '')); } catch (e) { console.warn('[ready]', e.message); res.status(200).json({ error: 'What you watched could not be read just now.' }); } });

// AI suggestions (60-day default, tunable)
// Who actually opens AI Suggestions, so the pre-warm (index.js) only spends
// the local model on them: one rerank is ~25 s of 8 CPU cores, and warming
// every account (13 in a row) tied the model up for minutes after each restart
// and every 6 h — including accounts such as "Discord Requester" that never
// open the page. Stored as { profile: lastOpenedMs } in settings `aiSeen`;
// written at most every 12 h per profile.
const AI_SEEN_WRITE_MS = 12 * 3600 * 1000;
function noteAiUse(profile) {
  try {
    const key = String(profile || 'all').slice(0, 80);
    const seen = load().aiSeen || {};
    if (Date.now() - (Number(seen[key]) || 0) < AI_SEEN_WRITE_MS) return;
    update({ aiSeen: { [key]: Date.now() } });
  } catch { /* never let bookkeeping break the page */ }
}

router.get('/ai-suggest', async (req, res) => {
  const cfg = load(); const aiOn = cfg.ai?.provider && cfg.ai.provider !== 'none'; const T = tuning();
  try {
    const activeUser = viewAs(req) || req.query.userId || 'all';
    if (!req.isWarm) noteAiUse(activeUser);
    const key = `ai-suggest:v7:${activeUser}:${cfg.ai?.provider || 'none'}:${T.minRating}:${T.minVotes}:${T.maxCandidates}:${T.historyDays}:${T.englishOnly ? 'en' : 'multi'}`;
    // Two-phase: the rule-based list is returned as soon as the TMDB fan-out is
    // done; the LLM rerank runs in the background and the client polls for it.
    // See lib/twophase.js for why (the request used to block on the model).
    const shape = (cands, seeds, source) => ({ source, days: T.historyDays, basedOn: seeds.slice(0, 6).map((s) => cap(s.title)), items: cands.slice(0, 24).map((c) => ({ ...mini(c), why: c._why })) });
    const quick = async () => {
      // Only this person's own plays, the same rule as Home (engine.getHistory).
      const { titles, seen, map, wishes } = await engine.tasteOf(activeUser !== 'all' ? activeUser : undefined, { max: 0 });
      const since = Date.now() / 1000 - T.historyDays * 86400;
      const recent = titles.filter((t) => t.last >= since);
      if (!recent.length && !wishes.length) return { done: true, value: { source: aiOn ? 'ai' : 'rules', items: [], note: 'no-history', days: T.historyDays } };
      const top = recent.sort((a, b) => b.plays - a.plays).slice(0, 12);
      const seeds = (await mapLimit(top, FANOUT, (t) => engine.resolveTitle(t, engine.keyIndex(map)))).filter(Boolean).concat(wishes.sort((a, b) => b.weight - a.weight).slice(0, recent.length >= 5 ? 4 : 12)).map((s) => ({ ...s, genres: s.genre_ids.join(',') }));
      const allowedLangs = new Set(['en']); if (!T.englishOnly) for (const s of seeds) if (s.lang) allowedLangs.add(s.lang);
      // Library scan and the per-seed fan-out are independent — overlap them.
      const [owned, feeds] = await Promise.all([
        ownedSet(),
        mapLimit(seeds, FANOUT, async (s) => {
          const settled = await Promise.allSettled([tmdb.recommendations(s.media, s.id), tmdb.similar(s.media, s.id)]);
          // Same order as the old ['recommendations','similar'] loop.
          return { s, lists: settled.map((r) => (r.status === 'fulfilled' ? (r.value.results || []) : [])) };
        })
      ]);
      const pool = new Map();
      for (const { s, lists } of feeds) { for (const list of lists) { for (const c of list) { const id = `${s.media}:${c.id}`; if (owned.has(s.media + ':' + String(c.id)) || seen.has({ ...c, media: s.media })) continue; if ((c.vote_average || 0) < T.minRating) continue; if ((c.vote_count || 0) < T.minVotes) continue; if (c.original_language && !allowedLangs.has(c.original_language)) continue; if (!c.poster_path) continue; if (!pool.has(id)) pool.set(id, { ...c, media: s.media }); } } }
      const candidates = finder.mixed([...pool.values()].sort((a, b) => (b.vote_average || 0) - (a.vote_average || 0))).slice(0, T.maxCandidates);
      const value = shape(candidates, seeds, 'rules');
      return (aiOn && candidates.length) ? { value, ctx: { candidates, seeds } } : { done: true, value };
    };
    // aiRerank() swallows its own failures and hands the list back untouched,
    // so "did the model answer" has to be read off the result: a real rerank
    // stamps `_why` on its picks.
    const refine = async ({ candidates, seeds }) => {
      const ranked = await aiRerank(candidates.map((c) => ({ ...c })), seeds);
      const ok = ranked.some((c) => c._why);
      return { ok, value: shape([...finder.mixed(ranked.filter((c) => c._why)), ...finder.mixed(ranked.filter((c) => !c._why))], seeds, ok ? 'ai' : 'rules') };
    };
    // wait=1 is for the boot pre-warm only, so it can warm users one at a time
    // instead of queueing every user's rerank against the model at once.
    const wait = req.query.wait === '1' && req.isWarm === true;
    const { value, pending } = await twoPhase({ key, ttl: TTL_DAY, quick, refine, force: isForce(req), wait });
    const who = activeUser !== 'all' ? activeUser : '';
    const no = new Set([...store.notInterested(who), ...store.seenElsewhere(who)]);
    res.json({ ...value, items: (value.items || []).filter((c) => !no.has(`${c.media}:${c.id}`)), pending, aiConfigured: aiOn, aiName: aiOn ? outside(cfg.ai) : '', tuning: T });
  } catch (e) { res.status(200).json({ error: e.message, items: [], aiConfigured: aiOn }); }
});

// Phone slideshow: a poster with no writing on it, and the title's own logo.
// ?ids=movie:550,tv:1396. A title without a clean poster is left out, and the
// page keeps its normal poster. One nobody voted for is often labelled wrongly.
const liked = (p) => (p.vote_average || 0) * (p.vote_count || 0) / ((p.vote_count || 0) + 3);
const heroArt = (media, id) => cached(`heroart:v2:${media}:${id}`, 7 * TTL_DAY, async () => {
  const d = await tmdb.images(media, id), first = (l, ok) => (l || []).filter(ok).sort((a, b) => liked(b) - liked(a))[0];
  const poster = first(d.posters, (p) => !p.iso_639_1 && p.vote_count >= 1 && p.width >= 1000 && p.height > p.width);
  const logo = first(d.logos, (p) => p.iso_639_1 === 'en' && p.file_path.endsWith('.png') && p.aspect_ratio > 0.8);
  return poster ? { poster: tmdb.img(poster.file_path, 'original'), logo: logo ? tmdb.img(logo.file_path) : null, ratio: logo ? logo.aspect_ratio : null } : { poster: null, logo: logo ? tmdb.img(logo.file_path) : null, ratio: logo ? logo.aspect_ratio : null };
});
router.get('/hero-art', async (req, res) => {
  const ids = [...new Set(String(req.query.ids || '').split(','))].filter((x) => /^(movie|tv):\d{1,9}$/.test(x)).slice(0, req.query.logos === '1' ? 24 : 8), art = {};
  await mapLimit(ids, FANOUT, async (k) => { const a = await heroArt(...k.split(':')).catch(() => null); if (a?.poster || (req.query.logos === '1' && a?.logo)) art[k] = a; });
  res.json({ art });
});

// Quick picks (no AI) and "ask in your own words". Same person rule as Home.
const finderBusy = (req) => !allow(`finder:${req.user?.username || req.user?.plexId || req.ip || 'anon'}`, 20, 60000);
const SLOW_DOWN = { error: 'A lot of questions at once. Try again in a minute.', items: [] };
router.get('/pick', async (req, res) => {
  if (!finder.PICKS.includes(req.query.kind)) return res.status(400).json({ error: 'unknown pick', items: [] });
  if (finderBusy(req)) return res.status(200).json(SLOW_DOWN);
  try { res.json(ratings.attach(await finder.pick(viewAs(req) || req.query.userId || '', req.query.kind))); }
  catch (e) { console.warn('[pick]', e.message); res.status(200).json({ error: 'Could not search just now.', items: [] }); }
});
// { q } a question, or { spec } the filters of the last answer with one taken off.
router.post('/ask', async (req, res) => {
  if (finderBusy(req)) return res.status(200).json(SLOW_DOWN);
  const q = tidy(req.body?.q);
  if (!q && !req.body?.spec) return res.status(400).json({ error: 'Write what you feel like watching.', items: [] });
  try {
    const got = q ? await understand(q) : { spec: finder.clean(req.body.spec), ask: '', by: 'filters' };
    const nothing = finder.isEmpty(got.spec);
    const found = nothing ? { items: [] } : await finder.find(viewAs(req) || req.query.userId || '', got.spec);
    res.json(ratings.attach({ ...found, ...got, filters: finder.describe(got.spec), understood: !nothing }));
  } catch (e) { console.warn('[ask]', e.message); res.status(200).json({ error: 'Could not search just now.', items: [] }); }
});

router.get('/live/now', async (req, res) => { const c = load(); if (!c.services.tautulli?.url || !c.services.tautulli?.apikey) return res.status(200).json({ error: 'Tautulli not configured', sessions: [] }); try { const data = await tautulli.activity(); await mapLimit(data.sessions, FANOUT, async (s) => { const m = await posterFor(s.grandparent || s.title, s.year, s.type === 'episode' ? 'tv' : (s.type || 'multi')); s.poster = m?.poster || null; s.tmdbId = m?.id || null; s.media = m?.media || (s.type === 'episode' ? 'tv' : 'movie'); s.backdrop = m?.backdrop || null; }); res.json(data); } catch (e) { res.status(200).json({ error: e.message, sessions: [] }); } });
router.get('/live/stats', async (req, res) => { const c = load(); if (!c.services.tautulli?.url || !c.services.tautulli?.apikey) return res.status(200).json({ error: 'Tautulli not configured' }); const days = [30, 60, 90, 365].includes(Number(req.query.days)) ? Number(req.query.days) : 30; try { const data = await cached(`live:stats:v3:${days}`, TTL_HOUR, async () => { const st = await tautulli.homeStats(days, 10); const enrich = async (rows, media) => { await mapLimit(rows || [], FANOUT, async (r) => { const m = await posterFor(r.name, r.year, media); r.poster = m?.poster || null; r.id = m?.id || null; r.media = m?.media || media; }); return rows; }; await Promise.all([enrich(st.topMovies, 'movie'), enrich(st.topTv, 'tv'), tautulli.addWatchers(st, days).catch((e) => console.warn('[live] who watched is not known:', e.message))]); return st; }, isForce(req)); res.json(data); } catch (e) { res.status(200).json({ error: e.message }); } });

// Live › History and the Stats drill-downs. Admin-only, enforced for every
// /api/discover/live* path in server/index.js.
const tautulliReady = () => { const c = load(); return !!(c.services.tautulli?.url && c.services.tautulli?.apikey); };
const liveDays = (v) => ([7, 30, 60, 90, 365].includes(Number(v)) ? Number(v) : 30);
async function posterRows(rows) {
  await mapLimit(rows, FANOUT, async (r) => {
    const m = await posterFor(r.name || r.title, r.ep ? '' : r.year, r.ep || r.media === 'tv' ? 'tv' : 'movie');
    r.poster = m?.poster || null; r.tmdbId = m?.id || null; r.backdrop = m?.backdrop || null; r.tmdbMedia = m?.media || null;
  });
  return rows;
}
router.get('/live/history', async (req, res) => {
  if (!tautulliReady()) return res.status(200).json({ error: 'Tautulli not configured', rows: [] });
  const q = { days: liveDays(req.query.days), userId: req.query.user, ratingKey: req.query.ratingKey, showKey: req.query.showKey, media: req.query.media, decision: req.query.decision };
  try {
    const page = await tautulli.historyQuery({ ...q, start: req.query.start, length: Math.min(100, Number(req.query.length) || 50) });
    const out = { total: page.total, rows: page.rows };
    if (req.query.summary === '1') {
      // Aggregate over the whole window (capped), not just the visible page.
      const all = page.total <= page.rows.length && !Number(req.query.start) ? page : await tautulli.historyQuery({ ...q, start: 0, length: 1000 });
      out.summary = tautulli.summarize(all.rows);
      out.summary.capped = all.total > all.rows.length;
      out.summary.titleCount = out.summary.titles.length;
      out.summary.titles = out.summary.titles.slice(0, 12);
      await posterRows(out.summary.titles);
    }
    await posterRows(out.rows);
    res.json(out);
  } catch (e) { res.status(200).json({ error: e.message, rows: [] }); }
});
router.get('/live/play/:rowId', async (req, res) => {
  if (!tautulliReady()) return res.status(200).json({ error: 'Tautulli not configured' });
  try { res.json({ detail: await tautulli.playDetail(req.params.rowId) }); } catch (e) { res.status(200).json({ error: e.message }); }
});
router.get('/live/users', async (req, res) => {
  if (!tautulliReady()) return res.status(200).json({ error: 'Tautulli not configured', users: [] });
  try { res.json({ users: await cached('live:users', TTL_HOUR, () => tautulli.userList(), isForce(req)) }); } catch (e) { res.status(200).json({ error: e.message, users: [] }); }
});

router.get('/new', async (req, res) => { const media = req.query.media === 'tv' ? 'tv' : 'movie'; try { const data = await cached(`new:${media}`, TTL_DAY, async () => { const settled = await Promise.allSettled(tmdb.STREAMING.map((s) => tmdb.newlyAdded(s.key, media, 20))); const rows = []; settled.forEach((r, i) => { if (r.status === 'fulfilled' && r.value.items.length) rows.push({ title: `New on ${r.value.provider}`, kind: media, brand: tmdb.STREAMING[i].key, items: r.value.items.map(mini) }); }); return { rows }; }, isForce(req)); res.json(data); } catch (e) { res.status(200).json({ error: e.message, rows: [] }); } });

async function withWorldwide(items) { return mapLimit(items, FANOUT, async (it) => { let ww = null; if (it.id) { try { const b = await tmdb.movieBrief(it.id); if (b && b.revenue) ww = b.revenue; } catch { /* ignore */ } } return { ...it, total: fmtMoney(ww) || it.total || null, totalKind: ww ? 'worldwide' : (it.totalKind || 'domestic') }; }); }
// The weekend chart as the page gets it.
// Kept for half a day: Monday's figures are estimates, and other countries report later.
const weekendChart = (force) => cached(`boxoffice:bom:v2:${load().boxoffice?.area || 'US'}:${mondayKey()}`, 12 * TTL_HOUR, async () => {
  const bo = await boxoffice.topWeekend();
  return { source: bo.source, region: bo.region, area: bo.area, asked: bo.asked, days: bo.days, weekOf: bo.weekLabel || mondayKey(), note: 'Real weekend grosses (Box Office Mojo) · worldwide totals from TMDB.', items: boxoffice.weekendView(bo) };
}, force);
// A film's place in it, for its own page. Never waits long, and is empty when the chart is not there.
let weekendRetryAt = 0;
async function weekendPlace(id) {
  if ((load().boxoffice?.source || 'bom') !== 'bom' || Date.now() < weekendRetryAt) return null;
  // While the site is down, don't make every film's page ask again.
  const chart = weekendChart(false).catch(() => { weekendRetryAt = Date.now() + 30 * 60000; return null; });
  let timer;
  const now = await Promise.race([chart, new Promise((r) => { timer = setTimeout(r, 1500, null); })]);
  clearTimeout(timer);
  const hit = now?.items.find((c) => String(c.id) === String(id));
  return hit ? { rank: hit.rank, area: now.area || '' } : null;
}
router.get('/boxoffice', async (req, res) => {
  const source = load().boxoffice?.source || 'bom';
  try {
    if (source === 'bom') {
      const data = await weekendChart(isForce(req));
      if (data.items && data.items.length) return res.json(data);
    }
  } catch (e) { console.warn('[boxoffice] BOM failed, proxy:', e.message); }
  try { const data = await cached(`boxoffice:proxy:${mondayKey()}`, 7 * TTL_DAY, async () => { const t = await tmdb.inCinemasTop(10); const items = await withWorldwide(t.items.map((c, i) => ({ rank: i + 1, ...mini(c) }))); return { source: 'tmdb-proxy', weekOf: mondayKey(), note: 'In cinemas now · ranked by gross · worldwide totals from TMDB.', items }; }, isForce(req)); res.json(data); } catch (e) { res.status(200).json({ error: e.message, items: [] }); }
});
// Top 20 of all time (worldwide), with what is in the library or asked for.
// Only the chart and TMDB data are cached; the status is worked out each time.
router.get('/boxoffice/alltime', async (req, res) => {
  try {
    const [top, map, monitored] = await Promise.all([boxoffice.allTimeTop(), libMap(), arr.monitoredSet('radarr').catch(() => new Set())]);
    const pending = new Set((load().requests || []).filter((r) => r.status === 'pending' && r.media !== 'tv').map((r) => String(r.tmdbId)));
    const films = top.films.map((f) => {
      const inLibrary = !!(f.id && plex.isMediaInLibrary(map, { id: f.id, media: 'movie', title: f.title, originalTitle: f.originalTitle, year: f.year, imdbId: f.imdbId }));
      return { ...f, inLibrary, isRequested: !inLibrary && !!f.id && (monitored.has(String(f.id)) || pending.has(String(f.id))) };
    });
    res.json({ ...top, films });
  } catch (e) { res.status(200).json({ error: e.message, films: [] }); }
});
router.get('/anticipated', async (req, res) => { const media = req.query.media === 'tv' ? 'tv' : 'movie'; try { const data = await cached(`anticipated:v2:${media}`, TTL_DAY, async () => { const rows = []; if (media === 'movie') { const cinema = await tmdb.comingSoonCinema('movie', 24).catch(() => ({ items: [] })); if (cinema.items.length) rows.push({ title: '🎬 In Cinemas Soon', kind: 'movie', items: cinema.items.map(mini) }); } else { const up = await tmdb.comingSoonCinema('tv', 24).catch(() => ({ items: [] })); if (up.items.length) rows.push({ title: '📺 Premiering Soon', kind: 'tv', items: up.items.map(mini) }); } const settled = await Promise.allSettled(tmdb.STREAMING.map((s) => tmdb.comingSoonProvider(s.key, media, 20))); settled.forEach((r, i) => { if (r.status === 'fulfilled' && r.value.items.length) rows.push({ title: `Coming to ${r.value.provider}`, kind: media, brand: tmdb.STREAMING[i].key, items: r.value.items.map(mini) }); }); if (!rows.length) return { error: 'Nothing upcoming found for your region yet.', rows: [] }; return { rows }; }, isForce(req)); res.json(data); } catch (e) { res.status(200).json({ error: e.message, rows: [] }); } });

router.get('/person/:id', async (req, res) => {
  try {
    const [p, owned] = await Promise.all([tmdb.person(req.params.id), ownedSet()]);
    // Ranking, filtering and grouping live in services/personview.js (pure, testable).
    res.json(buildPersonView(p, { isOwned: (k) => owned.has(k), img: tmdb.img }));
  } catch (e) { res.status(200).json({ error: e.message }); }
});

router.get('/top/:provider', async (req, res) => { try { const media = req.query.media === 'tv' ? 'tv' : 'movie'; const data = await tmdb.topByProvider(req.params.provider, media, Number(req.query.limit) || 10); res.json({ ...data, items: data.items.map(mini) }); } catch (e) { res.status(200).json({ error: e.message, items: [] }); } });
router.get('/trending', async (req, res) => { try { const [movies, tv] = await Promise.all([tmdb.trending('movie', 'week'), tmdb.trending('tv', 'week')]); res.json({ movies: movies.results, tv: tv.results }); } catch (e) { res.status(200).json({ error: e.message }); } });
// ?people=1 -> { titles, people }. Without it, the plain title list as before.
router.get('/search', async (req, res) => {
  const q = String(req.query.q || '').trim();
  const withPeople = req.query.people === '1';
  try {
    const [data, folk] = await Promise.all([
      tmdb.search(q, 'multi'),
      // People are an extra: if that lookup fails, titles still show.
      withPeople ? tmdb.search(q, 'person').catch(() => null) : null
    ]);
    const titles = (data.results || []).filter((r) => r.media_type !== 'person').map(mini);
    res.json(withPeople ? { titles, people: pickPeople(folk?.results, q, { img: tmdb.img }) } : titles);
  } catch (e) { res.status(200).json({ error: e.message }); }
});


const STREAM_ALIASES = [
  { key: 'apple', name: 'Apple TV+', patterns: [/apple tv/i, /apple\s*tv\+/i, /apple studios/i] },
  { key: 'netflix', name: 'Netflix', patterns: [/netflix/i] },
  { key: 'disney', name: 'Disney+', patterns: [/disney\+/i, /disney plus/i, /disney/i, /pixar/i, /marvel studios/i, /lucasfilm/i, /star\+/i] },
  { key: 'max', name: 'Max', patterns: [/hbo max/i, /\bmax\b/i, /\bhbo\b/i, /warner bros/i] },
  { key: 'amazon', name: 'Prime Video', patterns: [/prime video/i, /amazon/i, /amazon studios/i, /mgm\+/i] },
  { key: 'paramount', name: 'Paramount+', patterns: [/paramount\+/i, /paramount plus/i, /paramount pictures/i, /showtime/i] },
  { key: 'hulu', name: 'Hulu', patterns: [/hulu/i, /fx on hulu/i] },
  { key: 'peacock', name: 'Peacock', patterns: [/peacock/i, /universal pictures/i] },
  { key: 'amc', name: 'AMC', patterns: [/\bamc\+/i, /\bamc\b/i] },
  { key: 'crunchyroll', name: 'Crunchyroll', patterns: [/crunchyroll/i, /funimation/i] },
  { key: 'starz', name: 'Starz', patterns: [/starz/i] },
  { key: 'bbc', name: 'BBC', patterns: [/bbc/i, /bbc iplayer/i] }
];

function matchStreamAlias(str) {
  if (!str) return null;
  for (const s of STREAM_ALIASES) {
    if (s.patterns.some((p) => p.test(str))) return s;
  }
  return null;
}

function detectStreamingService(d, media, region = 'US') {
  // 1. TV Networks
  if (media === 'tv' && d.networks && d.networks.length) {
    for (const net of d.networks) {
      const match = matchStreamAlias(net.name);
      if (match) return { key: match.key, name: match.name, logo: net.logo_path ? 'https://image.tmdb.org/t/p/w185' + net.logo_path : null };
    }
    const topNet = d.networks[0];
    if (topNet) return { key: 'network', name: topNet.name, logo: topNet.logo_path ? 'https://image.tmdb.org/t/p/w185' + topNet.logo_path : null };
  }

  // 2. Watch Providers (Flatrate streaming across user region + major regions)
  const provs = d['watch/providers']?.results || {};
  const testRegions = [region, 'US', 'GR', 'GB', 'CA', 'AU', 'DE', 'FR'].filter(Boolean);
  const seenRegions = new Set();
  for (const r of testRegions) {
    if (seenRegions.has(r)) continue;
    seenRegions.add(r);
    const flat = provs[r]?.flatrate || [];
    for (const item of flat) {
      const match = matchStreamAlias(item.provider_name);
      if (match) return { key: match.key, name: match.name, logo: item.logo_path ? 'https://image.tmdb.org/t/p/w185' + item.logo_path : null };
    }
  }

  // 3. Production Companies / Studio matches against recognized streaming providers
  if (d.production_companies && d.production_companies.length) {
    for (const comp of d.production_companies) {
      const match = matchStreamAlias(comp.name);
      if (match) return { key: match.key, name: match.name, logo: comp.logo_path ? 'https://image.tmdb.org/t/p/w185' + comp.logo_path : null };
    }
  }

  // 4. Trailer / Video Title detection (catches Netflix/Apple/Disney/Prime/Max releases before TMDB watch/providers updates)
  const vids = d.videos?.results || [];
  for (const v of vids) {
    const titleMatch = matchStreamAlias(v.name || '');
    if (titleMatch) return { key: titleMatch.key, name: titleMatch.name, logo: null };
  }

  // 5. Watch Providers (Rent/Buy fallback matching recognized streaming providers)
  for (const r of testRegions) {
    const rentOrBuy = [...(provs[r]?.buy || []), ...(provs[r]?.rent || [])];
    for (const item of rentOrBuy) {
      const match = matchStreamAlias(item.provider_name);
      if (match) return { key: match.key, name: match.name, logo: item.logo_path ? 'https://image.tmdb.org/t/p/w185' + item.logo_path : null };
    }
  }

  return null;
}


router.get('/collections', async (req, res) => {
  try {
    const userId = viewAs(req) || req.query.userId || '';
    // Same rate limit on ?refresh=1 as every other page (audit S13).
    const data = await collections.getCollections({ userId, force: isForce(req) });
    res.json(data);
  } catch (e) {
    res.status(200).json({ error: e.message, incomplete: [], popular: [], completed: [] });
  }
});

router.get('/collection/:id', async (req, res) => {
  try {
    const col = await collections.getCollection(req.params.id);
    if (!col) return res.status(404).json({ error: 'Collection not found' });
    res.json(col);
  } catch (e) {
    res.status(200).json({ error: e.message });
  }
});

// TMDB details were fetched fresh on EVERY sheet open — tmdb.details() has no
// cache, so re-opening a title, or two people opening tonight's trending pick,
// each paid a full upstream round trip while the sheet sat on "Loading…".
// Only the TMDB half is cached; library / requested state is still resolved
// per request below, so ownership badges never go stale.
//
// A small bounded LRU rather than lib/cache.js: that store only evicts an
// expired key when it is read again, and these payloads are ~50-100KB each
// with one key per title ever opened.
const DETAIL_TTL = TTL_HOUR;
const DETAIL_MAX = 150;
const detailCache = new Map();        // `${media}:${id}` -> { at, promise }
function tmdbDetails(media, id) {
  const k = `${media}:${id}`;
  const hit = detailCache.get(k);
  if (hit && Date.now() - hit.at < DETAIL_TTL) {
    detailCache.delete(k); detailCache.set(k, hit);   // refresh LRU position
    return hit.promise;
  }
  // Caching the promise also collapses concurrent opens of the same title.
  // A series needs the episode credits to know who directed it. They are large
  // (up to ~300KB), so only the directors are kept in memory.
  const promise = media !== 'tv' ? tmdb.details(media, id) : tmdb.details(media, id, 'aggregate_credits').then(({ aggregate_credits, ...d }) => ({ ...d, series_directors: seriesDirectors(aggregate_credits) }));
  detailCache.set(k, { at: Date.now(), promise });
  promise.catch(() => { if (detailCache.get(k)?.promise === promise) detailCache.delete(k); });
  while (detailCache.size > DETAIL_MAX) detailCache.delete(detailCache.keys().next().value);
  return promise;
}

// Title modal › In Library: the files, tracks and subtitles Plex holds.
router.get('/library/item/:key', async (req, res) => {
  try { res.json(await plex.itemFiles(req.params.key)); } catch (e) { res.status(200).json({ error: e.message }); }
});
router.get('/library/show/:key', async (req, res) => {
  try { res.json(await plex.showFiles(req.params.key)); } catch (e) { res.status(200).json({ error: e.message }); }
});

router.get('/:media/:id', async (req, res) => {
  const { media, id } = req.params;
  try {
    const kind = media === 'tv' ? 'sonarr' : 'radarr';
    const [d, map] = await Promise.all([tmdbDetails(media, id), libMap()]);

    const titleNorm = (d.title || d.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const isMonitored = await arr.isMonitored(kind, {
      id: d.id,
      tmdbId: d.id,
      tvdbId: d.external_ids?.tvdb_id,
      title: titleNorm
    }).catch(() => false);

    const pendingRequests = (load().requests || []).filter((r) => r.status === 'pending');
    const isPending = pendingRequests.some((r) => String(r.tmdbId) === String(d.id));

    // Same rule as the cards (plex.isMediaInLibrary), so the badge on a poster
    // and its detail sheet always agree (audit S10).
    const owned = plex.isMediaInLibrary(map, { id: d.id, media, title: d.title || d.name, originalTitle: d.original_title || d.original_name, year: (d.release_date || d.first_air_date || '').slice(0, 4), imdbId: d.external_ids?.imdb_id, tvdbId: d.external_ids?.tvdb_id }) || null;
    const isRequested = (isMonitored || isPending) && !owned;
    const yt = (d.videos?.results || []).filter((v) => v.site === 'YouTube');
    const trailer = yt.find((v) => v.type === 'Trailer' && v.official) || yt.find((v) => v.type === 'Trailer') || yt[0];
    const imdbId = d.external_ids?.imdb_id || null;
    let imdb = null;
    let seriesStatus = null, episodePercent = null, episodesOwned = null, episodesTotal = null;
    if (media === 'tv') { const raw = (d.status || '').toLowerCase(); if (raw.includes('end') || raw.includes('cancel')) seriesStatus = 'ended'; else if (raw.includes('return') || raw.includes('production') || raw.includes('airing')) seriesStatus = 'continuing'; episodesTotal = d.number_of_episodes || null; if (owned && episodesTotal) { episodesOwned = owned.leafCount || 0; episodePercent = Math.max(0, Math.min(100, Math.round((episodesOwned / episodesTotal) * 100))); } }
        const streamingService = detectStreamingService(d, media, load().tmdb?.region || 'US');
        const seasons = media === 'tv' ? (d.seasons || [])
      .filter(s => s.season_number > 0 || (s.season_number === 0 && s.episode_count > 0))
      .map(s => ({
        season_number: s.season_number,
        name: s.name || ('Season ' + s.season_number),
        episode_count: s.episode_count || 0,
        air_date: s.air_date || '',
        poster: tmdb.img(s.poster_path, 'w342')
      })) : [];

    const plexBase = load().services?.plex?.url?.replace(/\/+$/, '') || '';
    let plexUrl = null;
    if (owned && owned.ratingKey) {
      if (owned.machineIdentifier) {
        plexUrl = `https://app.plex.tv/desktop/#!/server/${owned.machineIdentifier}/details?key=%2Flibrary%2Fmetadata%2F${owned.ratingKey}`;
      } else if (plexBase) {
        plexUrl = `${plexBase}/web/index.html#!/details?key=%2Flibrary%2Fmetadata%2F${owned.ratingKey}`;
      }
    }

    // "Open in Radarr / Sonarr" — admins only: it is the server's LAN address.
    const canSeeArr = req.user ? req.user.role === 'admin' : !load().auth?.enabled;
    const arrUrl = canSeeArr
      ? await arr.webUrl(kind, { tmdbId: d.id, tvdbId: d.external_ids?.tvdb_id })
      : null;

    const [revenueRank, weekendRank, ranks] = await Promise.all([
      media === 'movie' ? boxoffice.allTimeRank(imdbId, d.revenue) : null,
      media === 'movie' ? weekendPlace(d.id) : null,
      streamcharts.titleRanks(media, d.id).catch(() => [])
    ]);
    const logos = ranks.length ? await brandLogos().catch(() => ({})) : {};

    res.json({
      id: d.id,
      media,
      title: d.title || d.name,
      tagline: d.tagline,
      year: (d.release_date || d.first_air_date || '').slice(0, 4),
      overview: d.overview,
      genres: (d.genres || []).map((g) => g.name),
      runtime: d.runtime || (d.episode_run_time || [])[0],
      rating: d.vote_average,
      imdbId,
      imdbUrl: imdbId ? ("https://www.imdb.com/title/" + imdbId + "/") : null,
      imdbRating: imdb ? imdb.rating : null,
      imdbVotes: imdb ? imdb.votes : null,
      poster: tmdb.img(d.poster_path, 'w500'),
      backdrop: tmdb.img(d.backdrop_path, 'original'),
      trailerKey: trailer ? trailer.key : null,
      inLibrary: !!owned,
      isRequested: isRequested && !owned,
      plexUrl,
      arrUrl,
      arrKind: arrUrl ? kind : null,
      libraryKey: owned?.ratingKey || null,
      libraryServer: owned?.server || 'Plex',
      librarySection: owned?.section || '',
      status: d.status || null,
      releaseDate: d.release_date || d.first_air_date || null,
      revenue: d.revenue != null ? d.revenue : null,
      revenueRank,
      weekendRank,
      streamRanks: ranks.map((r) => ({ ...r, logo: logos[r.key] || null })),
      budget: d.budget != null ? d.budget : null,
      originalLanguage: d.original_language || null,
      spokenLanguages: (d.spoken_languages || []).map((l) => ({ iso_639_1: l.iso_639_1, name: l.name, english_name: l.english_name })),
      productionCountries: (d.production_countries || []).map((c) => ({ iso_3166_1: c.iso_3166_1, name: c.name })),
      productionCompanies: (d.production_companies || []).map((c) => ({ id: c.id, name: c.name, logo: tmdb.img(c.logo_path, 'w185') })),
      seriesStatus,
      episodePercent,
      episodesOwned,
      episodesTotal,
      streamingService,
      seasons: media === 'tv' ? seasons : undefined,
      collection: d.belongs_to_collection ? { id: d.belongs_to_collection.id, name: d.belongs_to_collection.name, poster: tmdb.img(d.belongs_to_collection.poster_path, 'w500'), backdrop: tmdb.img(d.belongs_to_collection.backdrop_path, 'original') } : null,
      cast: (d.credits?.cast || []).slice(0, 16).map((c) => ({ id: c.id, name: c.name, character: c.character, photo: tmdb.img(c.profile_path, 'w185') })),
      makers: pickMakers(d, media, { img: tmdb.img }),
      similar: (d.similar?.results || []).slice(0, 20).map(mini),
      recommendations: (d.recommendations?.results || []).slice(0, 20).map(mini)
    });
  } catch (e) { res.status(200).json({ error: e.message }); }
});

function cap(s) { return String(s).replace(/\b\w/g, (c) => c.toUpperCase()); }
function mini(c) {
  const o = { id: c.id, media: c.media_type || (c.title ? 'movie' : (c.name ? 'tv' : 'movie')), title: c.title || c.name, year: (c.release_date || c.first_air_date || '').slice(0, 4), overview: c.overview, poster: tmdb.img(c.poster_path), backdrop: tmdb.img(c.backdrop_path, 'w1280'), rating: c.vote_average, why: c.why };
  return o;
}

export default router;






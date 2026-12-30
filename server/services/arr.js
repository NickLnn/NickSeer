import { load } from '../config.js';
import { cached, TTL_HOUR, del, delPrefix } from '../lib/cache.js';

function cfg(kind, custom = {}) {
  const { services } = load();
  const s = services[kind] || {};
  const base = (custom.url || s.url || '').replace(/\/+$/, '');
  const key = custom.apikey || s.apikey || '';
  if (!base || !key) throw new Error(`${kind} not configured`);
  return { base, key, s };
}

async function call(kind, pathname, { method = 'GET', body, custom } = {}) {
  const { base, key } = cfg(kind, custom);
  const res = await fetch(`${base}/api/v3${pathname}`, {
    method, headers: { 'X-Api-Key': key, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000)
  });
  if (!res.ok) throw new Error(`${kind} ${res.status}: ${await res.text()}`);
  const text = await res.text();
  return text ? JSON.parse(text) : {};
}

export async function test(kind, custom) {
  const status = await call(kind, '/system/status', { custom });
  return { ok: true, version: status.version, instance: status.instanceName };
}

export const qualityProfiles = (kind, custom) => call(kind, '/qualityprofile', { custom });
export const rootFolders = (kind, custom) => call(kind, '/rootfolder', { custom });
export const tags = (kind) => call(kind, '/tag');
export const diskSpace = (kind) => call(kind, '/diskspace');
export const queue = (kind) => call(kind, '/queue?pageSize=50&includeUnknownMovieItems=true&includeMovie=true');

// One Sonarr series with per-season statistics (webhook completeness check).
export const sonarrSeries = (id) => call('sonarr', `/series/${encodeURIComponent(id)}`);

// ---------------------------------------------------------------------------
// What is in Radarr / Sonarr ("Requested" badges, Open in Radarr/Sonarr, …)
// ---------------------------------------------------------------------------
// A failed fetch used to be CACHED as an empty catalogue for 30 minutes: one
// Radarr/Sonarr restart and every title looked un-requested for half an hour
// (audit S8). Now a failure is never cached:
//   * the last good catalogue keeps being served;
//   * a new attempt is made at most once a minute (so a dead arr does not slow
//     every page down with 10-second timeouts);
//   * concurrent callers share one fetch.
// "Not configured" is not an outage: it quietly answers empty, as before.
const EMPTY_CATALOG = Object.freeze({ set: [], titles: {}, slugs: {} });
const RETRY_AFTER_MS = 60 * 1000;
const catalogState = { radarr: { good: null, failAt: 0, inFlight: null, warned: false }, sonarr: { good: null, failAt: 0, inFlight: null, warned: false } };

async function buildCatalog(kind) {
  if (kind === 'radarr') {
    const movies = await call('radarr', '/movie');
    if (!Array.isArray(movies)) throw new Error('radarr: unexpected /movie answer');
    const set = new Set();
    const titles = new Map();
    const slugs = {};
    for (const m of movies) {
      if (m.tmdbId) set.add(String(m.tmdbId));
      if (m.tmdbId && m.titleSlug) slugs[String(m.tmdbId)] = String(m.titleSlug);
      if (m.title) titles.set(m.title.toLowerCase().replace(/[^a-z0-9]/g, ''), m.id);
    }
    return { set: Array.from(set), titles: Object.fromEntries(titles), slugs };
  }
  const series = await call('sonarr', '/series');
  if (!Array.isArray(series)) throw new Error('sonarr: unexpected /series answer');
  const set = new Set();
  const titles = new Map();
  // Keyed 'tvdb:<id>' / 'tmdb:<id>' — the two id spaces overlap.
  const slugs = {};
  for (const sr of series) {
    if (sr.tvdbId) set.add(String(sr.tvdbId));
    if (sr.tmdbId) set.add(String(sr.tmdbId));
    if (sr.titleSlug && sr.tvdbId) slugs['tvdb:' + sr.tvdbId] = String(sr.titleSlug);
    if (sr.titleSlug && sr.tmdbId) slugs['tmdb:' + sr.tmdbId] = String(sr.titleSlug);
    if (sr.title) titles.set(sr.title.toLowerCase().replace(/[^a-z0-9]/g, ''), sr.id);
  }
  return { set: Array.from(set), titles: Object.fromEntries(titles), slugs };
}

export async function monitoredCatalog(kind, force = false) {
  const st = catalogState[kind];
  if (!st) return EMPTY_CATALOG;
  const svc = load().services?.[kind] || {};
  if (!svc.url || !svc.apikey) return EMPTY_CATALOG;
  // Inside the retry pause after a failure: last good answer, no new attempt.
  if (!force && st.failAt && Date.now() - st.failAt < RETRY_AFTER_MS) return st.good || EMPTY_CATALOG;
  if (st.inFlight) return st.inFlight;
  st.inFlight = (async () => {
    try {
      const value = await cached(`arr:monitored:${kind}`, TTL_HOUR / 2, () => buildCatalog(kind), force);
      st.good = value; st.failAt = 0;
      if (st.warned) { console.log(`[arr] ${kind} catalogue is back (${value.set?.length || 0} ids)`); st.warned = false; }
      return value;
    } catch (e) {
      st.failAt = Date.now();
      if (!st.warned) {
        console.warn(`[arr] ${kind} catalogue fetch failed — keeping the last good one (${st.good ? st.good.set.length + ' ids' : 'none yet'}), retrying in 60 s: ${e.message}`);
        st.warned = true;
      }
      return st.good || EMPTY_CATALOG;
    } finally { st.inFlight = null; }
  })();
  return st.inFlight;
}

export async function monitoredSet(kind, force = false) {
  const cat = await monitoredCatalog(kind, force);
  return new Set(cat?.set || []);
}

export async function isMonitored(kind, query = {}) {
  const tmdbId = query.tmdbId ? String(query.tmdbId) : (query.id ? String(query.id) : null);
  const tvdbId = query.tvdbId ? String(query.tvdbId) : null;
  const titleNorm = query.title ? String(query.title).toLowerCase().replace(/[^a-z0-9]/g, '') : null;

  try {
    const cat = await monitoredCatalog(kind);
    const idSet = new Set(cat?.set || []);
    if (tmdbId && idSet.has(tmdbId)) return true;
    if (tvdbId && idSet.has(tvdbId)) return true;
    if (titleNorm && cat?.titles && cat.titles[titleNorm]) return true;
    return false;
  } catch {
    return false;
  }
}

// Link to the title's page in the Radarr / Sonarr web UI, or null when it is
// not in there. Matched by id only (never by title — a wrong page is worse
// than no button). Uses the configured service URL, so it opens wherever that
// address is reachable (normally the home network).
export async function webUrl(kind, { tmdbId, tvdbId } = {}) {
  try {
    const { base } = cfg(kind);
    if (!/^https?:\/\//i.test(base)) return null;
    let cat = await monitoredCatalog(kind);
    // A catalog cached before slugs were recorded (restored from the cache
    // snapshot after an update): rebuild it once.
    if (cat && cat.set?.length && !cat.slugs) cat = await monitoredCatalog(kind, true);
    const slugs = cat?.slugs || {};
    let slug = null;
    if (kind === 'radarr') slug = tmdbId ? slugs[String(tmdbId)] : null;
    else slug = (tvdbId && slugs['tvdb:' + tvdbId]) || (tmdbId && slugs['tmdb:' + tmdbId]) || null;
    if (!slug) return null;
    return `${base}/${kind === 'radarr' ? 'movie' : 'series'}/${encodeURIComponent(slug)}`;
  } catch { return null; }
}

// The seasons of every series in Sonarr: { 'tmdb:1': { 2: [monitored, files, episodes] } }.
// null when Sonarr is not set up.
export async function seasonCatalog() {
  const svc = load().services?.sonarr || {};
  if (!svc.url || !svc.apikey) return null;
  return cached('arr:seasons', TTL_HOUR / 4, async () => {
    const list = await call('sonarr', '/series'), out = {};
    if (!Array.isArray(list)) throw new Error('sonarr: unexpected /series answer');
    for (const s of list) {
      const x = Object.fromEntries((s.seasons || []).map((n) => [n.seasonNumber, [!!n.monitored, Number(n.statistics?.episodeFileCount) || 0, Number(n.statistics?.totalEpisodeCount) || 0]]));
      if (s.tmdbId) out['tmdb:' + s.tmdbId] = x; if (s.tvdbId) out['tvdb:' + s.tvdbId] = x;
    }
    return out;
  });
}

export function invalidateCatalog(kind) {
  if (kind !== 'radarr') del('arr:seasons');
  if (kind) {
    del(`arr:monitored:${kind}`);
  } else {
    del('arr:monitored:radarr');
    del('arr:monitored:sonarr');
  }
  delPrefix('collections:');
}

export function lookup(kind, tmdbId, extra = {}) {
  if (kind === 'radarr') return call('radarr', `/movie/lookup/tmdb?tmdbId=${tmdbId}`);
  let term = null;
  if (tmdbId) {
    const str = String(tmdbId).trim();
    if (str.startsWith('tvdb:') || str.startsWith('tmdb:') || str.startsWith('imdb:')) {
      term = str;
    } else {
      term = `tmdb:${str}`;
    }
  } else if (extra.tvdbId) {
    term = `tvdb:${extra.tvdbId}`;
  } else if (extra.term || extra.title) {
    term = extra.term || extra.title;
  }
  if (!term) throw new Error('Series lookup needs tmdbId or tvdbId');
  return call('sonarr', `/series/lookup?term=${encodeURIComponent(term)}`);
}

// ---------------------------------------------------------------------------
// Request options supplied by a browser
// ---------------------------------------------------------------------------
// Every user may choose a quality profile, root folder and tags when requesting
// (that is intended). But the values were stored and replayed exactly as sent:
// a root folder or tag could be any text at all — including markup, which the
// Requests tab then rendered into the admin's page — and a profile id or path
// that Radarr/Sonarr does not have only failed later, at approval time.
//
// This keeps the choice and drops anything the arr instance does not actually
// offer. Unknown values fall back to "use the default" (null / '' / []).
function cleanTagLabel(label) {
  if (typeof label !== 'string') return '';
  // Radarr/Sonarr tag labels are lowercase letters, digits and hyphens.
  return label.trim().toLowerCase().replace(/[\s_]+/g, '-').replace(/[^a-z0-9-]/g, '').replace(/^-+|-+$/g, '').slice(0, 32);
}

export async function sanitizeOptions(kind, input = {}) {
  const src = (input && typeof input === 'object') ? input : {};
  const [profiles, roots, tagList] = await Promise.all([
    qualityProfiles(kind).catch(() => null),
    rootFolders(kind).catch(() => null),
    tags(kind).catch(() => null)
  ]);
  const out = { qualityProfileId: null, rootFolder: '', tags: [], newTags: [] };

  const pid = Number(src.qualityProfileId);
  if (Array.isArray(profiles) && Number.isInteger(pid) && profiles.some((p) => p.id === pid)) out.qualityProfileId = pid;

  if (Array.isArray(roots) && typeof src.rootFolder === 'string' && roots.some((f) => f.path === src.rootFolder)) out.rootFolder = src.rootFolder;

  if (Array.isArray(tagList) && Array.isArray(src.tags)) {
    const known = new Set(tagList.map((t) => t.id));
    out.tags = [...new Set(src.tags.map(Number).filter((n) => known.has(n)))];
  }

  if (Array.isArray(src.newTags)) out.newTags = [...new Set(src.newTags.map(cleanTagLabel).filter(Boolean))].slice(0, 5);

  return out;
}

export async function ensureTag(kind, label) {
  const existing = await tags(kind);
  const found = (existing || []).find((t) => t.label.toLowerCase() === String(label).toLowerCase());
  if (found) return found.id;
  const created = await call(kind, '/tag', { method: 'POST', body: { label } });
  return created.id;
}

// The series in Sonarr's library for a lookup result, or null.
async function existingSeries(item) {
  if (item.tvdbId) {
    try {
      const found = await call('sonarr', `/series?tvdbId=${encodeURIComponent(item.tvdbId)}`);
      const s = Array.isArray(found) ? found.find((x) => Number(x.tvdbId) === Number(item.tvdbId)) : null;
      if (s) return s;
    } catch { /* older Sonarr without the filter: fall through */ }
  }
  // The lookup itself carries the library id when the series is already added.
  if (Number(item.id) > 0) {
    try { return await call('sonarr', `/series/${Number(item.id)}`); } catch { return null; }
  }
  return null;
}

// Monitor the requested seasons of a series Sonarr already has, and search for
// them. Seasons already monitored are left alone; nothing is switched off.
// requested [] = every season except specials. If nothing new is asked for, it
// throws Sonarr's own "already been added" wording, so callers keep treating
// it as "already tracked" exactly as before.
async function addSeasonsToExisting(series, requested) {
  const want = Array.isArray(requested) && requested.length
    ? new Set(requested.map(Number))
    : new Set((series.seasons || []).filter((s) => s.seasonNumber > 0).map((s) => s.seasonNumber));
  const turnOn = (series.seasons || []).filter((s) => want.has(Number(s.seasonNumber)) && !s.monitored).map((s) => s.seasonNumber);
  if (!turnOn.length) throw new Error('This series has already been added (the requested seasons are already monitored).');
  const on = new Set(turnOn);
  const updated = {
    ...series,
    monitored: true,
    seasons: (series.seasons || []).map((s) => (on.has(s.seasonNumber) ? { ...s, monitored: true } : s))
  };
  const saved = await call('sonarr', `/series/${series.id}`, { method: 'PUT', body: updated });
  for (const n of turnOn) {
    try { await call('sonarr', '/command', { method: 'POST', body: { name: 'SeasonSearch', seriesId: series.id, seasonNumber: n } }); }
    catch (e) { console.warn(`[arr] Sonarr search for "${series.title}" season ${n} failed: ${e.message}`); }
  }
  console.log(`[arr] "${series.title}" was already in Sonarr — now also monitoring season(s) ${turnOn.join(', ')}`);
  return { ...saved, id: series.id, title: series.title, existingSeries: true, seasonsAdded: turnOn };
}

export async function add(kind, tmdbId, opts = {}) {
  const { s } = cfg(kind);
  const looked = await lookup(kind, tmdbId ?? opts.tmdbId ?? null, opts);
  const item = Array.isArray(looked) ? looked[0] : looked;
  if (!item) throw new Error('Title not found in ' + kind);
  const rootFolderPath = opts.rootFolder || s.rootFolder || (await rootFolders(kind))[0]?.path;
  const common = {
    qualityProfileId: opts.qualityProfileId || s.qualityProfileId || 1,
    rootFolderPath,
    monitored: true,
    tags: Array.isArray(opts.tags) ? opts.tags : [],
    addOptions: {
      searchForMovie: kind === 'radarr',
      searchForMissingEpisodes: kind === 'sonarr'
    }
  };

  let res;
  if (kind === 'radarr') {
    res = await call('radarr', '/movie', { method: 'POST', body: { ...item, ...common, minimumAvailability: 'released' } });
  } else {
    // Already in Sonarr? Then POST /series would only answer "already been
    // added" and the newly requested seasons were never monitored or searched
    // (audit S9). Turn them on in the existing series instead.
    const existing = await existingSeries(item);
    if (existing) {
      const out = await addSeasonsToExisting(existing, opts.seasons);
      try { invalidateCatalog(kind); } catch {}
      return out;
    }
    // Sonarr per-season monitoring selection
    let seasonsPayload = item.seasons || [];
    if (Array.isArray(opts.seasons) && opts.seasons.length > 0) {
      const chosenSet = new Set(opts.seasons.map(Number));
      seasonsPayload = seasonsPayload.map(sn => ({
        ...sn,
        monitored: chosenSet.has(Number(sn.seasonNumber))
      }));
    }

    res = await call('sonarr', '/series', {
      method: 'POST',
      body: {
        ...item,
        ...common,
        seasons: seasonsPayload,
        languageProfileId: 1,
        seasonFolder: true
      }
    });
  }

  try { invalidateCatalog(kind); } catch {}
  return res;
}

// The files Radarr / Sonarr count as theirs, as "name|size": folders can have
// another name inside each container, so a path cannot be compared.
const fileId = (path, size) => `${String(path || '').split(/[\\/]/).pop()}|${Number(size) || 0}`;
export const radarrFiles = () => cached('arr:files:radarr', 600000, async () => (await call('radarr', '/movie')).filter((m) => m.movieFile).map((m) => fileId(m.movieFile.relativePath || m.movieFile.path, m.movieFile.size)));
export async function sonarrFiles(tmdbId, title) {
  const plain = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const all = await cached('arr:files:series', 600000, async () => (await call('sonarr', '/series')).map((s) => ({ id: s.id, tmdbId: Number(s.tmdbId) || 0, title: plain(s.title) })));
  const s = all.find((x) => tmdbId && x.tmdbId === Number(tmdbId)) || all.find((x) => x.title === plain(title));
  return s ? cached(`arr:files:series:${s.id}`, 600000, async () => (await call('sonarr', `/episodefile?seriesId=${s.id}`)).map((f) => fileId(f.relativePath || f.path, f.size))) : [];
}

export default { seasonCatalog, radarrFiles, sonarrFiles, fileId, sonarrSeries, existingSeries, test, qualityProfiles, rootFolders, tags, diskSpace, sanitizeOptions, ensureTag, queue, lookup, add, monitoredCatalog, monitoredSet, isMonitored, webUrl, invalidateCatalog };


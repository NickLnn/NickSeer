// Plex — taste signal + library ownership + library detail (counts + matched %)
// + custom server/section filtering and force-scan trigger.
import { load } from '../config.js';
import { cached, del, delPrefix } from '../lib/cache.js';

function cfg(custom = {}) {
  if (custom.url && custom.token) return { base: custom.url.replace(/\/+$/, ''), token: custom.token };
  if (custom.url) return { base: custom.url.replace(/\/+$/, ''), token: load().services?.plex?.token || '' };
  const { services } = load();
  const s = services.plex;
  if (!s || !s.url || !s.token) throw new Error('plex not configured');
  return { base: s.url.replace(/\/+$/, ''), token: s.token };
}

async function call(pathname, params = {}, custom = {}, timeoutMs = 8000) {
  const { base, token } = cfg(custom);
  const url = new URL(base + pathname);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  // Header, not ?X-Plex-Token= — addresses end up in logs (audit S15).
  const res = await fetch(url, { headers: { Accept: 'application/json', 'X-Plex-Token': token }, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`plex ${res.status}: ${await res.text()}`);
  return res.json();
}

export async function test(custom = {}) {
  const data = await call('/', {}, custom);
  const mc = data?.MediaContainer || {};
  return { ok: true, server: mc.friendlyName || 'Plex Server', version: mc.version };
}

export const sections = (custom = {}) => call('/library/sections', {}, custom);

export async function testWithSections(custom = {}) {
  const [testRes, secRes] = await Promise.all([
    test(custom),
    sections(custom).catch(() => ({ MediaContainer: { Directory: [] } }))
  ]);
  const rawDirs = secRes?.MediaContainer?.Directory || [];
  const validSections = rawDirs
    .filter(d => ['movie', 'show'].includes(d.type))
    .map(d => ({
      key: String(d.key),
      title: d.title,
      type: d.type
    }));
  return {
    ok: true,
    server: testRes.server,
    version: testRes.version,
    sections: validSections
  };
}

// This lists what EVERYONE on the server watched. Pass `accountId` (from
// accountIdFor) for one person. Plex only lists finished plays here.
export async function history(limit = 300, accountId = null) {
  const params = { sort: 'viewedAt:desc', 'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': limit };
  if (accountId != null) params.accountID = accountId;
  const data = await call('/status/sessions/history/all', params, {}, 15000);
  const keyOf = (k) => /(\d+)$/.exec(String(k || ''))?.[1] || null;
  return (data?.MediaContainer?.Metadata || [])
    // Checked again here: a server that ignored the filter would mix people.
    .filter((m) => accountId == null || String(m.accountID) === String(accountId))
    .map((m) => ({ title: m.title || m.grandparentTitle, type: m.type === 'episode' ? 'show' : m.type, grandparentTitle: m.grandparentTitle, year: m.year || Number(String(m.originallyAvailableAt || '').slice(0, 4)) || undefined, viewedAt: m.viewedAt, date: m.viewedAt, guid: m.guid, ratingKey: m.ratingKey, showKey: keyOf(m.grandparentKey), userId: m.accountID }));
}

// The same list for adding up: every finished play, with season and episode.
export async function plays(accountId = null) {
  const params = { sort: 'viewedAt:desc', 'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': 50000 };
  if (accountId != null) params.accountID = accountId;
  const keyOf = (k) => /(\d+)$/.exec(String(k || ''))?.[1] || '';
  return ((await call('/status/sessions/history/all', params, {}, SECTION_TIMEOUT_MS))?.MediaContainer?.Metadata || [])
    .filter((m) => (m.type === 'movie' || m.type === 'episode') && (accountId == null || String(m.accountID) === String(accountId)))
    .map((m) => ({
      from: 'plex', ep: m.type === 'episode', at: Number(m.viewedAt) || 0, key: String(m.ratingKey || keyOf(m.key)), showKey: keyOf(m.grandparentKey),
      title: m.title || '', show: m.grandparentTitle || '', year: Number(String(m.originallyAvailableAt || m.year || '').slice(0, 4)) || 0,
      season: Number(m.parentIndex) || 0, episode: Number(m.index) || 0, who: String(m.accountID ?? ''), seconds: 0, percent: 100, done: true
    }));
}
export const accounts = async () => ((await call('/accounts'))?.MediaContainer?.Account || []).map((a) => ({ id: String(a.id), name: String(a.name || '') }));

// The libraries chosen in Settings.
async function chosenSections() {
  const only = load().services.plex?.selectedLibraries;
  return ((await sections())?.MediaContainer?.Directory || []).filter((s) => ['movie', 'show'].includes(s.type)
    && (!Array.isArray(only) || !only.length || only.includes(String(s.key)) || only.includes(s.title)));
}
// Every film, series and episode with what its files are. Paths are kept only
// where one title has several files; the Library page shows them to admins.
const fileOf = (it) => {
  const media = it.Media || [], sizes = media.map((m) => (m.Part || []).reduce((a, p) => a + (Number(p.size) || 0), 0)), size = sizes.reduce((a, n) => a + n, 0), best = [...media].sort((a, b) => (Number(b.height) || 0) - (Number(a.height) || 0))[0] || {};
  return {
    key: String(it.ratingKey), title: it.title || '', year: Number(it.year) || 0, addedAt: Number(it.addedAt) || 0,
    marked: Number(it.viewCount) || 0, markedAt: Number(it.lastViewedAt) || 0, minutes: Math.round((Number(it.duration) || Number(best.duration) || 0) / 60000),
    // spare: what the smaller copies take, where there is more than one
    size, spare: size - Math.max(0, ...sizes), versions: media.length,
    res: String(best.videoResolution || ''), codec: String(best.videoCodec || ''), bitrate: Number(best.bitrate) || 0,
    ...(media.length > 1 ? { copies: media.map((m, i) => ({ res: String(m.videoResolution || ''), codec: String(m.videoCodec || ''), bitrate: Number(m.bitrate) || 0, size: sizes[i], paths: (m.Part || []).map((p) => String(p.file || '')).filter(Boolean) })).sort((a, b) => b.size - a.size) } : {})
  };
};
export async function allFiles() {
  const out = { sections: [], movies: [], shows: [], episodes: [] };
  await Promise.all((await chosenSections()).map(async (s) => {
    const at = `/library/sections/${s.key}/all`, items = async (p) => (await call(at, p, {}, SECTION_TIMEOUT_MS))?.MediaContainer?.Metadata || [];
    out.sections.push({ key: String(s.key), title: s.title, type: s.type });
    const tags = (it) => ({ section: s.title, genres: (it.Genre || []).map((g) => g.tag).filter(Boolean) });
    if (s.type === 'movie') { for (const it of await items({})) out.movies.push({ ...fileOf(it), ...tags(it) }); return; }
    const [shows, eps] = await Promise.all([items({ type: 2 }), items({ type: 4 })]);
    for (const it of shows) out.shows.push({ key: String(it.ratingKey), title: it.title || '', year: Number(it.year) || 0, ...tags(it) });
    for (const it of eps) out.episodes.push({ ...fileOf(it), showKey: String(it.grandparentRatingKey || ''), season: Number(it.parentIndex) || 0, episode: Number(it.index) || 0 });
  }));
  out.sections.sort((a, b) => a.title.localeCompare(b.title));
  return out;
}
// Which seasons of every series are there: { showKey: { 1: 10, 2: 8 } }. One answer
// per library, so "Missing seasons" does not ask Plex series by series. In this list
// Plex leaves the number of episodes out: a season that is listed then counts as 1.
// seasonCounts() has the exact numbers of one series.
export const allSeasons = (force) => cached('plex:seasons', 30 * 60 * 1000, async () => {
  const out = {};
  await Promise.all((await chosenSections()).filter((s) => s.type === 'show').map(async (s) => {
    for (const it of (await call(`/library/sections/${s.key}/all`, { type: 3 }, {}, SECTION_TIMEOUT_MS))?.MediaContainer?.Metadata || []) {
      const show = String(it.parentRatingKey || ''), n = Number(it.index) || 0;
      if (show && n > 0) (out[show] ||= {})[n] = Number(it.leafCount) || 1;
    }
  }));
  return out;
}, force);
// Every episode of the chosen libraries. With somebody's own key: only what they can
// open, and `seen` is their own mark. Without: `seen` is false for all, because the
// marks of NickSeer's own key are the owner's and nobody else's.
export async function episodes(token) {
  const { base } = cfg(), ask = async (p) => {
    const res = await fetch(base + p, { headers: { Accept: 'application/json', 'X-Plex-Token': token || cfg().token }, signal: AbortSignal.timeout(SECTION_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`plex ${res.status}`);
    return (await res.json())?.MediaContainer || {};
  };
  const mine = new Set(((await ask('/library/sections')).Directory || []).map((s) => String(s.key))), out = [];
  await Promise.all((await chosenSections()).filter((s) => s.type === 'show' && mine.has(String(s.key))).map(async (s) => {
    for (const e of (await ask(`/library/sections/${encodeURIComponent(s.key)}/all?type=4`)).Metadata || []) out.push({ key: String(e.ratingKey), showKey: String(e.grandparentRatingKey || ''), seasonKey: String(e.parentRatingKey || ''), show: e.grandparentTitle || '', season: Number(e.parentIndex) || 0, episode: Number(e.index) || 0, added: Number(e.addedAt) || 0, seen: !!token && Number(e.viewCount) > 0 });
  }));
  return out;
}
// The page of a title in Plex.
export const linkOf = (entry, key = entry?.ratingKey) => (!key ? null : entry?.machineIdentifier ? `https://app.plex.tv/desktop/#!/server/${entry.machineIdentifier}/details?key=%2Flibrary%2Fmetadata%2F${key}` : `${cfg().base}/web/index.html#!/details?key=%2Flibrary%2Fmetadata%2F${key}`);
// Episodes added since a moment (seconds), newest first. One small answer per library.
export async function newEpisodes(since) {
  const lists = await Promise.all((await chosenSections()).filter((s) => s.type === 'show').map(async (s) =>
    (await call(`/library/sections/${s.key}/all`, { type: 4, sort: 'addedAt:desc', 'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': 1000 }, {}, 15000))?.MediaContainer?.Metadata || []));
  return lists.flat().map((it) => ({ key: String(it.ratingKey), showKey: String(it.grandparentRatingKey || ''), show: it.grandparentTitle || '', title: it.title || '', season: Number(it.parentIndex) || 0, episode: Number(it.index) || 0, addedAt: Number(it.addedAt) || 0 }))
    .filter((e) => e.addedAt > since && e.season > 0 && e.episode > 0);
}

// What Plex itself has marked as watched for the person this key belongs to,
// and every title they can open. Knows more than any history: things watched
// before Tautulli existed, and things ticked off by hand.
export async function marksFor(token) {
  const { base } = cfg();
  const ask = async (p) => {
    const res = await fetch(base + p, { headers: { Accept: 'application/json', 'X-Plex-Token': token }, signal: AbortSignal.timeout(SECTION_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`plex ${res.status}`);
    return (await res.json())?.MediaContainer || {};
  };
  const visible = new Set(), watched = [];
  for (const sec of (await ask('/library/sections')).Directory || []) {
    if (!['movie', 'show'].includes(sec.type)) continue;
    for (const m of (await ask(`/library/sections/${encodeURIComponent(sec.key)}/all`)).Metadata || []) {
      visible.add(String(m.ratingKey));
      const done = Number(m.type === 'show' ? m.viewedLeafCount : m.viewCount) || 0;
      if (!done && !m.viewOffset) continue;
      watched.push({ media: m.type === 'show' ? 'tv' : 'movie', title: m.title, year: Number(m.year) || 0, key: String(m.ratingKey), done, rating: Number(m.userRating) || 0 });
    }
  }
  return { visible, watched };
}
export const ownerToken = () => cfg().token;

// The number Plex uses for a person in its history, or null if unknown.
// Friends keep their plex.tv number; the server's owner is always number 1.
export function pickAccount(accounts, { plexId, name }) {
  const lower = String(name || '').trim().toLowerCase();
  const byName = lower ? accounts.find((a) => String(a.name || '').trim().toLowerCase() === lower) : null;
  if (plexId) {
    if (accounts.some((a) => String(a.id) === String(plexId))) return Number(plexId);
    return byName && Number(byName.id) === 1 ? 1 : null;
  }
  return byName ? Number(byName.id) : null;
}
export async function accountIdFor(who) {
  return pickAccount((await call('/accounts'))?.MediaContainer?.Account || [], who);
}

export function normalizeTitle(t) {
  return String(t || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

export function cleanTitle(t) {
  let s = String(t || '').toLowerCase();
  s = s.replace(/episode\s+[ivxlcdm\d]+/gi, '');
  s = s.replace(/part\s+[ivxlcdm\d]+/gi, '');
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
}

function extractIdsFromItem(it) {
  let tmdbId = null;
  let imdbId = null;
  let tvdbId = null;

  for (const g of (it.Guid || [])) {
    const id = String(g.id || '');
    if (id.startsWith('tmdb://') && !tmdbId) tmdbId = id.slice(7).split('?')[0];
    else if (id.startsWith('imdb://') && !imdbId) imdbId = id.slice(7).split('?')[0];
    else if (id.startsWith('tvdb://') && !tvdbId) tvdbId = id.slice(7).split('?')[0];
  }

  const p = String(it.guid || '');
  if (!tmdbId) {
    const m = p.match(/themoviedb:\/\/(\d+)/) || p.match(/tmdb:\/\/(\d+)/);
    if (m) tmdbId = m[1];
  }
  if (!imdbId) {
    const m = p.match(/imdb:\/\/([a-zA-Z0-9]+)/) || p.match(/com\.plexapp\.agents\.imdb:\/\/(tt\d+)/);
    if (m) imdbId = m[1];
  }
  if (!tvdbId) {
    const m = p.match(/tvdb:\/\/(\d+)/) || p.match(/thetvdb:\/\/(\d+)/) || p.match(/com\.plexapp\.agents\.thetvdb:\/\/(\d+)/);
    if (m) tvdbId = m[1];
  }

  return { tmdbId, imdbId, tvdbId };
}

// Full scan — both the ownership map AND per-section detail with matched counts.
async function scan() {
  const map = {};
  const sectionsOut = [];
  let server = 'Plex';
  let machineIdentifier = '';
  const { services } = load();
  const selectedLibs = services.plex?.selectedLibraries;

  // No try/catch around this on purpose. It used to swallow every error and
  // return whatever had been built so far — an empty or half-filled map — which
  // the caller then cached as "the library" for 24 hours. A scan that cannot
  // finish must THROW so scanCached() can keep the last complete one.
  {
    const root = await call('/');
    server = root?.MediaContainer?.friendlyName || 'Plex';
    machineIdentifier = root?.MediaContainer?.machineIdentifier || '';
    const secs = (await sections())?.MediaContainer?.Directory || [];

    for (const sec of secs) {
      if (!['movie', 'show'].includes(sec.type)) continue;

      // If user selected specific libraries in Settings, filter to only those
      if (Array.isArray(selectedLibs) && selectedLibs.length > 0) {
        const isSelected = selectedLibs.includes(String(sec.key)) || selectedLibs.includes(sec.title);
        if (!isSelected) continue;
      }

      // The whole section in one response; 8s was too tight for a large library
      // and a timeout here now fails the scan rather than dropping the section.
      const all = await call(`/library/sections/${sec.key}/all`, { includeGuids: 1 }, {}, SECTION_TIMEOUT_MS);
      const items = all?.MediaContainer?.Metadata || [];
      let matched = 0, episodes = 0;

      for (const it of items) {
        const { tmdbId, imdbId, tvdbId } = extractIdsFromItem(it);
        const itemType = it.type === 'show' ? 'show' : 'movie';
        const typePrefix = it.type === 'show' ? 'tv:' : 'movie:';

        let itemYear = it.year ? String(it.year) : null;
        if (!itemYear && it.originallyAvailableAt) {
          itemYear = String(it.originallyAvailableAt).slice(0, 4);
        }
        if (!itemYear && Array.isArray(it.Media)) {
          for (const m of it.Media) {
            for (const p of (m.Part || [])) {
              const match = (p.file || '').match(/[\(\.\[\s](19\d\d|20\d\d)[\)\.\]\s]/);
              if (match) { itemYear = match[1]; break; }
            }
            if (itemYear) break;
          }
        }

        const entry = {
          ratingKey: it.ratingKey,
          key: it.key,
          guid: it.guid,
          type: itemType,
          title: it.title,
          year: itemYear,
          leafCount: Number(it.leafCount || 0),
          childCount: Number(it.childCount || 0),
          server,
          machineIdentifier,
          section: sec.title,
          collections: (it.Collection || []).map(c => c.tag).filter(Boolean),
          genres: (it.Genre || []).map(g => g.tag).filter(Boolean),
          score: Number(it.audienceRating || it.rating || 0)
        };

        let hasAnyMatch = false;

        if (tmdbId) {
          hasAnyMatch = true;
          // Typed only. A bare `<tmdbId>` key used to be written too, shared by
          // movies and TV — TMDB numbers overlap between the two, so owning a
          // movie marked an unrelated series "In library" (audit S10).
          map[typePrefix + tmdbId] = entry;
        }

        if (imdbId) {
          hasAnyMatch = true;
          map['imdb:' + imdbId] = entry;
        }

        if (tvdbId) {
          hasAnyMatch = true;
          map['tvdb:' + tvdbId] = entry;
        }

        const rawTitles = [it.title, it.originalTitle].filter(Boolean);
        for (const t of rawTitles) {
          const norm = normalizeTitle(t);
          const clean = cleanTitle(t);
          const variants = [...new Set([norm, clean].filter(Boolean))];

          for (const v of variants) {
            hasAnyMatch = true;
            // Typed only (the untyped `title:<name>` keys matched a movie
            // against a series of the same name).
            map[`title:${typePrefix}${v}`] = entry;
            if (itemYear) map[`title:${typePrefix}${v}:${itemYear}`] = entry;
          }
        }

        if (hasAnyMatch) matched++;
        if (it.type === 'show') episodes += Number(it.leafCount || 0);
      }
      sectionsOut.push({
        key: sec.key,
        title: sec.title,
        type: sec.type,
        total: items.length,
        matched,
        episodes,
        percent: items.length ? Math.round((matched / items.length) * 100) : 0
      });
    }
  }
  return { map, detail: { server, sections: sectionsOut, scannedAt: Date.now() } };
}

// Is this title in the Plex library? Returns the library entry or false.
// Same rules everywhere (cards, the detail sheet, collections, Requestrr):
//   1. TMDB id of the SAME kind (movie:<id> / tv:<id>);
//   2. IMDb id (unique across kinds);
//   3. TVDB id — series only;
//   4. title of the same kind with the same year (±1, release dates differ
//      between countries);
//   5. title of the same kind with no year — ONLY when one side has no year
//      to compare. It used to apply always, so owning "IT" (1990) marked
//      "IT" (2017) as "In library" and it could not be requested (audit S10).
export function isMediaInLibrary(map, query = {}) {
  if (!map || typeof map !== 'object') return false;
  const id = query.id != null ? String(query.id) : null;
  const media = query.media === 'tv' || query.media === 'show' ? 'tv' : 'movie';
  const typePrefix = media === 'tv' ? 'tv:' : 'movie:';

  if (id && map[typePrefix + id]) return map[typePrefix + id];

  const imdbId = query.imdbId || query.imdb_id;
  if (imdbId && map['imdb:' + imdbId]) return map['imdb:' + imdbId];

  const tvdbId = query.tvdbId || query.tvdb_id;
  if (media === 'tv' && tvdbId && map['tvdb:' + tvdbId]) return map['tvdb:' + tvdbId];

  const y = String(query.year || query.releaseDate || query.firstAirDate || query.release_date || query.first_air_date || '').slice(0, 4);
  const numY = /^\d{4}$/.test(y) ? Number(y) : null;
  const titles = [query.title, query.name, query.originalTitle, query.original_title].filter(Boolean);
  for (const t of titles) {
    const variants = [...new Set([normalizeTitle(t), cleanTitle(t)].filter(Boolean))];
    for (const v of variants) {
      if (numY) {
        for (const yy of [numY, numY - 1, numY + 1]) {
          const hit = map[`title:${typePrefix}${v}:${yy}`];
          if (hit) return hit;
        }
      }
      const any = map[`title:${typePrefix}${v}`];
      if (any && (!numY || !/^\d{4}$/.test(String(any.year || '')))) return any;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// LIBRARY FILE DETAILS — what the title modal's "In Library" button shows.
// A single-item /library/metadata/{key} fetch includes every Media version,
// its Part (file) and all Streams (video / audio / subtitle). List endpoints
// such as /allLeaves do NOT include Streams, so a show returns a per-episode
// overview and each episode is fetched on demand for its tracks.
// Only the file's basename is ever returned — never the NAS path.
// ---------------------------------------------------------------------------
const n0 = (v) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const base = (f) => String(f || '').split(/[\\/]/).pop();
const IMAGE_SUBS = new Set(['pgs', 'hdmv_pgs_subtitle', 'vobsub', 'dvd_subtitle', 'dvdsub', 'dvb_subtitle']);
function dynamicRange(v) {
  if (!v) return '';
  if (v.DOVIPresent || /dolby ?vision|dovi/i.test(v.displayTitle || '')) return v.colorTrc === 'smpte2084' || /hdr10/i.test(v.displayTitle || '') ? 'Dolby Vision · HDR10' : 'Dolby Vision';
  if (v.colorTrc === 'smpte2084') return /hdr10\+/i.test(v.displayTitle || '') ? 'HDR10+' : 'HDR10';
  if (v.colorTrc === 'arib-std-b67') return 'HLG';
  return 'SDR';
}
function streamsOf(media) {
  const all = (media.Part || []).flatMap((p) => p.Stream || []);
  const video = all.filter((s) => s.streamType === 1).map((s) => ({
    codec: String(s.codec || '').toUpperCase(), title: s.extendedDisplayTitle || s.displayTitle || '',
    profile: s.profile || '', level: s.level || '', width: n0(s.width), height: n0(s.height),
    bitrate: n0(s.bitrate), bitDepth: n0(s.bitDepth), fps: s.frameRate ? String(s.frameRate) : '',
    dynamicRange: dynamicRange(s), doviProfile: s.DOVIProfile || '', chroma: s.chromaSubsampling || '',
    scan: s.scanType || '', primaries: s.colorPrimaries || ''
  }));
  const audio = all.filter((s) => s.streamType === 2).map((s) => ({
    codec: String(s.codec || '').toUpperCase(), title: s.extendedDisplayTitle || s.displayTitle || '',
    language: s.language || s.languageTag || '', code: s.languageCode || '', channels: n0(s.channels),
    layout: s.audioChannelLayout || '', profile: s.profile || '', bitrate: n0(s.bitrate),
    sampleRate: n0(s.samplingRate), default: !!s.default, label: s.title || ''
  }));
  const subtitles = all.filter((s) => s.streamType === 3).map((s) => {
    const codec = String(s.codec || '').toLowerCase();
    return {
      codec: codec.toUpperCase(), title: s.extendedDisplayTitle || s.displayTitle || '',
      language: s.language || s.languageTag || 'Unknown', code: s.languageCode || '',
      label: s.title || '', forced: !!s.forced, default: !!s.default, hearingImpaired: !!s.hearingImpaired,
      // A stream with its own key is a sidecar file next to the video (.srt etc).
      external: !!s.key, image: IMAGE_SUBS.has(codec)
    };
  });
  return { video, audio, subtitles };
}
function versionOf(m) {
  const parts = (m.Part || []).map((p) => ({ file: base(p.file), size: n0(p.size), container: String(p.container || '').toUpperCase(), duration: n0(p.duration), optimized: !!p.optimizedForStreaming }));
  return {
    id: m.id, resolution: m.videoResolution || '', width: n0(m.width), height: n0(m.height),
    bitrate: n0(m.bitrate), container: String(m.container || '').toUpperCase(), duration: n0(m.duration),
    videoCodec: String(m.videoCodec || '').toUpperCase(), audioCodec: String(m.audioCodec || '').toUpperCase(),
    audioChannels: n0(m.audioChannels), fps: m.videoFrameRate || '', aspect: m.aspectRatio || '',
    edition: m.editionTitle || '', size: parts.reduce((a, p) => a + p.size, 0), parts, ...streamsOf(m)
  };
}
function itemMeta(it) {
  return {
    ratingKey: it.ratingKey, type: it.type, title: it.title, year: it.year || '',
    show: it.grandparentTitle || '', season: n0(it.parentIndex), episode: n0(it.index),
    edition: it.editionTitle || '', section: it.librarySectionTitle || '',
    addedAt: n0(it.addedAt), updatedAt: n0(it.updatedAt), lastViewedAt: n0(it.lastViewedAt),
    viewCount: n0(it.viewCount), duration: n0(it.duration), contentRating: it.contentRating || '', studio: it.studio || ''
  };
}

export async function itemFiles(ratingKey) {
  if (!/^\d+$/.test(String(ratingKey))) throw new Error('bad library key');
  const it = (await call(`/library/metadata/${ratingKey}`))?.MediaContainer?.Metadata?.[0];
  if (!it) throw new Error('not found in Plex');
  return mapItem(it);
}
export function mapItem(it) { return { ...itemMeta(it), versions: (it.Media || []).map(versionOf) }; }

// Episodes Plex has per season ({ 1: 10, 2: 4 }) — one light call (the season
// list), not every episode. Used by the request window's season status.
export async function seasonCounts(ratingKey) {
  if (!/^\d+$/.test(String(ratingKey))) throw new Error('bad library key');
  const kids = (await call(`/library/metadata/${ratingKey}/children`, {}, {}, 6000))?.MediaContainer?.Metadata || [];
  const out = {};
  for (const s of kids) { if (s.type === 'season' && Number(s.index) > 0) out[Number(s.index)] = Number(s.leafCount) || 0; }
  return out;
}
export async function showFiles(ratingKey) {
  if (!/^\d+$/.test(String(ratingKey))) throw new Error('bad library key');
  const [show, leaves] = await Promise.all([
    call(`/library/metadata/${ratingKey}`).then((d) => d?.MediaContainer?.Metadata?.[0]),
    call(`/library/metadata/${ratingKey}/allLeaves`).then((d) => d?.MediaContainer?.Metadata || [])
  ]);
  if (!show) throw new Error('not found in Plex');
  return mapShow(show, leaves);
}
export function mapShow(show, leaves) {
  const seasons = new Map();
  const tally = { size: 0, resolutions: {}, videoCodecs: {}, audioCodecs: {} };
  for (const ep of leaves) {
    const m = (ep.Media || [])[0] || {};
    const size = (ep.Media || []).flatMap((x) => x.Part || []).reduce((a, p) => a + n0(p.size), 0);
    const row = {
      ratingKey: ep.ratingKey, season: n0(ep.parentIndex), episode: n0(ep.index), title: ep.title || '',
      resolution: m.videoResolution || '', videoCodec: String(m.videoCodec || '').toUpperCase(),
      audioCodec: String(m.audioCodec || '').toUpperCase(), audioChannels: n0(m.audioChannels),
      container: String(m.container || '').toUpperCase(), bitrate: n0(m.bitrate), duration: n0(ep.duration || m.duration),
      size, versions: (ep.Media || []).length, viewCount: n0(ep.viewCount), addedAt: n0(ep.addedAt)
    };
    tally.size += size;
    const bump = (o, k) => { if (k) o[k] = (o[k] || 0) + 1; };
    bump(tally.resolutions, row.resolution); bump(tally.videoCodecs, row.videoCodec); bump(tally.audioCodecs, row.audioCodec);
    if (!seasons.has(row.season)) seasons.set(row.season, { season: row.season, title: ep.parentTitle || `Season ${row.season}`, episodes: [] });
    seasons.get(row.season).episodes.push(row);
  }
  const list = [...seasons.values()].sort((a, b) => a.season - b.season);
  list.forEach((s) => { s.episodes.sort((a, b) => a.episode - b.episode); s.size = s.episodes.reduce((a, e) => a + e.size, 0); });
  return {
    ...itemMeta(show), episodes: leaves.length, watchedEpisodes: n0(show.viewedLeafCount), seasonCount: list.length,
    totals: tally, seasons: list
  };
}

// ---------------------------------------------------------------------------
// Library scan cache (one scan feeds both the ownership map and the detail)
// ---------------------------------------------------------------------------
// This used to be `cached('plex:scan', 24h, scan)` with a scan() that never
// threw. If Plex was down or slow at the moment of a scan — typically right
// after a NAS reboot, when the boot warm-up runs 1.5s after start — the empty
// result was stored for a day: every "In library" badge vanished and owned
// titles could be requested again.
//
// Now:
//   * a failed scan never replaces a good one — the last complete scan keeps
//     being served, and the next attempt is at most RETRY_AFTER_MS away;
//   * a good scan older than REFRESH_AFTER_MS is still served immediately while
//     ONE background rescan runs (new downloads show up without anyone waiting);
//   * concurrent callers share a single in-flight scan;
//   * with no good scan yet (fresh boot, Plex down) callers get an error, which
//     they already treat as "library unknown" — and nothing is cached.
//
// Held in module state rather than lib/cache.js because clear() there (run on
// every Settings save) must not throw away the only good copy. A change to the
// Plex URL, token or selected libraries is detected by the fingerprint instead.
const REFRESH_AFTER_MS = 30 * 60 * 1000;
const RETRY_AFTER_MS = 60 * 1000;
const SECTION_TIMEOUT_MS = 30000;

let good = null;        // { value, at, fp } — last COMPLETE scan
let inFlight = null;    // shared promise while a scan is running
let lastFailAt = 0;
let lastFailMsg = '';

function fingerprint() {
  const p = load().services?.plex || {};
  return JSON.stringify([p.url || '', p.token || '', p.selectedLibraries || null]);
}

function refresh() {
  if (inFlight) return inFlight;
  const fp = fingerprint();
  inFlight = scan()
    .then((value) => { good = { value, at: Date.now(), fp }; lastFailAt = 0; lastFailMsg = ''; return value; })
    .catch((e) => {
      lastFailAt = Date.now(); lastFailMsg = e.message;
      console.warn(`[plex] library scan failed (${good ? 'keeping the previous scan' : 'no previous scan to fall back on'}): ${e.message}`);
      throw e;
    })
    .finally(() => { inFlight = null; });
  return inFlight;
}

async function scanCached(force) {
  const cur = good && good.fp === fingerprint() ? good : null;
  const now = Date.now();
  const mayRetry = now - lastFailAt > RETRY_AFTER_MS;

  if (!force && cur) {
    if (now - cur.at > REFRESH_AFTER_MS && mayRetry) refresh().catch(() => {});
    return cur.value;
  }
  // Nothing usable and Plex failed moments ago: do not make every page wait
  // out another timeout.
  if (!force && !mayRetry) throw new Error('plex unavailable: ' + lastFailMsg);

  try { return await refresh(); }
  catch (e) { if (cur) return cur.value; throw e; }
}

// For the Downloads & Health view and tests.
export function libraryScanState() {
  return { hasScan: !!good, scannedAt: good ? good.at : null, scanning: !!inFlight, lastFailAt: lastFailAt || null, lastError: lastFailMsg || null };
}

export async function libraryMap(force = false) { return (await scanCached(force)).map; }
export async function libraryTmdbIds(force = false) { return new Set(Object.keys(await libraryMap(force))); }
export async function libraryDetail(force = false) { return (await scanCached(force)).detail; }
// "The library may have changed." The current scan is marked stale, so the next
// read still answers instantly from it and starts one background rescan. It is
// deliberately NOT discarded: discarding it made the next visitor wait for a
// full rescan, and left nothing to fall back on if that rescan failed.
export function invalidateLibrary() {
  if (good) good.at = 0;
  del('plex:scan');
  del('plex:librarymap');
  del('plex:stats');
  del('plex:seasons');
  delPrefix('collections:');
}

export async function forceScan() {
  const secs = (await sections())?.MediaContainer?.Directory || [];
  const scanned = [];
  const { services } = load();
  const selectedLibs = services.plex?.selectedLibraries;

  for (const sec of secs) {
    if (!['movie', 'show'].includes(sec.type)) continue;
    if (Array.isArray(selectedLibs) && selectedLibs.length > 0) {
      const isSelected = selectedLibs.includes(String(sec.key)) || selectedLibs.includes(sec.title);
      if (!isSelected) continue;
    }
    try {
      await call(`/library/sections/${sec.key}/refresh`);
      scanned.push(sec.title);
    } catch { /* ignore per-section */ }
  }
  invalidateLibrary();
  let detail = null;
  try { detail = await libraryDetail(true); } catch { /* ignore */ }
  return { ok: true, triggered: scanned, detail };
}

export default { plays, accounts, allFiles, allSeasons, episodes, linkOf, newEpisodes, itemFiles, showFiles, seasonCounts, test, testWithSections, sections, history, accountIdFor, marksFor, ownerToken, libraryMap, libraryTmdbIds, libraryDetail, libraryScanState, invalidateLibrary, forceScan, isMediaInLibrary, normalizeTitle };




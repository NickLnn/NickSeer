// TMDB — discovery engine. Peacock added; provider rows fall back to TV when the
// movie catalog is empty. IMDb Top 250 for TV now uses a QUALITY-GATED discover
// query (real acclaimed series) instead of raw top_rated (which was vote-skewed).
import { load } from '../config.js';

const BASE = 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p';

function auth() { return load().tmdb; }
function today() { return new Date().toISOString().slice(0, 10); }
function daysAgo(n) { return new Date(Date.now() - n * 86400000).toISOString().slice(0, 10); }
function daysAhead(n) { return new Date(Date.now() + n * 86400000).toISOString().slice(0, 10); }

// Node's fetch (undici) applies NO default request timeout. buildCuratedRows()
// issues ~12 of these concurrently on a cold cache, so a single stalled TMDB
// connection used to hang the entire page boot indefinitely. Hard cap it.
const TMDB_TIMEOUT_MS = Number(process.env.TMDB_TIMEOUT_MS || 6000);

async function tmdb(pathname, params = {}) {
  const t = auth();
  const url = new URL(BASE + pathname);
  const headers = { accept: 'application/json' };
  if (t.readToken) headers.Authorization = `Bearer ${t.readToken}`;
  else if (t.apiKey) url.searchParams.set('api_key', t.apiKey);
  else throw new Error('TMDB not configured');
  url.searchParams.set('language', t.language || 'en-US');
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) url.searchParams.set(k, v);
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(TMDB_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`TMDB ${res.status}: ${await res.text()}`);
  return res.json();
}

export function img(p, s = 'w500') { return p ? `${IMG}/${s}${p}` : null; }
export async function test() { const d = await tmdb('/configuration'); return { ok: true, images: !!d.images }; }

export const trending = (media = 'all', window = 'week', page) => tmdb(`/trending/${media}/${window}`, { page });
// Just the title itself (genres, language), without the extras details() adds.
export const brief = (media, id, extra) => tmdb(`/${media}/${id}`, extra ? { append_to_response: extra } : {});
export const popular = (media = 'movie') => tmdb(`/${media}/popular`);
export const topRated = (media = 'movie') => tmdb(`/${media}/top_rated`);
export const details = (media, id, extra = '') => tmdb(`/${media}/${id}`, { append_to_response: 'videos,credits,recommendations,similar,watch/providers,external_ids' + (extra ? ',' + extra : '') });
export const recommendations = (media, id) => tmdb(`/${media}/${id}/recommendations`);
export const similar = (media, id) => tmdb(`/${media}/${id}/similar`);
export const videos = (media, id) => tmdb(`/${media}/${id}/videos`);
export const search = (query, media = 'multi') => tmdb(`/search/${media}`, { query });
// Search for a title as Plex/Tautulli names it. Plex adds the year to tell
// namesakes apart ("Trinity (2026)"), and TMDB finds nothing for that text, so
// the year is taken off and used as a filter instead.
export async function searchTitle(title, media = 'multi') {
  const m = /^(.+?)\s*\((\d{4})\)$/.exec(String(title || '').trim());
  if (!m) return (await search(title, media)).results || [];
  const field = media === 'tv' ? 'first_air_date_year' : media === 'movie' ? 'primary_release_year' : null;
  if (field) {
    const hits = (await tmdb(`/search/${media}`, { query: m[1], [field]: m[2] })).results || [];
    if (hits.length) return hits;
  }
  return (await search(m[1], media)).results || [];
}
export const find = (externalId, source = 'tvdb_id') => tmdb(`/find/${externalId}`, { external_source: source });
export const discover = (media, params) => tmdb(`/discover/${media}`, params);
// Pictures of one title: posters without any writing, and its name as a logo.
export const images = (media, id) => tmdb(`/${media}/${id}/images`, { include_image_language: 'en,null' });
export const genres = (media) => tmdb(`/genre/${media}/list`);
export const externalIds = (media, id) => tmdb(`/${media}/${id}/external_ids`);
export const person = (id) => tmdb(`/person/${id}`, { append_to_response: 'combined_credits,external_ids' });
export const movieBrief = (id) => tmdb(`/movie/${id}`);
export const collection = (id) => tmdb(`/collection/${id}`);
export const watchProviders = (media, region) => tmdb(`/watch/providers/${media}`, { watch_region: region || 'US' });

// Where one title can be watched, per country.
export const titleProviders = (media, id) => tmdb(`/${media}/${id}/watch/providers`);

export async function trailerKey(media, id) {
  const { results = [] } = await videos(media, id);
  const yt = results.filter((v) => v.site === 'YouTube');
  const pick = yt.find((v) => v.type === 'Trailer' && v.official) || yt.find((v) => v.type === 'Trailer') || yt.find((v) => v.type === 'Teaser') || yt[0];
  return pick ? pick.key : null;
}

async function fetchList(listId, pages = 13) {
  const all = [];
  for (let p = 1; p <= pages; p++) { const data = await tmdb(`/list/${listId}`, { page: p }); const items = data.items || data.results || []; if (!items.length) break; all.push(...items); if (all.length >= 250) break; }
  return all.slice(0, 250);
}

// Quality-gated "greatest series" via discover: high vote_count so only widely-
// seen shows qualify, sorted by rating. This mirrors IMDb-style acclaim far
// better than raw top_rated (which surfaces niche BL/K-dramas with few votes).
async function acclaimedTv(limit = 250) {
  const all = [];
  const seen = new Set();
  for (let page = 1; page <= 14 && all.length < limit; page++) {
    const d = await discover('tv', { sort_by: 'vote_average.desc', 'vote_count.gte': 1500, 'vote_average.gte': 7.5, page });
    const rows = d.results || [];
    if (!rows.length) break;
    for (const r of rows) { if (seen.has(r.id)) continue; seen.add(r.id); all.push(r); }
  }
  return all.slice(0, limit);
}

export async function imdbTop(media = 'movie', limit = 250) {
  const { imdb } = load();
  const listId = media === 'tv' ? imdb.tvListId : imdb.movieListId;
  if (listId) { try { const items = (await fetchList(listId)).filter((i) => { const mt = i.media_type || (i.title ? 'movie' : 'tv'); return media === 'tv' ? mt === 'tv' : mt === 'movie'; }); if (items.length) return { source: 'imdb-list', items: items.slice(0, limit) }; } catch { /* fall */ } }
  if (media === 'tv') { try { const items = await acclaimedTv(limit); if (items.length) return { source: 'acclaimed-tv', items }; } catch { /* fall */ } }
  const tr = await topRated(media);
  return { source: 'tmdb-top-rated', items: (tr.results || []).slice(0, limit) };
}

const providerCache = new Map();
async function providerList(media, region) {
  const key = `${media}:${region}`;
  if (providerCache.has(key)) return providerCache.get(key);
  const data = await watchProviders(media, region);
  const list = (data.results || []).map((p) => ({ id: p.provider_id, name: p.provider_name }));
  providerCache.set(key, list);
  return list;
}
const RAW_STREAMING = [
  { key: 'netflix',   label: 'Netflix',     aliases: ['Netflix'] },
  { key: 'disney',    label: 'Disney+',     aliases: ['Disney Plus', 'Disney+'] },
  { key: 'amazon',    label: 'Prime Video', aliases: ['Amazon Prime Video', 'Prime Video'] },
  { key: 'max',       label: 'HBO Max',     aliases: ['HBO Max', 'Max'] },
  { key: 'apple',     label: 'Apple TV+',   aliases: ['Apple TV+', 'Apple TV Plus', 'Apple TV'] },
  { key: 'paramount', label: 'Paramount+',  aliases: ['Paramount Plus', 'Paramount+'] },
  { key: 'peacock',   label: 'Peacock',     aliases: ['Peacock Premium Plus', 'Peacock Premium', 'Peacock'] }
];
export const STREAMING = Array.from(new Map(RAW_STREAMING.map((s) => [s.key, s])).values());
export async function providerId(providerKey, media = 'movie') {
  const { region } = auth();
  const svc = STREAMING.find((s) => s.key === providerKey);
  if (!svc) throw new Error('unknown provider');
  const list = await providerList(media, region || 'US');
  // For Apple, prioritize flatrate Apple TV+ subscription (ID 350) over store channel (ID 2)
  if (providerKey === 'apple') {
    const plus = list.find((p) => p.id === 350) || list.find((p) => /apple tv\s*(\+|plus)/i.test(p.name));
    if (plus) return plus.id;
  }
  for (const alias of svc.aliases) { const hit = list.find((p) => p.name.toLowerCase() === alias.toLowerCase()) || list.find((p) => p.name.toLowerCase().includes(alias.toLowerCase())); if (hit) return hit.id; }
  return null;
}
async function providerDiscover(providerKey, media, params) {
  const { region } = auth();
  const id = await providerId(providerKey, media);
  if (!id) return { items: [], usedMedia: media };
  const data = await discover(media, { watch_region: region || 'US', with_watch_providers: id, ...params });
  return { items: data.results || [], usedMedia: media };
}
export async function topByProvider(providerKey, media = 'movie', limit = 10, allowFallback = false) {
  const svc = STREAMING.find((s) => s.key === providerKey);
  if (!svc) return { provider: providerKey, items: [], media };

  // Prioritize recent, contemporary hits (rolling 3-4 year window) to reflect active platform streaming
  const dateField = media === 'tv' ? 'first_air_date' : 'primary_release_date';
  const recentDays = media === 'tv' ? 365 * 4 : 365 * 3;
  const recentParams = {
    sort_by: 'popularity.desc',
    'vote_count.gte': 8,
    page: 1,
    [`${dateField}.gte`]: daysAgo(recentDays),
    [`${dateField}.lte`]: today()
  };

  let r = await providerDiscover(providerKey, media, recentParams);

  // If recent releases return fewer than requested limit, supplement with top catalog titles
  if ((r.items || []).length < limit) {
    const fallbackParams = { sort_by: 'popularity.desc', 'vote_count.gte': 15, page: 1 };
    const catalog = await providerDiscover(providerKey, media, fallbackParams);
    const seen = new Set((r.items || []).map((it) => it.id));
    const combined = [...(r.items || [])];
    for (const it of catalog.items || []) {
      if (!seen.has(it.id)) {
        seen.add(it.id);
        combined.push(it);
        if (combined.length >= limit) break;
      }
    }
    r = { items: combined, usedMedia: media };
  }

  if (!r.items.length && allowFallback && media === 'movie') {
    r = await providerDiscover(providerKey, 'tv', { sort_by: 'popularity.desc', 'vote_count.gte': 10, page: 1 });
  }

  return { provider: svc.label, items: r.items.slice(0, limit), media: r.usedMedia };
}
export async function newlyAdded(providerKey, media = 'movie', limit = 20) {
  const svc = STREAMING.find((s) => s.key === providerKey);
  const mk = (m) => { const dk = m === 'tv' ? 'first_air_date' : 'primary_release_date'; const p = { with_watch_monetization_types: 'flatrate', sort_by: `${dk}.desc`, 'vote_count.gte': 2, page: 1 }; p[`${dk}.lte`] = today(); return p; };
  let r = await providerDiscover(providerKey, media, mk(media));
  if (!r.items.length && media === 'movie') r = await providerDiscover(providerKey, 'tv', mk('tv'));
  return { provider: svc.label, items: r.items.slice(0, limit), media: r.usedMedia };
}
// ---------------------------------------------------------------------------
// "Coming to <service>"
// ---------------------------------------------------------------------------
// TMDB's watch-provider data only lists a title on a service once it is
// ALREADY streaming there, so `with_watch_providers` + "release date in the
// future" returns almost nothing. Measured for region GR on 2026-11-12:
//   movies: Prime 1, Apple 1, Disney+ 6, HBO Max 6   TV: Apple 2, Disney+ 9
// and nearly all of those were the old fallback — titles released in the last
// 45 days, shown under a "Coming to…" heading.
//
// What TMDB does know in advance is WHO is making a title: the network a
// series is ordered by, and the studio behind a film. Those are what feed the
// rows now (ids confirmed against /network/{id} and /search/company):
const UPCOMING_SOURCES = {
  netflix:   { networks: [213],        companies: [178464, 185004, 198834, 145174, 171251] }, // Netflix (US/JP/GB), Netflix International Pictures, Netflix Animation
  disney:    { networks: [2739],       companies: [2, 3, 420, 1, 6125, 127928, 127929] },  // Disney, Pixar, Marvel, Lucasfilm, WDAS, 20th Century, Searchlight
  amazon:    { networks: [1024],       companies: [210099] },                              // Prime Video / Amazon MGM Studios
  max:       { networks: [49, 3186],   companies: [174, 7429, 12, 184898] },               // HBO, HBO Max / Warner Bros., HBO Films, New Line, DC Studios
  apple:     { networks: [2552],       companies: [194232] },                              // Apple TV / Apple Studios
  paramount: { networks: [4330],       companies: [4] },                                   // Paramount+ / Paramount Pictures
  peacock:   { networks: [3353],       companies: [33] }                                   // Peacock / Universal Pictures
};
// Talk, News, Reality, Soap: always "airing soon", never what this row is for.
const UPCOMING_TV_SKIP_GENRES = '10767,10763,10764,10766';

export async function comingSoonProvider(providerKey, media = 'movie', limit = 20) {
  const svc = STREAMING.find((s) => s.key === providerKey);
  const src = UPCOMING_SOURCES[providerKey];
  // A service that does not exist in the user's region gets no row.
  const pid = await providerId(providerKey, media).catch(() => null);
  if (!svc || !src || !pid) return { provider: svc ? svc.label : providerKey, items: [], media };

  const t = today();
  const lists = [];
  const grab = (m, params) => discover(m, params).then((d) => d.results || []).catch(() => []);

  // 1) Anything TMDB already dates in the future on the service itself (rare, but exact).
  const dk = media === 'tv' ? 'first_air_date' : 'primary_release_date';
  lists.push(providerDiscover(providerKey, media, { sort_by: 'popularity.desc', page: 1, [`${dk}.gte`]: t }).then((r) => r.items).catch(() => []));

  if (media === 'tv') {
    const nets = src.networks.join('|');
    // 2) Brand-new series ordered by the service.
    lists.push(grab('tv', { with_networks: nets, 'first_air_date.gte': t, sort_by: 'popularity.desc', without_genres: UPCOMING_TV_SKIP_GENRES, page: 1 }));
    // 3) Returning series with episodes dated in the next 8 months (new seasons).
    lists.push(grab('tv', { with_networks: nets, 'air_date.gte': t, 'air_date.lte': daysAhead(240), sort_by: 'popularity.desc', without_genres: UPCOMING_TV_SKIP_GENRES, page: 1 }));
  } else {
    // 2) Films from the service's own studios, releasing within 18 months.
    lists.push(grab('movie', { with_companies: src.companies.join('|'), 'primary_release_date.gte': t, 'primary_release_date.lte': daysAhead(540), sort_by: 'popularity.desc', page: 1 }));
  }

  const seen = new Set();
  const items = [];
  for (const list of await Promise.all(lists)) {
    for (const it of list) {
      // No artwork = an empty tile; that was the other half of "very little info".
      if (!it || !it.poster_path || seen.has(it.id)) continue;
      seen.add(it.id);
      items.push(it);
    }
  }
  return { provider: svc.label, items: items.slice(0, limit), media };
}

export async function inCinemasTop(limit = 10) {
  const { region } = auth();
  const data = await discover('movie', { region: region || 'US', with_release_type: '2|3', 'primary_release_date.gte': daysAgo(49), 'primary_release_date.lte': today(), sort_by: 'revenue.desc', 'vote_count.gte': 10, page: 1 });
  return { region, items: (data.results || []).slice(0, limit) };
}
export async function comingSoonCinema(media = 'movie', limit = 24) {
  const { region } = auth();
  if (media === 'tv') { const d = await discover('tv', { 'first_air_date.gte': today(), sort_by: 'popularity.desc', page: 1 }); return { items: (d.results || []).slice(0, limit) }; }
  const d = await discover('movie', { region: region || 'US', with_release_type: '3|2', 'primary_release_date.gte': today(), sort_by: 'popularity.desc', page: 1 });
  return { items: (d.results || []).slice(0, limit) };
}

export default { brief, images, collection, test, trending, popular, topRated, details, recommendations, similar, videos, search, searchTitle, find, discover, genres, externalIds, person, movieBrief, watchProviders, titleProviders, trailerKey, img, imdbTop, topByProvider, providerId, newlyAdded, inCinemasTop, comingSoonCinema, comingSoonProvider, STREAMING };

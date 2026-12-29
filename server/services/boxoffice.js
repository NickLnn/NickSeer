// boxoffice.js — REAL weekly box-office data by scraping Box Office Mojo,
// then enriching each title via TMDB (poster + id for one-click request, AND
// the WORLDWIDE gross total from TMDB's `revenue` field).
//
// The weekend chart's "total" is domestic-only; the global cumulative total you
// see on each card comes from TMDB revenue, and it refreshes whenever the weekly
// scheduler re-fetches (7-day cache).
import { load } from '../config.js';
import { mapLimit } from '../lib/async.js';
import * as cache from '../lib/cache.js';
import tmdb from './tmdb.js';

const BOM = 'https://www.boxofficemojo.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

async function fetchHtml(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`boxofficemojo ${res.status}`);
  return res.text();
}

function weekendUrl() {
  // /weekend/ is the INDEX of every weekend in the year ("Domestic Box Office
  // Weekends For 2026") and carries no per-film rows, so parsing it always
  // yielded zero results. /weekend/chart/ redirects to the current weekend
  // (e.g. /weekend/2026W36/), which is the actual chart.
  return `${BOM}/weekend/chart/`;
}

// The chart's redirect drops "?area=", so a country has to be asked for at the
// weekend's own address. Other countries report later than the US: with fewer
// than FEW films the weekend before is used, and after that the US chart, which
// is then also named as such (`region`).
const FEW = 5;
async function weekendChart(area) {
  const res = await fetch(weekendUrl(), { headers: { 'User-Agent': UA, Accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`boxofficemojo ${res.status}`);
  const html = await res.text();
  const at = String(res.url || '').match(/\/weekend\/(\d{4})W(\d{2})\//);
  if (area && at) {
    const year = Number(at[1]), week = Number(at[2]);
    const before = week > 1 ? [year, week - 1] : [year - 1, 52];
    for (const [y, w] of [[year, week], before]) {
      const chart = await fetchHtml(`${BOM}/weekend/${y}W${String(w).padStart(2, '0')}/?area=${encodeURIComponent(area)}`).then(parseWeekend).catch(() => null);
      if (chart && chart.items.length >= FEW) return { ...chart, area };
    }
  }
  return { ...parseWeekend(html), area: '' };
}

// "December 25-27, 2026" as "25 to 27 December".
export function weekendDays(html) {
  const m = html.match(/<h4[^>]*>\s*([A-Z][a-z]+) (\d{1,2})\s*[-\u2013]\s*(?:([A-Z][a-z]+) )?(\d{1,2}), \d{4}/);
  return m ? `${m[2]}${m[3] ? ' ' + m[1] : ''} to ${m[4]} ${m[3] || m[1]}` : null;
}

export function parseWeekend(html) {
  const tableMatch = html.match(/<table[^>]*mojo-body-table[^>]*>([\s\S]*?)<\/table>/i);
  const scope = tableMatch ? tableMatch[1] : html;

  let label = null;
  const h1 = html.match(/<h1[^>]*>([^<]*Weekend[^<]*)<\/h1>/i);
  if (h1) label = h1[1].trim();
  if (!label) {
    const t = html.match(/<title>([^<]*Weekend[^<]*)<\/title>/i);
    if (t) label = t[1].replace(/\s*-\s*Box Office Mojo.*/i, '').trim();
  }

  const rows = scope.match(/<tr[\s\S]*?<\/tr>/gi) || [];
  const out = [];
  for (const row of rows) {
    // BOM renamed this column class from `release_group` to `release`, so the
    // old test matched zero rows and the scraper silently returned nothing.
    // The negative lookahead keeps it from also matching `release_studios`
    // (the distributor column). Both spellings are accepted so the parser
    // survives if BOM reverts.
    if (!/mojo-field-type-release(?:_group)?(?![_a-z])/.test(row)) continue;
    let rank = null;
    const rankHdr = row.match(/mojo-header-column[^>]*mojo-field-type-rank[^>]*>\s*([\d,]+)/i)
      || row.match(/mojo-field-type-rank[^>]*mojo-header-column[^>]*>\s*([\d,]+)/i)
      || row.match(/mojo-field-type-rank[^>]*>\s*([\d,]+)/i);
    if (rankHdr) rank = Number(rankHdr[1].replace(/,/g, ''));

    const titleM = row.match(/mojo-field-type-release(?:_group)?(?![_a-z])[^>]*>\s*<a[^>]*>([^<]+)<\/a>/i)
      || row.match(/mojo-field-type-release(?:_group)?(?![_a-z])[^>]*>\s*([^<]+)</i);
    const title = titleM ? decodeEntities(titleM[1].trim()) : null;
    if (!title) continue;

    const money = [...row.matchAll(/mojo-field-type-money[^>]*>\s*\$?([\d,]+)/gi)].map((m) => Number(m[1].replace(/,/g, '')));
    const weekendGross = money.length ? money[0] : null;
    const domesticTotal = money.length ? money[money.length - 1] : null;

    // There is no `weeks` class in the current markup. Column order is
    //   Rank | LW | Release | Gross | %± | Theaters | Change | Average | Total | Weeks | Distributor
    // so Weeks is the LAST positive_integer cell in the row. The old classes
    // are still tried first in case BOM reinstates them.
    const weeksM = row.match(/mojo-field-type-weeks[^>]*>\s*([\d,]+)/i) || row.match(/mojo-field-type-running[^>]*>\s*([\d,]+)/i);
    let weeks = weeksM ? Number(weeksM[1].replace(/,/g, '')) : null;
    if (weeks === null) {
      const ints = [...row.matchAll(/mojo-field-type-positive_integer[^>]*>\s*([\d,]+)/gi)]
        .map((m) => Number(m[1].replace(/,/g, '')));
      if (ints.length) weeks = ints[ints.length - 1];
    }

    // Place last weekend, change in percent and cinemas. "-" means not known.
    const cells = [...row.matchAll(/<td[^>]*class="([^"]*)"[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => [m[1], m[2].replace(/<[^>]+>/g, '').trim()]);
    const at = cells.findIndex(([c]) => /mojo-field-type-release(?:_group)?(?![_a-z])/.test(c)), pc = cells.findIndex(([c]) => /percent_delta/.test(c));
    const whole = (t) => (/^[\d,]+$/.test(t || '') ? Number(t.replace(/,/g, '')) : null);
    const lastRank = at === 2 ? whole(cells[1][1]) : null;
    const change = pc > 0 && /\d/.test(cells[pc][1]) ? Number(cells[pc][1].replace(/[^\d.-]/g, '')) : null;
    const cinemas = pc > 0 && cells[pc + 1] ? whole(cells[pc + 1][1]) : null;

    out.push({ rank: rank ?? out.length + 1, title, weekendGross, domesticTotal, weeks, lastRank, change, cinemas });
    if (out.length >= 10) break;
  }
  return { label, days: weekendDays(html), items: out };
}

function decodeEntities(s) {
  return s.replace(/&amp;/g, '&').replace(/&#0?39;/g, "'").replace(/&#x27;/gi, "'")
    .replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ').replace(/&hellip;/g, '…');
}

export function formatMoney(n) {
  if (n == null) return null;
  if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return '$' + Math.round(n).toLocaleString('en-US');
  return '$' + n;
}

function cleanTitle(t) {
  return t.replace(/\((?:19|20)\d{2}\s*(?:Re-?release)?\)/gi, '').replace(/\bRe-?release\b/gi, '').replace(/\s{2,}/g, ' ').trim();
}

async function matchToTmdb(title) {
  try {
    const res = await tmdb.search(cleanTitle(title), 'movie');
    const list = (res.results || []).filter((r) => r.poster_path);
    if (!list.length) return null;
    const exact = list.find((r) => (r.title || '').toLowerCase() === cleanTitle(title).toLowerCase());
    const pick = exact || list.sort((a, b) => (b.popularity || 0) - (a.popularity || 0))[0];
    return {
      id: pick.id, title: pick.title, year: (pick.release_date || '').slice(0, 4),
      overview: pick.overview, poster: tmdb.img(pick.poster_path, 'w500'),
      backdrop: tmdb.img(pick.backdrop_path, 'w1280'), rating: pick.vote_average
    };
  } catch { return null; }
}

// Orchestrator: scrape latest completed weekend, enrich top 10 with poster +
// WORLDWIDE revenue (global total) from TMDB.
export async function topWeekend() {
  const { boxoffice } = load();
  const area = boxoffice?.area || '';
  const { label, days, items, area: shown } = await weekendChart(area);
  if (!items.length) throw new Error('Box Office Mojo returned no rows');

  // One TMDB match + one revenue lookup per row. Serially this was ~20 round
  // trips back-to-back; mapLimit preserves row order so ranking is unchanged.
  const enriched = await mapLimit(items, 8, async (it) => {
    const m = await matchToTmdb(it.title);
    let worldwide = null;
    if (m?.id) {
      try { const brief = await tmdb.movieBrief(m.id); if (brief && brief.revenue) worldwide = brief.revenue; } catch { /* ignore */ }
    }
    return ({
      rank: it.rank,
      bomTitle: it.title,
      weekendGross: it.weekendGross,
      weekendGrossText: formatMoney(it.weekendGross),
      domesticTotal: it.domesticTotal,
      domesticTotalText: formatMoney(it.domesticTotal),
      worldwideTotal: worldwide,
      worldwideTotalText: formatMoney(worldwide),
      weeks: it.weeks, lastRank: it.lastRank, change: it.change, cinemas: it.cinemas,
      id: m?.id || null, media: 'movie', title: m?.title || it.title,
      year: m?.year || '', overview: m?.overview || '',
      poster: m?.poster || null, backdrop: m?.backdrop || null, rating: m?.rating || null,
      matched: !!m
    });
  });
  return { source: 'box-office-mojo', area: shown, asked: area, region: shown || 'US & Canada', weekLabel: label, days, items: enriched };
}

// What the page gets. TMDB's worldwide total can lag behind the cinemas' own
// count; the larger of the two is the true one.
export function weekendView(bo) {
  return bo.items.map((it) => {
    const world = it.worldwideTotal && it.worldwideTotal >= (it.domesticTotal || 0);
    return {
      rank: it.rank, id: it.id, media: 'movie', title: it.title, year: it.year, overview: it.overview, poster: it.poster, backdrop: it.backdrop, rating: it.rating,
      weekend: it.weekendGrossText, total: world ? it.worldwideTotalText : it.domesticTotalText, totalKind: world ? 'worldwide' : 'domestic',
      weeks: it.weeks, lastRank: it.lastRank, change: it.change, cinemas: it.cinemas
    };
  });
}

// ---- All-time worldwide top 20 -------------------------------------------------
// The chart links every film by its IMDb id, so a rank can never land on a
// remake or namesake. It is read again when older than 12 hours. The last good
// list is kept (also across restarts) while the site is down, for two weeks at
// most: after that no rank is better than an old one.
const ALLTIME_URL = `${BOM}/chart/ww_top_lifetime_gross/`;
const ALLTIME_KEY = 'boxoffice:alltime:v2';
const ALLTIME_FRESH = 12 * cache.TTL_HOUR;
const ALLTIME_KEEP = 14 * cache.TTL_DAY;
const ALLTIME_RETRY = 30 * 60 * 1000;
const ALLTIME_WAIT = 2500;          // a slow chart must not hold up the page
const ALLTIME_MIN_GROSS = 500e6;    // far below #20: don't ask for small films
let alltimeJob = null, alltimeRetryAt = 0;

export function parseAllTime(html, top = 20) {
  const table = html.match(/<table[^>]*mojo-body-table[^>]*>([\s\S]*?)<\/table>/i);
  const films = [];
  for (const row of (table ? table[1] : '').match(/<tr[\s\S]*?<\/tr>/gi) || []) {
    const rank = row.match(/mojo-field-type-rank[^>]*>\s*(\d+)\s*</i);
    const id = row.match(/\/title\/(tt\d+)/i);
    if (!rank || !id) continue;
    // Out of order means the page changed: show nothing rather than wrong ranks.
    if (Number(rank[1]) !== films.length + 1) return [];
    const title = row.match(/mojo-field-type-title[^>]*>\s*<a[^>]*>([^<]+)</i);
    // Money columns: worldwide, US & Canada, everywhere else ("-" when unknown).
    const money = [...row.matchAll(/mojo-field-type-money[^>]*>([^<]*)</gi)].map((m) => Number(m[1].replace(/[^\d]/g, '')) || null);
    if (!money[0]) return [];
    films.push({ imdbId: id[1], title: title ? decodeEntities(title[1].trim()) : '', gross: money[0], domestic: money[1] || null });
    if (films.length === top) return films;
  }
  return [];
}

function refreshAllTime() {
  if (!alltimeJob) {
    alltimeJob = fetchHtml(ALLTIME_URL).then((html) => {
      const films = parseAllTime(html);
      if (!films.length) throw new Error('all-time chart not recognised');
      cache.set(ALLTIME_KEY, { at: Date.now(), films }, ALLTIME_KEEP);
    }).catch((e) => {
      alltimeRetryAt = Date.now() + ALLTIME_RETRY;
      console.warn('[boxoffice] all-time chart:', e.message);
    }).finally(() => { alltimeJob = null; });
  }
  return alltimeJob;
}

// Up to date if that takes no longer than `wait`, else the last good list.
async function currentAllTime(wait) {
  const now = cache.get(ALLTIME_KEY);
  if ((!now || Date.now() - now.at > ALLTIME_FRESH) && Date.now() >= alltimeRetryAt) {
    let timer;
    await Promise.race([refreshAllTime(), new Promise((r) => { timer = setTimeout(r, wait); })]);
    clearTimeout(timer);
  }
  return cache.get(ALLTIME_KEY) || null;
}

// 1-20, or null when the film is not in the top 20 (or the list is unknown).
export async function allTimeRank(imdbId, revenue) {
  if (!imdbId || !(revenue >= ALLTIME_MIN_GROSS)) return null;
  const now = await currentAllTime(ALLTIME_WAIT);
  const at = (now?.films || []).findIndex((f) => f.imdbId === imdbId);
  return at < 0 ? null : at + 1;
}

// The whole list with TMDB id, poster and backdrop. TMDB is asked by IMDb id
// too; a film it cannot give right now keeps its place, without a poster.
export async function allTimeTop() {
  const now = await currentAllTime(10000);
  if (!now) throw new Error('The Box Office Mojo list is not available right now');
  const films = await mapLimit(now.films, 8, async (f, i) => {
    const m = await cache.cached(`boxoffice:film:${f.imdbId}`, 7 * cache.TTL_DAY, async () => {
      const hit = (await tmdb.find(f.imdbId, 'imdb_id'))?.movie_results?.[0];
      if (!hit) throw new Error('not on TMDB');
      return { id: hit.id, title: hit.title, originalTitle: hit.original_title, year: (hit.release_date || '').slice(0, 4), overview: hit.overview || '', rating: hit.vote_average || null, poster: tmdb.img(hit.poster_path, 'w500'), backdrop: tmdb.img(hit.backdrop_path, 'original') };
    }).catch(() => null);
    return { rank: i + 1, id: null, media: 'movie', ...f, ...m, title: m?.title || f.title };
  });
  return { updatedAt: now.at, url: ALLTIME_URL, films };
}

export default { topWeekend, weekendView, parseWeekend, formatMoney, parseAllTime, allTimeRank, allTimeTop };

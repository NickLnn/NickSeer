// Top 10 per streaming service, for the Streaming tab and the title page.
//
// Netflix publishes its real weekly chart for every country as one public file
// (netflix.com/tudum/top10). No other service publishes one, so theirs is the
// most popular titles TMDB lists on that service. Every row says which it is
// (`source`), and the pages must show that: a TMDB rank is not a chart.
import { load } from '../config.js';
import { cached, TTL_DAY } from '../lib/cache.js';
import { mapLimit } from '../lib/async.js';
import tmdb from './tmdb.js';

export const NETFLIX_FILE = 'https://www.netflix.com/tudum/top10/data/all-weeks-countries.tsv';
const DAY = 86400000;
const RETRY = 3600000;

// The file holds every week since 2021 for every country (about 34 MB), sorted
// by country. It is read as it arrives: only one country's newest week is kept
// and the download stops where that country ends.
export async function readChart(chunks, region) {
  const text = new TextDecoder();
  let rest = '', col = null, out = null, done = false;
  const line = (l) => {
    const c = l.replace(/\r$/, '').split('\t');
    if (!col) {
      col = Object.fromEntries(c.map((n, i) => [n.trim(), i]));
      if (!['country_iso2', 'week', 'category', 'weekly_rank', 'show_title'].every((n) => n in col)) throw new Error('the Netflix file has changed');
      return;
    }
    if (c[col.country_iso2] !== region) { if (out) done = true; return; }
    const week = c[col.week], rank = Number(c[col.weekly_rank]), title = (c[col.show_title] || '').trim();
    if (!title || !(rank >= 1 && rank <= 10) || !/^\d{4}-\d\d-\d\d$/.test(week)) return;
    if (!out || week > out.week) out = { week, country: c[col.country_name] || region, movie: [], tv: [] };
    if (week !== out.week) return;
    const list = /^film/i.test(c[col.category]) ? out.movie : out.tv;
    // Seasons are ranked one by one; a series keeps its best place.
    const had = list.find((x) => x.title === title);
    if (!had) list.push({ rank, title });
    else had.rank = Math.min(had.rank, rank);
  };
  for await (const chunk of chunks) {
    const lines = (rest + text.decode(chunk, { stream: true })).split('\n');
    rest = lines.pop();
    for (const l of lines) { line(l); if (done) break; }
    if (done) break;
  }
  if (!done && rest) line(rest);
  if (out) for (const k of ['movie', 'tv']) out[k].sort((a, b) => a.rank - b.rank);
  return out;
}

const charts = new Map(); // region -> { chart, next, job }
export const resetCharts = () => charts.clear();

// The newest chart, or null when Netflix has none for the region. A week ends
// on Sunday and is published the Tuesday after, so the file is only fetched
// again once a newer week can be there. If that fails the last one stays.
export function netflixChart(region) {
  const s = charts.get(region) || { chart: null, next: 0, job: null };
  charts.set(region, s);
  if (s.job) return s.chart ? Promise.resolve(s.chart) : s.job;
  if (Date.now() < s.next) return Promise.resolve(s.chart);
  s.job = (async () => {
    try {
      const res = await fetch(NETFLIX_FILE, { signal: AbortSignal.timeout(120000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const chart = await readChart(res.body, region);
      if (chart) s.chart = chart;
      s.next = chart ? Math.max(Date.now() + 6 * RETRY, Date.parse(chart.week) + 9 * DAY) : Date.now() + DAY;
    } catch (e) {
      console.warn('[top10] Netflix chart not read:', e.message);
      s.next = Date.now() + RETRY;
    } finally { s.job = null; }
    return s.chart;
  })();
  return s.chart ? Promise.resolve(s.chart) : s.job;
}

const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, 'and').replace(/[^\p{L}\p{N}]+/gu, '');

// The chart has names only. Namesakes are common, so a title counts when TMDB
// also lists it on Netflix in this country, or when it is the only one with
// exactly that name. One name may be the longer form of the other ("Special Ops:
// Lioness" is "Lioness" there), nothing looser: "Dr. Seuss' The Grinch" is not
// "How the Grinch Stole Christmas". Otherwise it is left out: a gap is better
// than a wrong film.
export async function matchTitle(title, media, region) {
  const hits = ((await tmdb.search(title, media)).results || []).slice(0, 8);
  const want = plain(title);
  const names = (h) => [h.title, h.name, h.original_title, h.original_name].map(plain).filter(Boolean);
  const same = hits.filter((h) => names(h).includes(want));
  const near = hits.filter((h) => !same.includes(h) && names(h).some((n) => Math.min(n.length, want.length) > 3 && (n.includes(want) || want.includes(n))));
  for (const h of [...same, ...near].slice(0, 6)) {
    const at = (await tmdb.titleProviders(media, h.id)).results?.[region] || {};
    if ([...(at.flatrate || []), ...(at.ads || [])].some((p) => /^netflix/i.test(p.provider_name))) return h;
  }
  return same.length === 1 ? same[0] : null;
}

async function netflixItems(chart, media, region) {
  const found = await mapLimit(chart[media], 4, async (t) => {
    const hit = await cached(`netflix:title:${region}:${media}:${t.title}`, (v) => (v ? 7 * TTL_DAY : TTL_DAY), () => matchTitle(t.title, media, region)).catch(() => null);
    return hit && { ...hit, rank: t.rank };
  });
  const seen = new Set();
  return found.filter((x) => x && !seen.has(x.id) && seen.add(x.id));
}

const within = (p, ms, other) => { let t; return Promise.race([p, new Promise((r) => { t = setTimeout(() => r(other), ms); })]).finally(() => clearTimeout(t)); };
const LATE = Symbol('late');

// One row per service: { key, label, source: 'netflix' | 'tmdb', week, country, items }.
export function serviceRows(media, force = false) {
  const region = load().tmdb?.region || 'US';
  return cached(`streamrows:${region}:${media}`, (v) => (v.late ? 60000 : TTL_DAY), async () => {
    let late = false;
    const settled = await Promise.allSettled(tmdb.STREAMING.map(async (s) => {
      if (s.key === 'netflix') {
        // Right after a restart the file is still on its way: do not hold the
        // page for it, show TMDB's list and look again in a minute.
        const chart = await within(netflixChart(region), 5000, LATE);
        if (chart === LATE) late = true;
        else if (chart?.[media].length) {
          const items = await netflixItems(chart, media, region);
          if (items.length) return { key: s.key, label: s.label, source: 'netflix', week: chart.week, country: chart.country, items };
        }
      }
      const r = await tmdb.topByProvider(s.key, media, 10);
      return { key: s.key, label: s.label, source: 'tmdb', items: r.items.map((x, i) => ({ ...x, rank: i + 1 })) };
    }));
    const rows = settled.filter((r) => r.status === 'fulfilled' && r.value.items.length).map((r) => r.value);
    if (!rows.length) throw new Error(settled.find((r) => r.reason)?.reason?.message || 'No streaming lists right now');
    return { late, rows };
  }, force);
}

// Where one title stands, for its own page: [{ key, name, rank, source, … }].
// Never holds the page long; an unknown list is simply no badge.
export async function titleRanks(media, id) {
  const got = await within(serviceRows(media).catch(() => null), 1500, null);
  return (got?.rows || []).flatMap((r) => {
    const hit = r.items.find((x) => String(x.id) === String(id));
    return hit ? [{ key: r.key, name: r.label, rank: hit.rank, source: r.source, week: r.week, country: r.country }] : [];
  });
}

export default { netflixChart, readChart, matchTitle, serviceRows, titleRanks, resetCharts };

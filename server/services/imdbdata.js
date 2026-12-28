// imdbdata.js — IMDb's own daily ratings file (title.ratings.tsv.gz, ~9 MB).
//
// The free Cinemeta service has no score for many recent titles and an old one
// for others. IMDb publishes every score once a day for personal,
// non-commercial use: https://developer.imdb.com/non-commercial-datasets/
//
// ~1.7 million rows are kept in typed arrays (~23 MB; a Map would need over
// 100). The file is saved in the config folder, so a restart reads it from disk.
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { CONFIG_DIR } from '../config.js';

const URL_ = 'https://datasets.imdbws.com/title.ratings.tsv.gz';
const FILE = path.join(CONFIG_DIR, 'imdb-ratings.tsv.gz');
const DAY = 24 * 60 * 60 * 1000;
const RETRY_MS = 30 * 60 * 1000;   // after a failed download
const MIN_ROWS = 500000;           // fewer means a broken file: keep the old one
const ROW_SPACE = 2 ** 22;         // id * ROW_SPACE + row stays an exact integer

let table = null;     // { keys: Float64Array (sorted), rating: Uint8Array, votes: Uint32Array }
let fileTime = 0;     // when the file in use was downloaded
let nextTry = 0;
let job = null;

export function newTable() {
  return { n: 0, keys: new Float64Array(1 << 21), rating: new Uint8Array(1 << 21), votes: new Uint32Array(1 << 21) };
}
export function addLine(t, line) {
  const [tt, r, v] = line.split('\t');
  const id = tt && tt.startsWith('tt') ? Number(tt.slice(2)) : NaN;
  const score = Math.round(Number(r) * 10);
  if (!Number.isInteger(id) || !(score > 0 && score <= 100) || t.n >= ROW_SPACE) return;
  if (t.n === t.keys.length) {
    for (const k of ['keys', 'rating', 'votes']) { const big = new t[k].constructor(t.n * 2); big.set(t[k]); t[k] = big; }
  }
  t.keys[t.n] = id * ROW_SPACE + t.n; t.rating[t.n] = score; t.votes[t.n] = Number(v) || 0; t.n++;
}
export function seal(t) { t.keys = t.keys.slice(0, t.n).sort(); t.rating = t.rating.slice(0, t.n); t.votes = t.votes.slice(0, t.n); return t; }
export function find(t, imdbId) {
  const id = /^tt\d+$/.test(String(imdbId)) ? Number(String(imdbId).slice(2)) : NaN;
  if (!t || !Number.isFinite(id)) return null;
  let lo = 0, hi = t.n - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1, at = Math.floor(t.keys[mid] / ROW_SPACE);
    if (at === id) { const row = t.keys[mid] % ROW_SPACE; return { rating: t.rating[row] / 10, votes: t.votes[row] }; }
    if (at < id) lo = mid + 1; else hi = mid - 1;
  }
  return null;
}

async function read(file) {
  const t = newTable();
  let rest = '';
  await pipeline(fs.createReadStream(file), zlib.createGunzip(), async (src) => {
    src.setEncoding('latin1');
    for await (const chunk of src) {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop();
      for (const l of lines) addLine(t, l);
    }
  });
  if (rest) addLine(t, rest);
  if (t.n < MIN_ROWS) throw new Error(`only ${t.n} ratings in the file`);
  return seal(t);
}

async function refresh() {
  if (!table) {
    try { const when = fs.statSync(FILE).mtimeMs; table = await read(FILE); fileTime = when; } catch { /* none yet, or broken: download */ }
  }
  if (table && Date.now() - fileTime < DAY) return;
  const tmp = FILE + '.tmp';
  try {
    const res = await fetch(URL_, { signal: AbortSignal.timeout(180000) });
    if (!res.ok || !res.body) throw new Error('HTTP ' + res.status);
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmp));
    table = await read(tmp);
    fs.renameSync(tmp, FILE);
    fileTime = Date.now();
    console.log(`[imdb] ${table.n} ratings loaded`);
  } catch (e) {
    nextTry = Date.now() + RETRY_MS;
    try { fs.unlinkSync(tmp); } catch { /* not there */ }
    console.warn('[imdb] ratings file not refreshed:', e.message);
  }
}

// { rating, votes }, or null when IMDb lists no score. undefined = the file is
// not here yet: the caller uses its other source and asks again soon.
function wake() {
  if ((!table || Date.now() - fileTime >= DAY) && Date.now() >= nextTry && !job) job = refresh().finally(() => { job = null; });
}
// The same answer without waiting: undefined also means "still loading".
export function peek(imdbId) { wake(); return table ? find(table, imdbId) : undefined; }
export async function lookup(imdbId, waitMs = 4000) {
  wake();
  if (!table && job) {
    let timer;
    await Promise.race([job, new Promise((r) => { timer = setTimeout(r, waitMs); })]);
    clearTimeout(timer);
  }
  return table ? find(table, imdbId) : undefined;
}

export default { lookup, peek };

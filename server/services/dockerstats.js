// dockerstats.js — per-container CPU and RAM, for System Info › "What's using
// CPU & RAM". Read-only: two GET endpoints of the Docker Engine API.
//
// NickSeer cannot see other containers by itself. It needs ONE of:
//   * DOCKER_HOST=tcp://<host>:2375   a docker-socket-proxy limited to
//                                     CONTAINERS=1 (recommended: read-only)
//   * /var/run/docker.sock mounted    simplest, but the socket is full control
//                                     of Docker for anything inside NickSeer
// The address comes from the environment only — never from settings or a
// request — so it cannot be pointed somewhere else from the web UI.
import http from 'http';
import fs from 'fs';

const SOCK = '/var/run/docker.sock';
const CACHE_MS = 4000;
const MAX_CONTAINERS = 80;

function target() {
  const raw = String(process.env.DOCKER_HOST || '').trim();
  let m = /^(?:tcp|http):\/\/([^/:\s]+):(\d{1,5})\/?$/i.exec(raw);
  if (m) return { host: m[1], port: Number(m[2]) };
  m = /^unix:\/\/(\/.+)$/i.exec(raw);
  if (m) return { socketPath: m[1] };
  if (raw) console.warn('[usage] DOCKER_HOST ignored — use tcp://host:port or unix:///path');
  try { if (fs.existsSync(SOCK)) return { socketPath: SOCK }; } catch { /* not there */ }
  return null;
}

function dget(t, path, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = http.request({ ...t, path, method: 'GET', headers: { Host: 'docker', Accept: 'application/json' }, timeout: timeoutMs }, (res) => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { buf += c; if (buf.length > 4e6) req.destroy(new Error('response too large')); });
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) return reject(new Error(`Docker answered ${res.statusCode}`));
        try { resolve(JSON.parse(buf)); } catch { reject(new Error('Docker sent an unreadable answer')); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('Docker did not answer in time')));
    req.on('error', reject);
    req.end();
  });
}

function bytesText(n) {
  if (!Number.isFinite(n) || n <= 0) return '0 MB';
  if (n >= 1024 ** 3) return (n / 1024 ** 3).toFixed(n >= 10 * 1024 ** 3 ? 1 : 2) + ' GB';
  return Math.round(n / 1024 ** 2) + ' MB';
}

// Exported for the unit test: one Docker stats object -> the numbers shown.
export function summarize(st) {
  const cpu = st?.cpu_stats || {}, pre = st?.precpu_stats || {};
  const cpuDelta = (cpu.cpu_usage?.total_usage || 0) - (pre.cpu_usage?.total_usage || 0);
  const sysDelta = (cpu.system_cpu_usage || 0) - (pre.system_cpu_usage || 0);
  const ncpu = cpu.online_cpus || cpu.cpu_usage?.percpu_usage?.length || 1;
  // Share of the WHOLE machine (0–100), the same scale as the CPU card.
  const share = sysDelta > 0 && cpuDelta > 0 ? (cpuDelta / sysDelta) * 100 : 0;
  const mem = st?.memory_stats || {};
  // Page cache the kernel can drop is not "used" (what `docker stats` shows).
  const cache = mem.stats?.inactive_file ?? mem.stats?.total_inactive_file ?? 0;
  const memBytes = Math.max(0, (mem.usage || 0) - cache);
  return {
    cpuPercent: Math.round(Math.min(100, share) * 10) / 10,
    cpuCores: Math.round((share / 100) * ncpu * 100) / 100,
    memBytes,
    memText: bytesText(memBytes)
  };
}

let cache = null, inFlight = null;

async function collect() {
  const t = target();
  if (!t) return { ok: false, reason: 'not-connected' };
  const list = await dget(t, '/containers/json', 5000);
  const running = (Array.isArray(list) ? list : []).slice(0, MAX_CONTAINERS);
  const items = await Promise.all(running.map(async (c) => {
    const name = String((c.Names && c.Names[0]) || c.Id || '').replace(/^\//, '').slice(0, 80);
    const image = String(c.Image || '').replace(/@sha256:.*/, '').slice(0, 120);
    try {
      // stream=false: Docker takes two readings ~1s apart and answers once.
      const st = await dget(t, `/containers/${encodeURIComponent(c.Id)}/stats?stream=false`, 8000);
      return { name, image, ...summarize(st) };
    } catch { return { name, image, cpuPercent: 0, cpuCores: 0, memBytes: 0, memText: '—', failed: true }; }
  }));
  return { ok: true, at: Date.now(), count: items.length, items };
}

export async function usage() {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  if (!inFlight) {
    inFlight = collect()
      .then((value) => { cache = { at: Date.now(), value }; return value; })
      .catch((e) => ({ ok: false, reason: 'error', error: e.message }))
      .finally(() => { inFlight = null; });
  }
  return inFlight;
}

export default { usage, summarize };

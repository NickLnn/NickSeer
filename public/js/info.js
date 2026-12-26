import { escHTML } from './util.js';
import { LOGOS } from './settings.js';
// info.js — "Info" view with Live Host & Hardware Telemetry Sub-Tab + Services Health Sub-Tab.
// Sub-Tab 1 (Default): 🖥️ Host & Hardware (Device Name, CPU Temp, CPU Usage, RAM, Disks, OS, Live 3s refresh).
// Sub-Tab 2: 🏥 Services & Health (System Health, Plex Library, App Activity, Radarr, Sonarr queues).

const app = () => document.getElementById('app');
function authHeaders() { const t = localStorage.getItem('nickseer_token'); return t ? { Authorization: 'Bearer ' + t } : {}; }
async function api(path) { try { const r = await fetch(path, { headers: authHeaders() }); return await r.json(); } catch (e) { return { error: e.message }; } }

let currentSubTab = 'host';
let hostTimer = null;

function stopHostTimer() {
  closeUsageSheet();
  if (hostTimer) { clearInterval(hostTimer); hostTimer = null; }
}

function injectHealthStyles() {
  if (document.getElementById('info-health-styles')) return;
  const css = `
  .hc-row{display:flex;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid rgba(255,255,255,.06);}
  .hc-row:last-child{border-bottom:0;}
  .hc-ico{width:28px;height:28px;border-radius:8px;display:grid;place-items:center;font-size:13px;font-weight:900;flex:0 0 auto;}
  .hc-ok{background:rgba(53,208,127,.16);color:#35d07f;border:1px solid rgba(53,208,127,.3);}
  .hc-bad{background:rgba(229,9,20,.16);color:#ff6b6b;border:1px solid rgba(229,9,20,.35);}
  .hc-off{background:rgba(255,255,255,.06);color:#7a7f8a;border:1px solid rgba(255,255,255,.1);}
  .hc-name{font-weight:700;color:#eaeaf0;font-size:14px;flex:1;min-width:0;}
  .hc-detail{font-size:12px;color:#9aa0ad;max-width:48%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;font-weight:600;}
  .hc-summary{display:flex;gap:8px;margin-left:auto;font-size:12px;font-weight:800;}
  .hc-pill{padding:3px 9px;border-radius:999px;font-size:11.5px;font-weight:800;}
  .hc-pill.ok{background:rgba(53,208,127,.16);border:1px solid rgba(53,208,127,.35);color:#7ef0b0;}
  .hc-pill.bad{background:rgba(229,9,20,.14);border:1px solid rgba(229,9,20,.35);color:#ff9a9a;}
  .hc-pill.off{background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);color:#9aa0ad;}
  .hc-refresh{margin-top:14px;width:100%;padding:11px;border:1px solid rgba(255,255,255,.14);border-radius:11px;font-weight:800;font-size:13.5px;cursor:pointer;background:rgba(255,255,255,.08);color:#eaeaf0;transition:all .15s ease;}
  .hc-refresh:hover{background:rgba(255,255,255,.16);border-color:rgba(255,255,255,.28);}`;
  const st = document.createElement('style'); st.id = 'info-health-styles'; st.textContent = css; document.head.appendChild(st);
}

const newLook = () => document.documentElement.classList.contains('ns-look');
const logoFor = (name) => { const n = String(name || '').toLowerCase(); const k = Object.keys(LOGOS).find((x) => n.startsWith(x)) || (/^(ollama|openai|gemini|llm)|\bai\b/.test(n) ? 'ai' : ''); return k ? LOGOS[k] : n === 'nickseer' ? '<span class="brand-mark"></span>' : ''; };

function healthRows(checks) {
  if (newLook()) return checks.map((c) => `<div class="hc-row ${c.state === 'bad' ? 'bad' : ''}"><span class="hc-ico">${logoFor(c.name)}</span><span class="hc-name">${escHTML(c.name)}</span><span class="hc-detail" title="${escHTML(c.detail || '')}">${escHTML(c.detail || '')}</span><span class="hc-state ${c.state === 'ok' ? '' : c.state === 'bad' ? 'bad' : 'off'}" role="img" aria-label="${c.state === 'ok' ? 'Working' : c.state === 'bad' ? 'Problem' : 'Not set up'}"></span></div>`).join('');
  return checks.map((c) => {
    const cls = c.state === 'ok' ? 'hc-ok' : c.state === 'bad' ? 'hc-bad' : 'hc-off';
    const ico = c.state === 'ok' ? '✓' : c.state === 'bad' ? '✕' : '—';
    return `<div class="hc-row"><span class="hc-ico ${cls}">${ico}</span><span class="hc-name">${escHTML(c.name)}</span><span class="hc-detail">${escHTML(c.detail || '')}</span></div>`;
  }).join('');
}

async function renderHealthCard(grid) {
  injectHealthStyles();
  const card = document.createElement('div'); card.className = 'status-card'; card.setAttribute('data-nav', ''); card.tabIndex = 0;
  card.innerHTML = `<div class="status-head"><span class="status-dot ok"></span><span class="status-name" style="font-weight:800;font-size:16px">System Health</span><span class="hc-summary" id="hcSum"></span></div><div id="hcBody"><div class="row-sub">Checking services…</div></div>`;
  grid.appendChild(card);
  const load = async () => {
    const d = await api('/api/health-detail');
    const body = card.querySelector('#hcBody'); const sum = card.querySelector('#hcSum');
    if (d.error) { body.innerHTML = `<div class="row-sub">${escHTML(d.error)}</div>`; return; }
    body.innerHTML = healthRows(d.checks || []);
    if (d.summary && newLook()) sum.innerHTML = `<span class="hc-pill">${d.summary.ok} working</span>${d.summary.bad ? `<span class="hc-pill bad">${d.summary.bad} with a problem</span>` : ''}`;
    else if (d.summary) sum.innerHTML = `<span class="hc-pill ok">${d.summary.ok} ✓</span>${d.summary.bad ? `<span class="hc-pill bad">${d.summary.bad} ✕</span>` : ''}${d.summary.off ? `<span class="hc-pill off">${d.summary.off} off</span>` : ''}`;
    const btn = document.createElement('button'); btn.className = 'hc-refresh'; btn.setAttribute('data-nav', ''); btn.textContent = 'Check again';
    btn.onclick = async () => { btn.textContent = 'Checking…'; btn.disabled = true; await load(); btn.textContent = 'Check again'; btn.disabled = false; };
    body.appendChild(btn);
  };
  await load();
}

function arrCard(name, q) {
  const err = q && q.error;
  return `<div class="status-card" data-nav tabindex="0"><div class="status-head"><span class="status-dot ${err ? 'bad' : 'ok'}"></span><span class="status-name" style="font-weight:800;font-size:16px">${name}</span><span class="status-sub">${err ? '' : (q ? (q.count || 0) + ' items' : '')}</span></div>${err ? `<div class="row-sub">${err}</div>` : ((q && q.items && q.items.length) ? q.items.map((it) => `<div class="dl-item"><div class="dl-row"><span class="dl-name">${it.title || 'item'}</span><span class="dl-meta">${it.progress != null ? it.progress + '%' : ''}${it.timeLeft ? ' · ' + it.timeLeft : ''}</span></div><div class="bar"><i style="width:${it.progress || 0}%"></i></div></div>`).join('') : '<div class="row-sub">Idle — nothing importing.</div>')}</div>`;
}

// -------------------------------------------------------------
// "What's using CPU & RAM" — opened by tapping the CPU or RAM card.
// One row per running container, sortable by CPU or RAM, highest or lowest
// first (tap the active button again to flip). Refreshes while open.
// -------------------------------------------------------------
let usageTimer = null;
const usageSort = { key: 'cpu', dir: 'desc' };
let usageData = null;

function injectUsageStyles() {
  if (document.getElementById('usage-styles')) return;
  const st = document.createElement('style'); st.id = 'usage-styles';
  st.textContent = `
  .host-usage-open{cursor:pointer;}
  .host-usage-hint{margin-top:10px;font-size:12px;font-weight:700;color:#6fc3ee;text-align:right;}
  .usage-sheet{position:fixed;inset:0;z-index:140;display:grid;place-items:center;background:rgba(6,8,14,.78);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);padding:16px;}
  .usage-box{width:min(640px,100%);max-height:min(82vh,760px);display:flex;flex-direction:column;background:#11141d;border:1px solid rgba(255,255,255,.1);border-radius:18px;box-shadow:0 30px 80px rgba(0,0,0,.6);overflow:hidden;}
  .usage-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px 18px 10px;}
  .usage-title{font-size:18px;font-weight:900;color:#fff;margin:0;}
  .usage-x{border:0;background:rgba(255,255,255,.1);color:#fff;width:34px;height:34px;border-radius:50%;font-size:15px;cursor:pointer;flex:0 0 auto;}
  .usage-sorts{display:flex;gap:8px;flex-wrap:wrap;padding:0 18px 12px;}
  .usage-sort{border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.06);color:#c9cfdb;padding:8px 12px;border-radius:999px;font-weight:800;font-size:13px;cursor:pointer;}
  .usage-sort.on{background:rgba(46,155,214,.22);border-color:rgba(46,155,214,.7);color:#fff;}
  .usage-body{display:flex;flex-direction:column;min-height:0;}
  .usage-list{overflow-y:auto;padding:0 10px 6px;-webkit-overflow-scrolling:touch;color-scheme:dark;scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.22) transparent;}
  .usage-list::-webkit-scrollbar{width:8px;}
  .usage-list::-webkit-scrollbar-track{background:transparent;}
  .usage-list::-webkit-scrollbar-thumb{background:rgba(255,255,255,.22);border-radius:8px;}
  .usage-row{display:grid;grid-template-columns:minmax(0,1fr) 92px 92px;gap:10px;align-items:center;padding:10px 8px;border-top:1px solid rgba(255,255,255,.06);}
  .usage-row.head{border-top:0;padding:4px 18px;font-size:11px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;color:#8a8f9d;}
  .usage-name{font-weight:800;color:#f0f3f8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
  .usage-img{font-size:11px;color:#8a8f9d;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
  .usage-num{text-align:right;font-weight:800;color:#e9ecf3;font-variant-numeric:tabular-nums;font-size:14px;}
  .usage-bar{height:4px;border-radius:2px;background:rgba(255,255,255,.08);margin-top:5px;overflow:hidden;}
  .usage-bar i{display:block;height:100%;border-radius:2px;}
  .usage-foot{padding:10px 18px 14px;font-size:12px;color:#8a8f9d;border-top:1px solid rgba(255,255,255,.06);}
  .usage-msg{padding:6px 18px 18px;color:#c9cfdb;font-size:14px;line-height:1.5;}
  .usage-msg code{display:block;margin:8px 0;padding:10px 12px;border-radius:10px;background:rgba(0,0,0,.4);color:#9fe0ff;font-size:12px;white-space:pre-wrap;word-break:break-word;}
  @media (max-width:480px){.usage-row{grid-template-columns:minmax(0,1fr) 66px 76px;gap:8px;}.usage-num{font-size:13px;}}`;
  document.head.appendChild(st);
}

function closeUsageSheet() {
  if (usageTimer) { clearInterval(usageTimer); usageTimer = null; }
  document.getElementById('usageSheet')?.remove();
}

function paintUsage() {
  const sheet = document.getElementById('usageSheet');
  if (!sheet) return;
  const d = usageData;
  const body = sheet.querySelector('.usage-body');
  const arrow = (k) => (usageSort.key === k ? (usageSort.dir === 'desc' ? ' ↓ highest first' : ' ↑ lowest first') : '');
  sheet.querySelectorAll('.usage-sort').forEach((b) => {
    const k = b.dataset.key;
    b.classList.toggle('on', usageSort.key === k);
    b.textContent = (k === 'cpu' ? 'CPU' : 'RAM') + arrow(k);
  });
  if (!d) { body.innerHTML = '<div class="usage-msg">Reading container usage…</div>'; return; }
  if (!d.ok) {
    body.innerHTML = d.reason === 'not-connected'
      ? '<div class="usage-msg">NickSeer can\'t see the other containers yet. It needs read access to Docker\'s statistics. Add one of these to NickSeer in <b>docker-compose.yml</b>, then recreate the container:<code>volumes:\n  - /var/run/docker.sock:/var/run/docker.sock:ro</code>or, through a read-only Docker socket proxy:<code>environment:\n  - DOCKER_HOST=tcp://docker-proxy:2375</code></div>'
      : `<div class="usage-msg">Could not read container usage: ${escHTML(d.error || 'unknown error')}</div>`;
    return;
  }
  const f = usageSort.key === 'cpu' ? 'cpuPercent' : 'memBytes';
  const rows = [...(d.items || [])].sort((a, b) => (usageSort.dir === 'desc' ? b[f] - a[f] : a[f] - b[f]) || String(a.name).localeCompare(String(b.name)));
  const maxCpu = Math.max(1, ...rows.map((r) => r.cpuPercent || 0));
  const maxMem = Math.max(1, ...rows.map((r) => r.memBytes || 0));
  const keep = body.querySelector('.usage-list')?.scrollTop || 0;
  body.innerHTML = `
    <div class="usage-row head"><span>Container</span><span style="text-align:right">CPU</span><span style="text-align:right">RAM</span></div>
    <div class="usage-list">${rows.map((r) => `
      <div class="usage-row">
        <div style="min-width:0"><div class="usage-name">${escHTML(r.name)}</div><div class="usage-img">${escHTML(r.image || '')}</div></div>
        <div><div class="usage-num">${r.failed ? '—' : (r.cpuPercent || 0).toFixed(1) + '%'}</div><div class="usage-bar"><i style="width:${Math.round(((r.cpuPercent || 0) / maxCpu) * 100)}%;background:#35d07f"></i></div></div>
        <div><div class="usage-num">${escHTML(r.memText || '—')}</div><div class="usage-bar"><i style="width:${Math.round(((r.memBytes || 0) / maxMem) * 100)}%;background:linear-gradient(90deg,#2E9BD6,#8b5cf6)"></i></div></div>
      </div>`).join('') || '<div class="usage-msg">No running containers found.</div>'}</div>
    <div class="usage-foot">${rows.length} running container${rows.length === 1 ? '' : 's'} · CPU is the share of the whole processor · updates every 5 s</div>`;
  const list = body.querySelector('.usage-list'); if (list) list.scrollTop = keep;
}

async function openUsageSheet(sortKey) {
  injectUsageStyles();
  closeUsageSheet();
  usageSort.key = sortKey === 'mem' ? 'mem' : 'cpu'; usageSort.dir = 'desc';
  usageData = null;
  const sheet = document.createElement('div');
  sheet.id = 'usageSheet'; sheet.className = 'usage-sheet';
  sheet.innerHTML = `<div class="usage-box" role="dialog" aria-label="What is using CPU and RAM">
    <div class="usage-head"><h3 class="usage-title">What's using CPU & RAM</h3><button class="usage-x" data-nav aria-label="Close">✕</button></div>
    <div class="usage-sorts"><button class="usage-sort" data-nav data-key="cpu"></button><button class="usage-sort" data-nav data-key="mem"></button></div>
    <div class="usage-body"></div></div>`;
  document.body.appendChild(sheet);
  sheet.addEventListener('click', (e) => { if (e.target === sheet) closeUsageSheet(); });
  sheet.querySelector('.usage-x').addEventListener('click', closeUsageSheet);
  sheet.querySelectorAll('.usage-sort').forEach((b) => b.addEventListener('click', () => {
    // Same button again flips highest <-> lowest; the other one starts at highest.
    if (usageSort.key === b.dataset.key) usageSort.dir = usageSort.dir === 'desc' ? 'asc' : 'desc';
    else { usageSort.key = b.dataset.key; usageSort.dir = 'desc'; }
    paintUsage();
  }));
  paintUsage();
  const refresh = async () => {
    const d = await api('/api/health-detail/usage?_t=' + Date.now());
    if (!document.getElementById('usageSheet')) return;
    usageData = (d && typeof d.ok === 'boolean') ? d : { ok: false, reason: 'error', error: (d && d.error) || 'no answer' };
    paintUsage();
  };
  await refresh();
  if (document.getElementById('usageSheet')) usageTimer = setInterval(refresh, 5000);
}
document.addEventListener('nav:back', closeUsageSheet);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeUsageSheet(); });

// -------------------------------------------------------------
// Sub-Tab 1: Live Host & Hardware Dashboard
// -------------------------------------------------------------
// New look: one row of plain cards that fills the width.
function hostHTML(d) {
  const e = (v) => escHTML(String(v ?? ''));
  const row = (k, v, cls = '') => (v === '' || v == null ? '' : `<div class="ih-r"><span>${k}</span><b class="${cls}">${e(v)}</b></div>`);
  const lvl = (n, warn, bad) => (n >= bad ? 'bad' : n >= warn ? 'warn' : '');
  const pct = (n) => Math.max(0, Math.min(100, Number(n) || 0));
  const bar = (n, cls) => `<div class="ih-bar ${cls}"><i style="width:${pct(n)}%"></i></div>`;
  const t = Number(d.cpu.temperature) || 0, max = Number(d.cpu.maxTemperature) || t;
  // Several mounts of one disk (/, /config) are one entry, not one each.
  const disks = [];
  for (const k of d.disks || []) {
    const same = disks.find((x) => x.filesystem === k.filesystem && x.totalText === k.totalText && x.usedText === k.usedText);
    if (same) same.mounts.push(k.mount); else disks.push({ ...k, mounts: [k.mount] });
  }
  const num = (n, unit, side) => `<div class="ih-n"><b>${e(n)}<small>${unit}</small></b><span>${e(side)}</span></div>`;
  return `
    <div class="ih-top"><div><h3>${e(d.device.model || d.device.hostname)}</h3><p>${[d.device.osName, `Kernel ${d.device.kernel}`, d.device.uptimeText && `Up ${d.device.uptimeText}`].filter(Boolean).map(e).join(' · ')}</p></div><span class="ih-live"><i></i>Updates every 3 seconds</span></div>
    <div class="ih-cards">
      <button type="button" class="ih-c host-usage-open" data-usage-sort="cpu" data-nav><h4>Processor</h4>${num(d.cpu.usagePercent || 0, '%', t ? `${t} °C` : '')}${bar(d.cpu.usagePercent, lvl(d.cpu.usagePercent, 50, 80))}
        ${row('Model', String(d.cpu.model || '').replace(/\((R|TM)\)/gi, '').replace(/\s+/g, ' ').trim())}${row('Cores', d.cpu.cores)}${row('Load', (d.cpu.loadAvg || []).join(' · '))}${row('Highest temperature', max ? `${max} °C` : '', lvl(max, 75, 90))}${d.cpu.tempSource === 'simulated' ? row('Temperature reading', 'Estimated') : ''}
        <span class="ih-more">See what's using it</span></button>
      <button type="button" class="ih-c host-usage-open" data-usage-sort="mem" data-nav><h4>Memory</h4>${num(d.ram.usedPercent || 0, '%', '')}${bar(d.ram.usedPercent, lvl(d.ram.usedPercent, 80, 92))}
        ${row('In use', d.ram.usedText)}${row('Available', d.ram.availableText)}${row('Installed', d.ram.totalText)}
        <span class="ih-more">See what's using it</span></button>
      <div class="ih-c" data-nav tabindex="0"><h4>Storage</h4>${disks.map((k) => `<div class="ih-disk">${num(k.usedPercent || 0, '%', '')}${bar(k.usedPercent, lvl(k.usedPercent, 75, 90))}${row('Free', k.availableText)}${row('Used', `${k.usedText} of ${k.totalText}`)}${row('Location', k.mounts.join(', '))}</div>`).join('') || '<p>No disks found.</p>'}</div>
      <div class="ih-c" data-nav tabindex="0"><h4>NickSeer</h4><div class="ih-n"><b>${e(d.process.uptimeText)}</b><span>since restart</span></div><div class="ih-bar" style="visibility:hidden"></div>
        ${row('Memory', d.process.memory.rss)}${row('Heap', `${d.process.memory.heapUsed} of ${d.process.memory.heapTotal}`)}${row('Node.js', d.process.version)}${row('Process ID', d.process.pid)}</div>
    </div>`;
}

async function renderHostDashboard(container) {
  container.id = 'hostGrid';
  container.className = 'host-grid';
  container.innerHTML = `<div class="host-loading"><span class="host-spinner"></span> Connecting to host telemetry…</div>`;
  
  const updateMetrics = async () => {
    const d = await api('/api/health-detail/system?_t=' + Date.now(), { force: true });
    if (d.error || !d.device) {
      container.innerHTML = `<div class="status-card" style="grid-column:1/-1"><div class="row-sub">Could not read host telemetry: ${escHTML(d.error || 'unknown error')}</div></div>`;
      return;
    }

    container.classList.toggle('ih', newLook());
    if (newLook()) {
      // Rebuilt every 3 s: keep the remote / keyboard on the same card.
      const at = container.contains(document.activeElement) ? [...container.querySelectorAll('.ih-c')].indexOf(document.activeElement) : -1;
      const ring = at >= 0 && document.activeElement.classList.contains('nav-focus');
      container.innerHTML = hostHTML(d);
      const again = at >= 0 && container.querySelectorAll('.ih-c')[at];
      if (again) { again.focus({ preventScroll: true }); if (ring) again.classList.add('nav-focus'); }
      return;
    }

    const tempVal = d.cpu.temperature || 40;
    const tempClass = tempVal >= 75 ? 'temp-hot' : (tempVal >= 55 ? 'temp-warm' : 'temp-cool');
    const cpuPct = d.cpu.usagePercent || 0;
    const ramPct = d.ram.usedPercent || 0;

    const disksHtml = (d.disks || []).map(dk => `
      <div class="host-disk-item">
        <div class="host-disk-head">
          <span class="host-disk-name">${dk.mount}</span>
          <span class="host-disk-meta">${dk.availableText} free of ${dk.totalText}</span>
        </div>
        <div class="host-disk-bar">
          <i style="width:${dk.usedPercent}%;background:${dk.usedPercent > 85 ? '#ff4d4f' : (dk.usedPercent > 70 ? '#f5c518' : '#2E9BD6')}"></i>
        </div>
        <div class="host-disk-foot">
          <span>${dk.usedText} used (${dk.usedPercent}%)</span>
          <span style="color:#8a8f9d">${dk.filesystem}</span>
        </div>
      </div>
    `).join('');

    const html = `
      <!-- Device & OS Hero Banner -->
      <div class="host-hero-card">
        <div class="host-hero-left">
          <div class="host-dev-icon">🖥️</div>
          <div>
            <div class="host-dev-name">${d.device.model || d.device.hostname}</div>
            <div class="host-dev-sub">
              <span class="host-os-tag">${d.device.osName}</span>
              <span class="host-kernel-tag">Kernel ${d.device.kernel} (${d.device.arch})</span>
            </div>
          </div>
        </div>
        <div class="host-hero-right">
          <div class="host-live-badge"><span class="live-pulse-dot"></span> LIVE TELEMETRY</div>
          <div class="host-uptime-lbl">System Uptime: <b>${d.device.uptimeText}</b></div>
        </div>
      </div>

      <!-- CPU & Thermal Card (tap: what is using CPU & RAM) -->
      <div class="status-card host-stat-card host-usage-open" data-usage-sort="cpu" role="button" title="Show what is using the CPU" data-nav tabindex="0">
        <div class="status-head" style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
          <div style="display:flex;align-items:center;gap:8px;">
            <span class="status-dot ok"></span>
            <span class="status-name" style="font-weight:800;font-size:16px">CPU & Thermals</span>
          </div>
          <div class="host-temp-badges">
            <span class="host-temp-badge live ${tempClass}">${tempVal}°C${d.cpu.tempSource === 'simulated' ? ' <small style="opacity:0.6;font-size:0.8em">(est.)</small>' : ''}</span>
            <span class="host-temp-badge max">Max: ${d.cpu.maxTemperature || tempVal}°C</span>
          </div>
        </div>
        <div class="host-metric-body">
          <div class="host-big-metric">
            <span class="host-metric-num">${cpuPct}%</span>
            <span class="host-metric-sub">${tempVal}°C · Peak: ${d.cpu.maxTemperature || tempVal}°C</span>
          </div>
          <div class="host-progress-wrap">
            <div class="host-progress-bar"><i style="width:${cpuPct}%;background:${cpuPct > 80 ? '#ff4d4f' : (cpuPct > 50 ? '#f5c518' : '#35d07f')}"></i></div>
          </div>
          <div class="host-info-row">
            <span class="host-info-lbl">Processor</span>
            <span class="host-info-val" title="${d.cpu.model}">${d.cpu.model}</span>
          </div>
          <div class="host-info-row">
            <span class="host-info-lbl">Cores & Load</span>
            <span class="host-info-val">${d.cpu.cores} Cores · Load ${d.cpu.loadAvg.join(', ')}</span>
          </div>
          <div class="host-usage-hint">See what's using it ›</div>
        </div>
      </div>

      <!-- RAM & Memory Card (tap: what is using CPU & RAM) -->
      <div class="status-card host-stat-card host-usage-open" data-usage-sort="mem" role="button" title="Show what is using the memory" data-nav tabindex="0">
        <div class="status-head">
          <span class="status-dot ok"></span>
          <span class="status-name" style="font-weight:800;font-size:16px">RAM & Memory</span>
          <span class="host-pill-accent">${d.ram.availableText} Free</span>
        </div>
        <div class="host-metric-body">
          <div class="host-big-metric">
            <span class="host-metric-num">${ramPct}%</span>
            <span class="host-metric-sub">${d.ram.usedText} / ${d.ram.totalText}</span>
          </div>
          <div class="host-progress-wrap">
            <div class="host-progress-bar"><i style="width:${ramPct}%;background:linear-gradient(90deg,#2E9BD6,#8b5cf6)"></i></div>
          </div>
          <div class="host-info-row">
            <span class="host-info-lbl">Total Installed</span>
            <span class="host-info-val">${d.ram.totalText}</span>
          </div>
          <div class="host-info-row">
            <span class="host-info-lbl">Available Memory</span>
            <span class="host-info-val" style="color:#7ef0b0">${d.ram.availableText}</span>
          </div>
          <div class="host-usage-hint">See what's using it ›</div>
        </div>
      </div>

      <!-- Storage & Disks Card -->
      <div class="status-card host-stat-card" style="grid-column: span 2;" data-nav tabindex="0">
        <div class="status-head">
          <span class="status-dot ok"></span>
          <span class="status-name" style="font-weight:800;font-size:16px">Storage Pools & Disks</span>
          <span class="status-sub">${d.disks ? d.disks.length + ' volumes' : ''}</span>
        </div>
        <div class="host-metric-body">
          ${disksHtml || '<div class="row-sub">No disk mounts detected.</div>'}
        </div>
      </div>

      <!-- NickSeer Process & Engine Card -->
      <div class="status-card host-stat-card" data-nav tabindex="0">
        <div class="status-head">
          <span class="status-dot ok"></span>
          <span class="status-name" style="font-weight:800;font-size:16px">Container & Engine</span>
          <span class="status-sub">${d.process.version}</span>
        </div>
        <div class="host-metric-body">
          <div class="host-info-row">
            <span class="host-info-lbl">Container Uptime</span>
            <span class="host-info-val" style="color:#2E9BD6">${d.process.uptimeText}</span>
          </div>
          <div class="host-info-row">
            <span class="host-info-lbl">Memory (RSS)</span>
            <span class="host-info-val">${d.process.memory.rss}</span>
          </div>
          <div class="host-info-row">
            <span class="host-info-lbl">Heap Memory</span>
            <span class="host-info-val">${d.process.memory.heapUsed} / ${d.process.memory.heapTotal}</span>
          </div>
          <div class="host-info-row">
            <span class="host-info-lbl">Process ID</span>
            <span class="host-info-val">PID ${d.process.pid}</span>
          </div>
        </div>
      </div>
    `;

    container.innerHTML = html;
  };

  // The grid is rebuilt every 3 s, so the tap is caught on the container.
  if (!container.dataset.usageBound) {
    container.dataset.usageBound = '1';
    const open = (e) => {
      const card = e.target.closest && e.target.closest('.host-usage-open');
      if (card && container.contains(card)) openUsageSheet(card.dataset.usageSort);
    };
    container.addEventListener('click', open);
    container.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('.host-usage-open')) { e.preventDefault(); open(e); } });
  }

  await updateMetrics();
  stopHostTimer();
  hostTimer = setInterval(updateMetrics, 3000);
}

// -------------------------------------------------------------
// Sub-Tab 2: Services & Health Dashboard
// -------------------------------------------------------------
async function renderServicesDashboard(container) {
  stopHostTimer();
  container.id = 'infoGrid';
  container.className = 'status-grid';
  container.innerHTML = '';
  
  // 1. System Health Card
  await renderHealthCard(container);

  // 2. Trigger Plex & Stats card injection
  document.dispatchEvent(new CustomEvent('info:rendered'));
  
  // 3. Radarr & Sonarr queues
  const status = await api('/api/status');
  if (status.radarr) container.insertAdjacentHTML('beforeend', arrCard('Radarr', status.radarr));
  if (status.sonarr) container.insertAdjacentHTML('beforeend', arrCard('Sonarr', status.sonarr));
}

async function switchSubTab(sub) {
  currentSubTab = sub;
  const root = app(); if (!root) return;
  const content = root.querySelector('#infoSubContent, #hostGrid, #infoGrid');
  if (!content) return;

  root.querySelectorAll('.info-seg .seg-btn').forEach(b => {
    b.classList.toggle('on', b.dataset.subtab === sub);
  });

  if (sub === 'host') {
    await renderHostDashboard(content);
  } else {
    await renderServicesDashboard(content);
  }
}

async function render() {
  const root = app(); if (!root) return;
  stopHostTimer();
  injectHealthStyles();

  root.innerHTML = `
    <div id="infoView">
      <div class="info-head">
        <div class="info-title-wrap">
          <h2 class="info-title" style="margin:0">Info</h2>
          <div class="seg info-seg" role="tablist">
            <button class="seg-btn ${currentSubTab === 'host' ? 'on' : ''}" data-subtab="host" data-nav>Host & Hardware</button>
            <button class="seg-btn ${currentSubTab === 'services' ? 'on' : ''}" data-subtab="services" data-nav>Services & Health</button>
          </div>
        </div>
      </div>
      <div id="${currentSubTab === 'host' ? 'hostGrid' : 'infoGrid'}" class="${currentSubTab === 'host' ? 'host-grid' : 'status-grid'}"></div>
    </div>
  `;

  root.querySelectorAll('.info-seg .seg-btn').forEach(b => {
    b.onclick = () => switchSubTab(b.dataset.subtab);
  });

  const content = root.querySelector('#hostGrid, #infoGrid');
  if (currentSubTab === 'host') {
    await renderHostDashboard(content);
  } else {
    await renderServicesDashboard(content);
  }
}

function isInfoActive() { const b = document.querySelector('.nav-link[data-view="info"]'); return b && b.classList.contains('active'); }
function stripDownloads() {
  const heads = [...document.querySelectorAll('.row-title')];
  if (!heads.some((h) => /Downloads\s*&\s*Health/i.test(h.textContent || ''))) return;
  const grid = document.querySelector('.status-grid'); if (!grid || grid.id === 'infoGrid' || grid.id === 'hostGrid') return;
  [...grid.children].forEach((card) => { const nm = card.querySelector('.status-name'); if (nm && /^(Radarr|Sonarr)$/i.test(nm.textContent.trim())) card.remove(); });
}

async function toggleTab() {
  const [st, me] = await Promise.all([
    fetch('/api/auth/status').then((r) => r.json()).catch(() => ({})),
    (localStorage.getItem('nickseer_token') ? fetch('/api/auth/me', { headers: authHeaders() }).then((r) => r.json()).catch(() => ({})) : Promise.resolve({}))
  ]);
  const isAdmin = me?.user?.role === 'admin';
  document.querySelectorAll('.nav-link[data-view="info"], .drawer-item[data-view="info"]').forEach((b) => {
    b.style.display = isAdmin ? '' : 'none';
  });
}

function init() {
  toggleTab();
  const btn = document.querySelector('.nav-link[data-view="info"]');
  // Render only once showView() has settled and the admin gate has passed.
  // Rendering directly off the click fired before that async check resolved,
  // so a non-admin saw the admin-only panel painted behind the redirect.
  document.addEventListener('view:changed', (e) => {
    if (e.detail && e.detail.view === 'info' && isInfoActive()) { currentSubTab = 'host'; render(); }
  });
  const obs = new MutationObserver(() => {
    if (isInfoActive() && !document.getElementById('infoView')) {
      render();
    } else if (!isInfoActive()) {
      stopHostTimer();
    }
  });
  obs.observe(app() || document.body, { childList: true, subtree: true });
}
    if (isInfoActive() && !document.getElementById('infoView')) render();

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(init, 300));
else setTimeout(init, 300);





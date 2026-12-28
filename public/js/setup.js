// setup.js — the first start of a new NickSeer: a sign up and a few short steps instead of the
// whole Settings list. Everything is saved as soon as it works, so a reload
// continues where it stopped. The same values are in Settings afterwards.
import { escHTML, toast } from './util.js';
import { LOGOS } from './settings.js';
import { STARTER_POSTERS } from './starterposters.js';
import { signInToPlex, finishPlex, chooseServer } from './plexlink.js';

const line = (d, w = 20) => `<svg viewBox="0 0 24 24" width="${w}" height="${w}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const TICK = line('<path d="M5 12.500l4.500 4.500L19 7.500"/>', 16);
const COUNTRIES = 'AE AR AT AU BE BG BR CA CH CL CO CY CZ DE DK EC EE EG ES FI FR GB GR HK HR HU ID IE IL IN IS IT JP KR LT LU LV MT MX MY NL NO NZ PE PH PK PL PT RO RS SA SE SG SI SK TH TR TW UA US VE ZA'.split(' ');

const STEPS = [
  { id: 'you', name: 'Your account', title: 'Welcome to NickSeer', text: 'First, make your account. You will be the admin, the one who runs it.' },
  { id: 'plex', name: 'Plex', title: 'Your Plex server', text: 'NickSeer shows what you already have and suggests more from what you watch.' },
  { id: 'tmdb', name: 'Movie details', title: 'Posters and movie details', text: 'These come from TMDB. You need a key from them; it is free and takes about two minutes.' },
  { id: 'arr', name: 'Requests', title: 'Where should requests go?', text: 'Radarr gets the movies and Sonarr gets the series. Connect one, both, or do it later.' },
  { id: 'extra', name: 'Extras', title: 'Do you use any of these?', text: 'Both are optional. NickSeer works without them.' },
  { id: 'end', name: 'Finish', title: 'Ready to go', text: 'Here is what is connected. You can change everything later in Settings.' }
];
const SERVICES = {
  radarr: { name: 'Radarr', what: 'Movies', port: 7878, where: 'In Radarr: Settings, General, API Key.' },
  sonarr: { name: 'Sonarr', what: 'Series', port: 8989, where: 'In Sonarr: Settings, General, API Key.' },
  tautulli: { name: 'Tautulli', what: 'Shows who is watching now, and more watch history.', port: 8181, where: 'In Tautulli: Settings, Web Interface, API key.' },
  sabnzbd: { name: 'SABnzbd', what: 'Shows how far your downloads are.', port: 8080, where: 'In SABnzbd: Config, General, API Key.' }
};

let host, cfg, step, works, account, plexInfo, stopPlex;
const token = () => localStorage.getItem('nickseer_token') || '';
async function call(path, body) {
  try {
    const res = await fetch(path, { method: body ? 'POST' : 'GET', headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token() ? { Authorization: 'Bearer ' + token() } : {}) }, body: body && JSON.stringify(body) });
    return await res.json();
  } catch { return { ok: false, error: 'NickSeer did not answer. Try again.' }; }
}
const $ = (q) => host.querySelector(q);

// What went wrong, in words that say what to do.
function plain(error) {
  const e = String(error || '');
  if (/\b(401|403)\b|unauthor|invalid api ?key/i.test(e)) return 'The key was not accepted. Copy it again, without spaces.';
  if (/fetch failed|timeout|timed out|aborted|ECONN|ENOTFOUND|EHOST|network|not valid json|unexpected token/i.test(e)) return 'Nothing answers at this address. Check it, and check that the program is running.';
  if (/not configured/i.test(e)) return 'Fill in both boxes.';
  if (/\b404\b/.test(e)) return 'Something answers there, but it is not the right program. Check the port.';
  return e.slice(0, 160) || 'It did not work. Try again.';
}
function address(text) {
  const s = String(text || '').trim().replace(/\/+$/, '');
  return s && !/^https?:\/\//i.test(s) ? 'http://' + s : s;
}
const isSelf = (url) => /^https?:\/\/(localhost|127\.|\[::1\])/i.test(url);

export async function openSetup(link = null) {
  host = document.getElementById('settings');
  cfg = await call('/api/settings');
  works = {}; plexInfo = null; stopPlex = null;
  const s = cfg.services || {};
  const users = cfg.auth?.users || [];
  account = users.find((u) => u.role === 'admin')?.username || '';
  // Kept from an earlier try: ask again whether it still answers.
  const saved = [];
  if (s.plex?.url && s.plex?.token) saved.push('plex');
  if (cfg.tmdb?.apiKey || cfg.tmdb?.readToken) saved.push('tmdb');
  for (const k of Object.keys(SERVICES)) if (s[k]?.url && s[k]?.apikey) saved.push(k);
  host.classList.remove('hidden');
  host.innerHTML = '<div class="st su"><p class="su-wait" role="status">Starting…</p></div>';
  await Promise.all(saved.map(async (k) => { works[k] = !!(await call('/api/settings/test/' + k, {})).ok; }));
  if (works.plex) await readLibraries();

  let at = 0;
  if (!link) { try { at = Number(sessionStorage.getItem('ns_setup_step')) || 0; } catch { /* ignore */ } }
  if (at > 0 && !saved.length) at = 0;
  frame();
  wall();
  // Without an account there is nothing to continue.
  go(account ? Math.max(1, Math.min(at, STEPS.length - 1)) : 0);
  if (link) resume(link);
}

function frame() {
  host.innerHTML = `
    <div class="st su" role="dialog" aria-modal="true" aria-labelledby="suTitle">
      <aside class="su-side">
        <div class="su-wall" aria-hidden="true"></div>
        <div class="su-brand"><img src="/favicon.svg" alt="" width="34" height="34"><span>NickSeer</span></div>
        <ol class="su-steps">${STEPS.map((x, i) => `<li><button type="button" class="su-step" data-nav data-go="${i}"><span class="su-dot"></span><span>${x.name}</span></button></li>`).join('')}</ol>
      </aside>
      <div class="su-main">
        <div class="su-bar"><img src="/favicon.svg" alt="" width="26" height="26"><span id="suCount"></span><div class="su-line">${STEPS.map(() => '<i></i>').join('')}</div></div>
        <div class="su-scroll"><div class="su-page"><h1 id="suTitle" tabindex="-1"></h1><p class="su-text" id="suText"></p><div id="suBody"></div></div></div>
        <footer class="su-foot"><button type="button" class="st-btn" id="suBack" data-nav>Back</button><span></span><button type="button" class="st-btn go" id="suNext" data-nav></button></footer>
      </div>
    </div>`;
  host.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => go(Number(b.dataset.go))));
  $('#suBack').addEventListener('click', () => go(step - 1));
  $('#suNext').addEventListener('click', next);
}

const complete = (id) => (id === 'you' ? !!account : id === 'plex' ? works.plex : id === 'tmdb' ? works.tmdb : id === 'arr' ? works.radarr || works.sonarr : id === 'extra' ? works.tautulli || works.sabnzbd : false);

function progress() {
  host.querySelectorAll('.su-step').forEach((b, i) => {
    b.classList.toggle('on', i === step);
    if (i === step) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
    b.classList.toggle('ok', !!complete(STEPS[i].id));
    b.querySelector('.su-dot').innerHTML = complete(STEPS[i].id) ? TICK : String(i + 1);
  });
  host.querySelectorAll('.su-line i').forEach((n, i) => n.classList.toggle('on', i <= step));
  $('#suCount').textContent = `Step ${step + 1} of ${STEPS.length}`;
  const id = STEPS[step].id, nextBtn = $('#suNext');
  $('#suBack').hidden = step === 0;
  nextBtn.disabled = false;
  nextBtn.hidden = id === 'you' && !account;
  nextBtn.textContent = id === 'end' ? 'Open NickSeer' : complete(id) ? 'Continue' : 'Skip for now';
  nextBtn.classList.toggle('go', id === 'end' || !!complete(id));
}

function go(to) {
  if (to < 0 || to >= STEPS.length || (to > 0 && !account)) return;
  stopPlex?.(); stopPlex = null;
  step = to;
  try { sessionStorage.setItem('ns_setup_step', String(step)); } catch { /* ignore */ }
  const s = STEPS[step];
  $('.su').classList.toggle('su-first', s.id === 'you' && !account);
  $('#suTitle').textContent = s.title;
  $('#suText').textContent = s.text;
  $('#suBody').innerHTML = '';
  ({ you: youStep, plex: plexStep, tmdb: tmdbStep, arr: () => cards(['radarr', 'sonarr']), extra: () => cards(['tautulli', 'sabnzbd']), end: endStep })[s.id]();
  progress();
  $('.su-scroll').scrollTop = 0;
  $('#suTitle').focus({ preventScroll: true });
}

async function next() {
  const id = STEPS[step].id, b = $('#suNext');
  b.disabled = true;
  try {
    if (id === 'plex' && works.plex) await saveLibraries();
    if (id === 'arr') await saveTargets();
    if (id === 'end') { await finish(); return; }
    go(step + 1);
  } catch (e) { toast(e.message, 'bad'); }
  finally { if (b.isConnected) b.disabled = false; }
}

// ---- 1. Sign up -------------------------------------------------------------
function youStep() {
  if (account) {
    $('#suBody').innerHTML = `<div class="su-ok">${TICK}<div><b>${escHTML(account)}</b><small>Your admin account is ready.</small></div></div>`;
    return;
  }
  $('#suBody').innerHTML = `
    ${plexButton('Sign up with Plex')}
    <p class="su-hint">The easiest way. It also finds your Plex server and connects it. Use the account that owns the server.</p>
    <div class="lg-or"><span>or</span></div>
    <form id="suForm">
      <label class="su-label" for="suName">Name</label><input class="st-in" id="suName" autocomplete="username" autocapitalize="off" spellcheck="false">
      <label class="su-label" for="suPass">Password</label><input class="st-in" id="suPass" type="password" autocomplete="new-password">
      <p class="su-hint">At least 8 characters.</p>
      <p class="test-result bad" id="suFormErr" role="alert"></p>
      <button type="submit" class="st-btn su-wide" data-nav>Create admin account</button>
    </form>`;
  wirePlex('Sign up with Plex');
  $('#suForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = $('#suName').value.trim(), password = $('#suPass').value, err = $('#suFormErr'), b = $('#suForm button');
    err.textContent = !username ? 'Type a name.' : password.length < 8 ? 'The password needs at least 8 characters.' : '';
    if (err.textContent) return;
    b.disabled = true;
    const r = await call('/api/auth/signup', { username, password });
    b.disabled = false;
    if (!r.ok) { err.textContent = r.error || 'It did not work. Try again.'; return; }
    signedUp(r); go(1);
  });
}
function signedUp(r) {
  localStorage.setItem('nickseer_token', r.token);
  localStorage.setItem('nickseer_last_user', r.user.username);
  account = r.user.username;
}
const plexButton = (t) => `<button type="button" class="px-btn" id="suPlex" data-nav>${LOGOS.plex}<span>${t}</span></button>
    <p class="test-result bad" id="suErr" role="alert"></p>
    <div id="suServers"></div>`;
let plexText = '';
function wirePlex(text) {
  plexText = text;
  $('#suPlex').addEventListener('click', () => {
    if (stopPlex) { stopPlex(); stopPlex = null; label(); return; }
    $('#suErr').textContent = ''; $('#suServers').innerHTML = '';
    label('Waiting for Plex. Press to cancel');
    stopPlex = signInToPlex({
      done: (link, found) => { stopPlex = null; label(); servers(link, found); },
      failed: (m) => { stopPlex = null; label(); const e = $('#suErr'); if (e) e.textContent = m; }
    });
  });
}
const label = (t = plexText) => { const n = $('#suPlex span'); if (n) n.textContent = t; };

// ---- 2. Plex ----------------------------------------------------------------
function plexStep() {
  const body = $('#suBody');
  if (works.plex) return plexDone();
  body.innerHTML = `
    ${plexButton('Sign in with Plex')}
    <p class="su-hint">Use the account that owns the server. NickSeer finds the server and gets its token for you.</p>
    <details class="su-hand"><summary data-nav tabindex="0">Type the address and token myself</summary>
      <div class="st-box">
        ${input('suUrl', 'Address', cfg.services?.plex?.url, '192.168.1.100:32400', 'url')}
        ${input('suTok', 'Token', cfg.services?.plex?.token, '', 'text')}
      </div>
      <div class="st-test"><button type="button" class="st-btn" id="suHand" data-nav>Connect</button><span class="test-result" id="suHandErr" role="status"></span></div>
    </details>`;
  wirePlex('Sign in with Plex');
  $('#suHand').addEventListener('click', async () => {
    const url = address($('#suUrl').value), out = $('#suHandErr');
    out.className = 'test-result'; out.textContent = 'Connecting…';
    const r = await call('/api/settings/test/plex', { services: { plex: { url, token: $('#suTok').value.trim() } } });
    if (!r.ok) { out.className = 'test-result bad'; out.textContent = plain(r.error) + (isSelf(url) ? ' Inside Docker, "localhost" is NickSeer itself; use the address of the computer.' : ''); return; }
    works.plex = true; cfg.services.plex.url = url; cfg.services.plex.server = r.server;
    await readLibraries(); go(step);
  });
}
const input = (id, name, value, ph, mode) => `<div class="st-row"><div class="st-lbl"><label for="${id}">${name}</label></div><div class="st-ctl"><input class="st-in" id="${id}" value="${escHTML(value || '')}" placeholder="${ph}" inputmode="${mode}" autocomplete="off" autocapitalize="off" spellcheck="false"></div></div>`;

async function resume(link) {
  if (!$('#suServers')) return;
  label('Finishing with Plex…');
  const r = await finishPlex(link, link.at ? 1 : 8);
  label();
  if (!$('#suServers')) return;
  if (r.ok) servers(link, r); else if (!link.at) $('#suErr').textContent = r.error;
}
function servers(link, found) {
  const box = $('#suServers');
  if (!box) return;
  chooseServer(box, link, found, { setup: true, connected: async (r) => {
    // From here on NickSeer asks for a sign-in, and this is ours.
    if (r.session?.token) signedUp(r.session);
    works.plex = true;
    cfg.services.plex = { ...cfg.services.plex, url: r.url, server: r.server, selectedLibraries: r.selectedLibraries };
    plexInfo = { sections: r.sections, owned: r.owned };
    if (account) { go(1); return; }
    // A friend's server cannot make its visitor the admin of this NickSeer.
    progress();
    $('#suServers').innerHTML = `<p class="su-hint">Connected to ${escHTML(r.server)}. It belongs to someone else, so make your admin account with a name and password below.</p>`;
  } });
}
async function readLibraries() {
  const r = await call('/api/settings/plex/sections');
  plexInfo = { sections: r.sections || [], owned: true };
  if (r.server && !cfg.services.plex.server) cfg.services.plex.server = r.server;
}
function plexDone() {
  const p = cfg.services.plex, chosen = p.selectedLibraries || [];
  $('#suBody').innerHTML = `
    <div class="su-ok">${TICK}<div><b>Connected to ${escHTML(p.server || 'Plex')}</b><small>${account ? `You are signed in as ${escHTML(account)}, the admin.` : escHTML(p.url)}</small></div>
      <button type="button" class="st-btn small" id="suAgain" data-nav>Change</button></div>
    ${plexInfo?.owned === false ? '<p class="su-hint">This server belongs to someone else. Plex only gives watch history to the owner, so suggestions will know less.</p>' : ''}
    ${plexInfo?.sections?.length ? `<h2 class="su-h2">Libraries to use</h2><div class="st-box">${plexInfo.sections.map((x) => `
      <label class="st-row st-tog"><span class="st-lbl"><span class="st-t">${escHTML(x.title)}</span>${/^(movies|series)$/i.test(x.title) ? '' : `<small>${x.type === 'movie' ? 'Movies' : 'Series'}</small>`}</span>
        <input type="checkbox" role="switch" class="st-sw su-lib" value="${escHTML(x.key)}" ${!chosen.length || chosen.includes(String(x.key)) ? 'checked' : ''}></label>`).join('')}</div>` : ''}`;
  $('#suAgain').addEventListener('click', () => { works.plex = false; $('#suBody').innerHTML = ''; plexStep(); progress(); });
}
async function saveLibraries() {
  const all = [...host.querySelectorAll('.su-lib')], on = all.filter((x) => x.checked).map((x) => x.value);
  if (!all.length) return;
  if (!on.length) throw new Error('Leave at least one library on.');
  // Every library = an empty list, so libraries added later count too.
  const selectedLibraries = on.length === all.length ? [] : on;
  const r = await call('/api/settings/test/plex', { services: { plex: { selectedLibraries } } });
  if (!r.ok) throw new Error(plain(r.error));
  cfg.services.plex.selectedLibraries = selectedLibraries;
}

// ---- 3. TMDB ---------------------------------------------------------------
function tmdbStep() {
  const names = (() => { try { return new Intl.DisplayNames(['en'], { type: 'region' }); } catch { return { of: (c) => c }; } })();
  const here = /-([A-Z]{2})\b/.exec(navigator.language || '')?.[1];
  const region = works.tmdb || !COUNTRIES.includes(here) ? cfg.tmdb?.region || 'US' : here;
  $('#suBody').innerHTML = `
    ${works.tmdb ? '' : `<ol class="su-how">
      <li><a href="https://www.themoviedb.org/signup" target="_blank" rel="noopener">Make a free TMDB account</a>, or sign in.</li>
      <li>Open <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener">their API page</a> and ask for a key for personal use.</li>
      <li>Copy the API key, or the longer read token, and paste it here.</li></ol>`}
    <label class="su-label" for="suKey">TMDB key</label>
    <input class="st-in" id="suKey" value="${escHTML(cfg.tmdb?.readToken || cfg.tmdb?.apiKey || '')}" placeholder="Paste it here" autocomplete="off" autocapitalize="off" spellcheck="false">
    <p class="test-result${works.tmdb ? ' ok' : ''}" id="suKeyNote" role="status">${works.tmdb ? 'It works.' : ''}</p>
    <div class="su-posters" id="suPosters" hidden></div>
    <label class="su-label" for="suArea">Your country</label>
    <select class="st-in" id="suArea">${COUNTRIES.map((c) => [c, names.of(c)]).sort((a, b) => a[1].localeCompare(b[1])).map(([c, n]) => `<option value="${c}"${c === region ? ' selected' : ''}>${escHTML(n)}</option>`).join('')}</select>
    <p class="su-hint">For release dates and where to watch.</p>`;
  const key = $('#suKey'), note = $('#suKeyNote');
  let last = '', turn = 0;
  const test = async () => {
    const v = key.value.replace(/^bearer\s+/i, '').replace(/\s+/g, '');
    if (!v || v === last || v.startsWith('••••')) return;
    const kind = /^[0-9a-f]{32}$/i.test(v) ? 'apiKey' : v.startsWith('eyJ') && v.length > 100 ? 'readToken' : '';
    note.className = 'test-result bad';
    if (!kind) { note.textContent = 'This is not a TMDB key. A key has 32 letters and numbers; the read token starts with eyJ.'; return; }
    last = v; const mine = ++turn;
    note.className = 'test-result'; note.textContent = 'Checking…';
    // The other kind is emptied: the read token would win over a new key.
    const r = await call('/api/settings/test/tmdb', { tmdb: { apiKey: '', readToken: '', [kind]: v, region: $('#suArea')?.value } });
    if (mine !== turn || !note.isConnected) return;
    works.tmdb = !!r.ok;
    note.className = 'test-result ' + (r.ok ? 'ok' : 'bad');
    note.textContent = r.ok ? 'It works.' : plain(r.error);
    if (r.ok) { cfg.tmdb = { ...cfg.tmdb, apiKey: '', readToken: '', [kind]: '••••••••' + v.slice(-4), region: $('#suArea').value }; wall(); } else last = '';
    progress();
  };
  key.addEventListener('input', () => { clearTimeout(key._t); key._t = setTimeout(test, 350); });
  key.addEventListener('focus', () => key.select());
  $('#suArea').addEventListener('change', async (e) => {
    cfg.tmdb = { ...cfg.tmdb, region: e.target.value };
    if (works.tmdb) await call('/api/settings/test/tmdb', { tmdb: { region: e.target.value } });
  });
  if (works.tmdb) wall();
}
// This week's posters: the proof that the key works, and nicer to look at.
let posters = [];
async function wall() {
  const img = (p) => `<img src="${escHTML(p)}" alt="" loading="lazy" onerror="this.remove()">`;
  if (!$('.su-wall').children.length) $('.su-wall').innerHTML = STARTER_POSTERS.slice(0, 18).map(img).join('');
  if (!works.tmdb) return;
  if (!posters.length) posters = (await call('/api/public/backdrops')).posters || [];
  if (!posters.length) return;
  const strip = $('#suPosters');
  if (strip) { strip.innerHTML = posters.slice(0, 6).map(img).join(''); strip.hidden = false; }
}

// ---- 4 and 5. Services ------------------------------------------------------
function cards(ids) {
  const guess = (() => { try { return new URL(cfg.services.plex.url).hostname; } catch { return ''; } })();
  const home = /^(\d+\.){3}\d+$/.test(guess) ? guess : '';
  $('#suBody').innerHTML = ids.map((k) => {
    const s = SERVICES[k], c = cfg.services[k] || {};
    return `<section class="su-card" data-svc="${k}">
      <header><span class="su-logo">${LOGOS[k]}</span><div><b>${s.name}</b><small>${s.what}</small></div><span class="test-result${works[k] ? ' ok' : ''}" role="status">${works[k] ? 'Connected' : ''}</span></header>
      <div class="su-two">
        <div><label class="su-label" for="u-${k}">Address</label><input class="st-in" id="u-${k}" value="${escHTML(c.url || (home ? `http://${home}:${s.port}` : ''))}" placeholder="192.168.1.100:${s.port}" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false"></div>
        <div><label class="su-label" for="k-${k}">API key</label><input class="st-in" id="k-${k}" value="${escHTML(c.apikey || '')}" autocomplete="off" autocapitalize="off" spellcheck="false"></div>
      </div>
      <div class="su-act"><small>${s.where}</small><button type="button" class="st-btn" data-nav>${works[k] ? 'Check again' : 'Connect'}</button></div>
      <div class="su-two su-target" hidden></div>
    </section>`;
  }).join('');
  for (const k of ids) {
    const card = $(`[data-svc="${k}"]`), out = card.querySelector('.test-result'), btn = card.querySelector('.su-act .st-btn');
    const connect = async () => {
      const url = address($(`#u-${k}`).value), apikey = $(`#k-${k}`).value.trim();
      if (!url || !apikey) { out.className = 'test-result bad'; out.textContent = 'Fill in both boxes.'; return; }
      btn.disabled = true; out.className = 'test-result'; out.textContent = 'Connecting…';
      const r = await call('/api/settings/test/' + k, { services: { [k]: { url, apikey } } });
      if (!btn.isConnected) return;
      btn.disabled = false; works[k] = !!r.ok;
      out.className = 'test-result ' + (r.ok ? 'ok' : 'bad');
      out.textContent = r.ok ? 'Connected' : plain(r.error) + (isSelf(url) ? ' Inside Docker, "localhost" is NickSeer itself; use the address of the computer.' : '');
      btn.textContent = r.ok ? 'Check again' : 'Connect';
      if (r.ok) { cfg.services[k] = { ...cfg.services[k], url, apikey: '••••••••' + apikey.slice(-4) }; if (k === 'radarr' || k === 'sonarr') targets(k); }
      progress();
    };
    btn.addEventListener('click', connect);
    $(`#k-${k}`).addEventListener('keydown', (e) => { if (e.key === 'Enter') connect(); });
    if (works[k] && (k === 'radarr' || k === 'sonarr')) targets(k);
  }
}
async function targets(k) {
  const [q, f] = await Promise.all([call(`/api/settings/arr/${k}/profiles`), call(`/api/settings/arr/${k}/rootfolders`)]);
  const box = $(`[data-svc="${k}"] .su-target`);
  if (!box || !Array.isArray(q) || !Array.isArray(f)) return;
  const c = cfg.services[k];
  box.innerHTML = `<div><label class="su-label" for="q-${k}">Quality for new requests</label><select class="st-in" id="q-${k}">${q.map((p) => `<option value="${Number(p.id)}"${p.id === c.qualityProfileId ? ' selected' : ''}>${escHTML(p.name)}</option>`).join('')}</select></div>
    <div><label class="su-label" for="f-${k}">Folder</label><select class="st-in" id="f-${k}">${f.map((p) => `<option${p.path === c.rootFolder ? ' selected' : ''}>${escHTML(p.path)}</option>`).join('')}</select></div>`;
  box.hidden = false;
}
async function saveTargets() {
  for (const k of ['radarr', 'sonarr']) {
    const q = $(`#q-${k}`), f = $(`#f-${k}`);
    if (!works[k] || !q) continue;
    const pick = { qualityProfileId: Number(q.value) || null, rootFolder: f.value };
    const r = await call('/api/settings/test/' + k, { services: { [k]: pick } });
    if (!r.ok) throw new Error(plain(r.error));
    Object.assign(cfg.services[k], pick);
  }
}

// ---- 6. Finish --------------------------------------------------------------
function endStep() {
  const rows = [['plex', 'Plex', 1], ['tmdb', 'Movie details from TMDB', 2], ['radarr', 'Radarr', 3], ['sonarr', 'Sonarr', 3], ['tautulli', 'Tautulli', 4], ['sabnzbd', 'SABnzbd', 4]];
  $('#suBody').innerHTML = `
    ${!works.tmdb ? '<p class="su-warn">Without the TMDB key the pages stay empty. You can go back and add it now.</p>' : ''}
    <div class="st-box">${rows.map(([k, n, at]) => `<div class="su-sum"><span class="su-logo">${LOGOS[k]}</span><b>${n}</b>
      ${works[k] ? `<span class="test-result ok">${TICK} Connected</span>` : `<button type="button" class="st-btn small" data-nav data-to="${at}">Set up</button>`}</div>`).join('')}</div>
    <p class="su-hint big">You sign in as <b>${escHTML(account)}</b>. ${works.plex ? 'Friends who share your Plex can sign in with their own Plex account. Theirs is made the first time they do, and each gets their own Home.' : 'You can add more people in Settings, under Users.'}</p>
    <p class="su-hint">Later, in Settings: messages on Telegram or Discord, requests from Plex watchlists, Requestrr, and AI suggestions.</p>`;
  host.querySelectorAll('[data-to]').forEach((b) => b.addEventListener('click', () => go(Number(b.dataset.to))));
}
async function finish() {
  const r = await call('/api/settings', { app: {} });
  if (!r.ok) throw new Error(r.error || 'Could not save. Try again.');
  try { sessionStorage.clear(); if (account) localStorage.setItem('nickseer_profile', JSON.stringify({ id: account, name: account })); } catch { /* ignore */ }
  location.replace('/');
}

document.addEventListener('nav:back', () => { if (host?.querySelector('.su') && !host.classList.contains('hidden')) go(step - 1); });

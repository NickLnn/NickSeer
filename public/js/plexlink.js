// plexlink.js — "Sign in with Plex" to connect the server (first-run setup and
// Settings › Plex). The server keeps the token; this page only sees names.
//
// Computer: Plex opens in a small window and this page waits for it.
// Phone and installed app: this page itself goes to Plex and comes back with
// ?plexlink=…, because a page in the background is frozen there.
import { escHTML } from './util.js';

const KEY = 'nickseer_plex_link', KEEP_MS = 10 * 60 * 1000;
const PLEX = '/api/settings/plex/signin';
const auth = () => { const t = localStorage.getItem('nickseer_token'); return t ? { Authorization: 'Bearer ' + t } : {}; };

async function ask(path, body) {
  const res = await fetch(path, body
    ? { method: 'POST', headers: { 'Content-Type': 'application/json', ...auth() }, body: JSON.stringify(body) }
    : { headers: auth() });
  const r = await res.json().catch(() => ({ ok: false, error: 'NickSeer did not answer. Try again.' }));
  r.status = res.status;
  return r;
}

const onPhone = () => {
  try {
    return navigator.standalone === true || matchMedia('(display-mode: standalone)').matches || matchMedia('(pointer: coarse)').matches
      || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
  } catch { return false; }
};
const forget = () => { try { localStorage.removeItem(KEY); } catch { /* ignore */ } };

const checkLink = (link) => ask(`${PLEX}/${encodeURIComponent(link.id)}?state=${encodeURIComponent(link.state)}`);

// Starts it. Calls done(link, { account, servers }) or failed(message).
// Returns a function that stops waiting.
export function signInToPlex({ done, failed }) {
  const phone = onPhone();
  let stopped = false, win = null;
  // (win.closed is no use here: NickSeer's own security headers cut the tie to
  // a window on another site over https, and it then always says "closed".)
  // A window may only be opened during the click itself, so: empty first.
  if (!phone) { try { win = window.open('', '_blank', 'width=820,height=740'); } catch { win = null; } }
  const close = () => { try { win?.close(); } catch { /* ignore */ } };
  const stop = () => { stopped = true; forget(); close(); };
  const fail = (m) => { if (!stopped) { stop(); failed(m); } };
  (async () => {
    let link;
    try { link = await ask(PLEX, { forwardUrl: location.origin + (win ? '/?plexwin=1' : '/') }); } catch { return fail('NickSeer did not answer. Try again.'); }
    if (stopped) return;
    if (!link.ok) return fail(link.error || 'Plex did not answer. Try again.');
    try { localStorage.setItem(KEY, JSON.stringify({ id: link.id, state: link.state, at: Date.now() })); } catch { /* the address carries it too */ }
    if (phone || !win) { location.href = link.authUrl; return; }
    try { win.location.href = link.authUrl; } catch { location.href = link.authUrl; return; }
    const until = Date.now() + 5 * 60 * 1000;
    while (!stopped) {
      if (Date.now() > until) return fail('That took too long. Try again.');
      let r = null;
      try { r = await checkLink(link); } catch { /* one missed answer is fine */ }
      if (stopped) return;
      if (r?.ok && !r.pending) { stop(); return done(link, r); }
      if (r && (r.status === 403 || r.status === 401)) return fail(r.error || 'Plex sign-in failed. Try again.');
      await new Promise((ok) => setTimeout(ok, 1500));
    }
  })();
  return stop;
}

// Called first thing when the app starts. Takes ?plexlink= off the address.
// { popup: true } = this is the small window; the page behind it goes on.
export function returnedFromPlex() {
  let link = null;
  try {
    const u = new URL(location.href);
    const id = u.searchParams.get('plexlink'), state = u.searchParams.get('plexlinkstate');
    if (!id || !state) return null;
    link = { id, state };
    link.popup = u.searchParams.get('plexwin') === '1';
    for (const k of ['plexlink', 'plexlinkstate', 'plexwin']) u.searchParams.delete(k);
    history.replaceState(history.state, '', u.pathname + u.search + u.hash);
  } catch { return null; }
  if (link.popup) {
    try { window.close(); } catch { /* ignore */ }
    // Browsers do not always allow that.
    document.body.innerHTML = '<div class="fv"><div class="fv-card"><img src="/favicon.svg" alt="" width="52" height="52"><h1>Plex is connected</h1><p>You can close this window and go back to NickSeer.</p></div></div>';
  }
  return link;
}
// Left for Plex on a phone and came back some other way.
export function pendingPlex() {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (p?.id && p.state && Date.now() - p.at < KEEP_MS) return p;
  } catch { /* ignore */ }
  forget();
  return null;
}
// The sign-in was just approved, so Plex gets a few seconds to say so.
export async function finishPlex(link, tries = 8) {
  for (let i = 0; i < tries; i++) {
    const r = await checkLink(link).catch(() => null);
    if (r?.ok && !r.pending) { forget(); return r; }
    if (r && (r.status === 403 || r.status === 401)) { forget(); return { ok: false, error: r.error }; }
    if (i < tries - 1) await new Promise((ok) => setTimeout(ok, 1500));
  }
  return { ok: false, error: 'Plex did not confirm the sign-in. Try again.' };
}

// Draws the servers to choose from into `box` and connects the chosen one.
// One own server: nothing to choose, it is connected at once.
export function chooseServer(box, link, found, { setup = false, connected }) {
  const servers = [...(found.servers || [])].sort((a, b) => b.owned - a.owned);
  if (!servers.length) {
    box.innerHTML = `<p class="st-empty bad">No Plex server on the account ${escHTML(found.account?.name || '')}. Sign in with the account that owns the server.</p>`;
    return;
  }
  box.innerHTML = `<div class="st-box px-list">${servers.map((s, i) => `
      <div class="st-row px-row"><div class="st-lbl"><span class="st-t">${escHTML(s.name)}</span><small>${s.owned ? 'Your server' : 'Shared with you'}</small></div>
        <button type="button" class="st-btn" data-nav data-i="${i}">Use this one</button></div>`).join('')}</div>
    <div class="px-more"></div>`;
  const more = box.querySelector('.px-more');
  const buttons = [...box.querySelectorAll('[data-i]')];
  const connect = async (s, address) => {
    buttons.forEach((b) => { b.disabled = true; });
    more.innerHTML = `<p class="st-under" role="status">Connecting to ${escHTML(s.name)}…</p>`;
    const r = await ask(`${PLEX}/${encodeURIComponent(link.id)}/use`, { state: link.state, server: s.id, address, setup }).catch(() => ({ ok: false, error: 'NickSeer did not answer. Try again.' }));
    buttons.forEach((b) => { b.disabled = false; });
    if (r.ok) { connected(r, found.account); return; }
    more.innerHTML = `<p class="st-empty bad" role="alert">${escHTML(r.error || 'Could not connect.')}</p>${r.unreachable ? `
      <div class="st-pair"><input class="st-in" id="pxAddress" aria-label="Server address" placeholder="192.168.1.100:32400" value="${escHTML(address || '')}" autocomplete="off" autocapitalize="off" spellcheck="false" inputmode="url">
        <button type="button" class="st-btn go" data-nav id="pxTry">Connect</button></div>` : ''}`;
    const input = more.querySelector('#pxAddress');
    more.querySelector('#pxTry')?.addEventListener('click', () => { if (input.value.trim()) connect(s, input.value.trim()); });
    input?.addEventListener('keydown', (e) => { if (e.key === 'Enter' && input.value.trim()) connect(s, input.value.trim()); });
  };
  buttons.forEach((b) => b.addEventListener('click', () => connect(servers[b.dataset.i])));
  const own = servers.filter((s) => s.owned);
  if (own.length === 1 && servers.length === 1) connect(own[0]);
}

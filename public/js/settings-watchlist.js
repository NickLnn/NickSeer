// settings-watchlist.js — Settings → Watchlist Requests. Pick whose Plex
// watchlist becomes requests. Saves by itself (POST /api/settings/watchlist),
// separately from the Settings page's own Save button.
import { escHTML, toast, authToken } from './util.js';

const URL_ = '/api/settings/watchlist';
async function call(path = '', body) {
  const t = authToken();
  try {
    const r = await fetch(URL_ + path, {
      method: body ? 'POST' : 'GET',
      headers: { ...(t ? { Authorization: 'Bearer ' + t } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    return await r.json();
  } catch (e) { return { ok: false, error: e.message }; }
}

const ago = (ts) => { const m = Math.round((Date.now() - ts) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };

function personRow(p) {
  const how = p.method === 'own' ? 'Signed in with Plex' : p.method === 'friend' ? 'Plex friend' : 'Not found on Plex right now';
  const bits = [how];
  if (!p.account && p.method) bits.push('no NickSeer account');
  if (p.on && p.count != null) bits.push(`${p.count} on the watchlist`);
  const warn = p.on ? (p.error || p.note) : '';
  return `<label class="wl-row">
    <input type="checkbox" class="wl-cb" value="${escHTML(p.id)}" ${p.on ? 'checked' : ''}>
    <span class="wl-main"><b>${escHTML(p.name)}</b><small>${escHTML(bits.join(' · '))}</small>${warn ? `<small class="wl-warn">${escHTML(warn)}</small>` : ''}</span>
  </label>`;
}

function paint(pane, d) {
  if (!d.ok) { pane.innerHTML = `<div class="req-note bad">${escHTML(d.error || 'Could not load the watchlist settings.')}</div>`; return; }
  const last = d.last ? `Last check ${ago(d.last.at)}${d.last.error ? ' — ' + d.last.error : d.last.requested ? ` — ${d.last.requested} new request${d.last.requested === 1 ? '' : 's'}` : ' — nothing new'}` : 'Not checked yet';
  pane.innerHTML = `
    <label class="wl-row wl-master">
      <input type="checkbox" id="wlOn" ${d.enabled ? 'checked' : ''}>
      <span class="wl-main"><b>Turn watchlists into requests</b><small>Checked every ${Number(d.everyMinutes) || 5} minutes. You approve each one before anything downloads.</small></span>
    </label>
    ${d.error ? `<div class="req-note bad">${escHTML(d.error)}</div>` : ''}
    <div class="wl-h"><span>People to include</span>${d.people.length > 1 ? '<button type="button" class="btn btn-ghost" id="wlAll">Select all</button>' : ''}</div>
    <div class="wl-list">${d.people.map(personRow).join('') || '<div class="wl-empty">No Plex friends found.</div>'}</div>
    <p class="wl-hint">Titles already on someone's watchlist when you include them are not requested, only ones added later. Turning a person off and on again starts fresh.</p>
    <div class="wl-foot">
      <button type="button" class="btn btn-gold" id="wlSave">Save watchlist settings</button>
      ${d.enabled ? '<button type="button" class="btn btn-ghost" id="wlRun">Check now</button>' : ''}
      <span class="wl-last">${escHTML(d.enabled ? last : 'Off')}</span>
    </div>`;
  const boxes = () => [...pane.querySelectorAll('.wl-cb')];
  const go = async (btn, busy, path, body, done) => {
    btn.disabled = true; const label = btn.textContent; btn.textContent = busy;
    const r = await call(path, body);
    if (!pane.isConnected) return;
    if (r.ok) { toast(done(r), 'ok'); paint(pane, r); }
    else { btn.disabled = false; btn.textContent = label; toast(r.error || 'No answer from NickSeer', 'bad'); }
  };
  pane.querySelector('#wlAll')?.addEventListener('click', () => boxes().forEach((b) => { b.checked = true; b.dispatchEvent(new Event('change', { bubbles: true })); }));
  pane.querySelector('#wlSave').addEventListener('click', (e) => {
    const enabled = pane.querySelector('#wlOn').checked;
    const people = boxes().filter((b) => b.checked).map((b) => b.value);
    if (enabled && !people.length) { toast('Pick at least one person', 'bad'); return; }
    go(e.currentTarget, 'Saving…', '', { enabled, people }, () => (enabled ? 'Watchlist requests are on' : 'Watchlist requests are off'));
  });
  pane.querySelector('#wlRun')?.addEventListener('click', (e) => go(e.currentTarget, 'Checking…', '/run', {}, (r) => (r.last?.requested ? `${r.last.requested} new request${r.last.requested === 1 ? '' : 's'}` : 'Nothing new')));
}

export async function loadWatchlist() {
  const pane = document.getElementById('watchlistPane');
  if (!pane) return;
  const d = await call();
  if (pane.isConnected) paint(pane, d);
}

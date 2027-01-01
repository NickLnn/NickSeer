// Trakt (trakt.tv), each person's own account: connecting it, and sending
// "Seen it" there. The server holds the keys (services/trakt.js).
import { el, api, toast } from './util.js';
import { applyScrollLock, releaseScrollLock } from './overlay.js';

export const TRAKT_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 9.5A9 9 0 1 1 15 3.5"/><path d="m8 11.5 3.5 3.5L21 5.5"/></svg>';
const post = (path, body) => api('/api/mine/trakt/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).catch(() => ({ error: 'NickSeer is not reachable right now.' }));
const shownAs = () => { try { return String(JSON.parse(localStorage.getItem('nickseer_profile') || '{}')?.name || ''); } catch { return ''; } };

let known = null;
export const traktState = (force) => (known && !force ? known : (known = api('/api/mine/trakt', { force: true }).catch(() => ({}))));
document.addEventListener('view:changed', () => { known = null; });

// ---- the window ----
let box = null, before = null, turn = 0, onClose = null;
const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
function close() {
  if (!box) return;
  turn++; box.remove(); box = null; releaseScrollLock('trakt'); document.removeEventListener('keydown', onKey, true);
  before?.focus?.({ preventScroll: true });
  const f = onClose; onClose = null; f?.();
}
function open(label) {
  close(); before = document.activeElement;
  const card = el('div', { class: 'rp-card tk', tabindex: '-1', role: 'dialog', 'aria-modal': 'true', 'aria-label': label });
  box = el('div', { class: 'rp' }, [el('div', { class: 'rp-back', onclick: close }), card]);
  document.body.append(box); applyScrollLock('trakt'); document.addEventListener('keydown', onKey, true); card.focus({ preventScroll: true });
  return card;
}
const shut = () => el('button', { class: 'rp-x', type: 'button', 'data-nav': '', 'aria-label': 'Close', onclick: close }, '✕');
const b = (text, cls, onclick) => el('button', { class: 'hb-b ' + cls, type: 'button', 'data-nav': '', onclick }, text);
const many = (n, one, more) => `${Number(n || 0).toLocaleString('en-US')} ${n === 1 ? one : more}`;
const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 2 ? 'just now' : m < 60 ? `${m} minutes ago` : m < 2880 ? `${Math.max(1, Math.round(m / 60))} ${m < 90 ? 'hour' : 'hours'} ago` : `${Math.round(m / 1440)} days ago`; };
const NOTE = () => el('p', { class: 'tk-note' }, 'NickSeer uses Trakt but is not endorsed or certified by Trakt.');

export async function openTrakt() {
  const card = open('Trakt'), me = turn;
  card.replaceChildren(shut(), el('h2', {}, 'Trakt'), el('p', { class: 'lb-wait' }, 'Loading…'));
  const s = await traktState(true);
  if (me !== turn) return;
  if (s.error || s.ready == null) return card.replaceChildren(shut(), el('h2', {}, 'Trakt'), el('p', {}, s.error || 'NickSeer was just updated. Restart it to use this.'));
  s.connected && !s.broken ? connected(card, s) : intro(card, s);
}
function intro(card, s, trouble) {
  card.replaceChildren(shut(), el('h2', {}, s.broken ? 'Connect Trakt again' : 'Connect your Trakt'), el('p', { class: 'rp-t' }, s.broken ? 'Trakt ended the connection. Nothing is lost.' : 'Only yours. Nobody else in NickSeer sees it.'),
    el('ul', { class: 'tk-l' }, [el('li', {}, '“Seen it” in NickSeer goes to your Trakt history, without a date.'), el('li', {}, 'What you watched on Trakt is not suggested on your Home any more.')]),
    trouble ? el('p', { class: 'tk-bad', role: 'alert' }, trouble) : null, el('div', { class: 'tk-b' }, [b('Get a code', 'go', () => code(card)), s.connected ? b('Disconnect', 'no', () => leave(card)) : null].filter(Boolean)), NOTE());
}
async function code(card) {
  const me = turn;
  card.querySelectorAll('.tk-b button').forEach((x) => { x.disabled = true; });
  const d = await post('connect');
  if (me !== turn) return;
  if (d.error) return intro(card, {}, d.error);
  const copy = navigator.clipboard ? b('Copy', '', () => navigator.clipboard.writeText(d.code).then(() => toast('Code copied'), () => toast('Could not copy it', 'bad'))) : null;
  card.replaceChildren(shut(), el('h2', {}, 'Type this code on Trakt'), el('p', { class: 'rp-t' }, 'Open the page, sign in to Trakt there and type the code.'),
    el('div', { class: 'tk-code' }, [el('b', { 'aria-label': `Code: ${[...d.code].join(' ')}` }, d.code), copy].filter(Boolean)),
    el('div', { class: 'tk-b' }, [el('a', { class: 'hb-b go', href: d.url, target: '_blank', rel: 'noopener noreferrer', 'data-nav': '' }, 'Open Trakt')]),
    el('p', { class: 'tk-addr' }, `On another device: ${d.url.replace(/^https:\/\//, '')}`),
    el('p', { class: 'tk-wait', role: 'status' }, `Waiting for you. The code works for ${d.minutes} minutes.`));
  const end = Date.now() + d.minutes * 60000;
  while (me === turn && Date.now() < end) {
    await new Promise((r) => setTimeout(r, d.every * 1000 + 250));
    if (me !== turn) return;
    const r = await post('check');
    if (me !== turn) return;
    if (r.now === 'ok') { known = null; document.dispatchEvent(new CustomEvent('trakt:changed')); return connected(card, r, true); }
    if (r.now === 'no') return intro(card, {}, 'You said no on Trakt. Nothing was connected.');
    if (r.now === 'late') break;
  }
  if (me === turn) intro(card, {}, 'The code is too old. Get a new one.');
}
function connected(card, s, fresh) {
  const line = (k, v) => el('div', {}, [el('span', {}, k), el('b', {}, v)]);
  card.replaceChildren(shut(), el('h2', {}, fresh ? 'Trakt is connected' : 'Trakt'), el('p', { class: 'rp-t' }, s.name ? `Connected as ${s.name}` : 'Connected'),
    el('div', { class: 'tk-s' }, [line('Watched there', `${many(s.movies, 'film', 'films')}, ${many(s.series, 'series', 'series')}`), line('Last read', s.at ? ago(s.at) : 'Not yet'), s.waiting ? line('Waiting to be sent', String(s.waiting)) : null].filter(Boolean)),
    el('p', { class: 'tk-addr' }, 'These are not suggested on your Home. New ones are read about every hour while you use NickSeer.'),
    el('div', { class: 'tk-b' }, [fresh ? b('Done', 'go', close) : b('Read again now', '', async (e) => {
      const me = turn; e.currentTarget.disabled = true; const r = await post('read'); if (me !== turn) return;
      if (r.error) toast(r.error, 'bad'); else { document.dispatchEvent(new CustomEvent('trakt:changed')); toast('Read from Trakt'); }
      connected(card, r.error ? s : r);
    }), b('Disconnect', 'no', () => leave(card))]), NOTE());
}
async function leave(card) {
  const me = turn, r = await post('disconnect');
  known = null; document.dispatchEvent(new CustomEvent('trakt:changed'));
  if (r.error) return toast(r.error, 'bad');
  toast('Trakt is disconnected');
  if (me === turn) intro(card, r);
}

// ---- "Seen it", pressed or taken back ----
let asking = '';
const ask = (c) => new Promise((done) => {
  const card = open('Mark the whole series on Trakt?');
  let all = false;
  asking = `${c.media}:${c.id}`; onClose = () => { asking = ''; done(all); };
  card.replaceChildren(shut(), el('h2', {}, 'Mark every episode on Trakt?'), el('p', { class: 'rp-t' }, c.title || ''),
    el('p', {}, 'NickSeer has it as seen already. Trakt would get every episode that is out.'),
    el('div', { class: 'tk-b' }, [b('Mark every episode', 'go', () => { all = true; close(); }), b('Only in NickSeer', '', close)]));
});
export async function traktSeen(c, on) {
  const key = `${c.media}:${c.id}`;
  if (!on && asking === key) return close();
  const s = await traktState(), who = shownAs();
  if (!s.connected || who.toLowerCase() !== String(s.me || '').toLowerCase()) return;
  let r = await post('seen', { who, media: c.media, id: c.id, on });
  if (r.now === 'ask') { if (!await ask(c)) return; r = await post('seen', { who, media: c.media, id: c.id, on, all: true }); }
  const said = { added: 'Also on Trakt', already: 'Trakt had it already', removed: 'Taken out of Trakt too', kept: 'It stays on Trakt, so Home still leaves it out', missing: 'Trakt does not know this title', refused: 'Trakt did not accept it', later: 'Trakt does not answer. NickSeer tries again later.' }[r.now];
  if (r.error) toast(`Not sent to Trakt: ${r.error}`, 'bad'); else if (said) toast(said, ['refused'].includes(r.now) ? 'bad' : 'ok', 4200);
}

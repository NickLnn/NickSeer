// report.js: "Report a problem" on the page of a title you own. The admins get
// it, and whoever sent it hears back.
import { el, api, toast } from './util.js';
import { applyScrollLock, releaseScrollLock } from './overlay.js';

let box = null, before = null;
const close = () => { if (!box) return; box.remove(); box = null; releaseScrollLock('report'); document.removeEventListener('keydown', onKey, true); before?.focus?.({ preventScroll: true }); };
const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
const send = (path, body) => api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).catch(() => ({ error: 'NickSeer is not reachable right now.' }));

window.openReport = async ({ id, media, title, seasons = [] }) => {
  close(); before = document.activeElement;
  const card = el('div', { class: 'rp-card', tabindex: '-1', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Report a problem' }, [el('p', { class: 'lb-wait' }, 'Loading…')]);
  box = el('div', { class: 'rp' }, [el('div', { class: 'rp-back', onclick: close }), card]);
  document.body.append(box); applyScrollLock('report'); document.addEventListener('keydown', onKey, true);
  const mine = box, d = await api(`/api/mine/problems?media=${media}&id=${id}`, { force: true }).catch(() => ({ error: 'NickSeer is not reachable right now.' }));
  if (box !== mine) return;
  const head = [el('button', { class: 'rp-x', type: 'button', 'data-nav': '', 'aria-label': 'Close', onclick: close }, '✕'), el('h2', {}, 'Report a problem'), el('p', { class: 'rp-t' }, title)];
  if (!d.kinds && !d.error) return card.replaceChildren(...head, el('p', {}, 'NickSeer was just updated. Restart it to use this page.'));
  if (d.error) return card.replaceChildren(...head, el('p', {}, d.error));
  let kind = '';
  const kinds = el('div', { class: 'rp-kinds', role: 'radiogroup', 'aria-label': 'What is wrong?' }, Object.entries(d.kinds).map(([k, t]) => el('button', { type: 'button', role: 'radio', 'data-nav': '', 'aria-checked': 'false', onclick: (e) => { kind = k; kinds.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b === e.currentTarget))); go.disabled = false; } }, t)));
  const count = (s) => Number(s.episode_count) || 0, list = seasons.filter((s) => s.season_number > 0 && count(s));
  const ep = el('select', { 'aria-label': 'Episode', 'data-nav': '', hidden: '' });
  const se = el('select', { 'aria-label': 'Season', 'data-nav': '', onchange: () => { const s = list.find((x) => String(x.season_number) === se.value); ep.hidden = !s; ep.replaceChildren(el('option', { value: '' }, 'Every episode'), ...Array.from({ length: s ? count(s) : 0 }, (_, i) => el('option', { value: String(i + 1) }, `Episode ${i + 1}`))); } }, [el('option', { value: '' }, 'The whole series'), ...list.map((s) => el('option', { value: String(s.season_number) }, `Season ${s.season_number}`))]);
  const note = el('textarea', { rows: '3', maxlength: '500', placeholder: 'More about it (not needed)', 'aria-label': 'More about it', 'data-nav': '' });
  const go = el('button', { class: 'lb-btn go', type: 'button', 'data-nav': '', disabled: '', onclick: async () => {
    go.disabled = true; go.textContent = 'Sending…';
    const r = await send('/api/mine/problems', { id, media, kind, note: note.value, ...(media === 'tv' && se.value ? { season: Number(se.value), ...(ep.value ? { episode: Number(ep.value) } : {}) } : {}) });
    if (r.error) { go.disabled = false; go.textContent = 'Send'; return toast(r.error, 'bad'); }
    close(); toast(r.again ? 'You already reported this. It is still being looked at.' : 'Sent. You will hear when it is solved.', 'ok');
  } }, 'Send');
  const had = d.problems.slice(0, 3).map((p) => el('li', {}, [
    el('span', {}, `${d.kinds[p.kind]}${p.season != null ? `, season ${p.season}${p.episode != null ? ` episode ${p.episode}` : ''}` : ''}`),
    el('small', {}, p.status === 'open' ? 'Being looked at' : `${p.status === 'fixed' ? 'Fixed' : 'Cannot be fixed'}${p.reply ? `: “${p.reply}”` : ''}`),
    p.status === 'open' ? el('button', { type: 'button', 'data-nav': '', onclick: async (e) => { const li = e.target.closest('li'), r = await send(`/api/mine/problems/${p.id}/withdraw`); if (r.error) toast(r.error, 'bad'); else li.remove(); } }, 'Take back') : null
  ]));
  card.replaceChildren(...head, ...(had.length ? [el('ul', { class: 'rp-had', 'aria-label': 'Your earlier reports' }, had)] : []), kinds, ...(media === 'tv' && list.length ? [el('div', { class: 'rp-ep' }, [se, ep])] : []), note, go);
  card.focus({ preventScroll: true });
};
document.addEventListener('nav:back', close);

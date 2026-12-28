// firstvisit.js — shown once to a new person right after their first sign-in:
// what NickSeer is for, in three lines. The server remembers it was seen
// (auth.js isNew), so it does not come back on another device.
import { el, authToken } from './util.js';

const icon = (d) => `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const FIND = icon('<path d="M3 11l9-7 9 7"/><path d="M5.500 9.500V20h13V9.500"/><path d="M10 20v-5.500h4V20"/>');
const ASK = icon('<path d="M12 5v14M5 12h14"/>');
const PHONE = icon('<rect x="6.500" y="2.500" width="11" height="19" rx="2.500"/><path d="M11 18.500h2"/>');

export function showFirstVisit({ name, approvals }) {
  return new Promise((done) => {
    const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
    const item = (svg, title, text) => el('li', {}, [el('span', { class: 'fv-ic', html: svg }), el('div', {}, [el('b', {}, title), el('p', {}, text)])]);
    const box = el('div', { class: 'fv', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'fvTitle' });
    const start = el('button', { class: 'lg-b go', type: 'button', 'data-nav': '', onclick: () => {
      const t = authToken();
      fetch('/api/auth/welcomed', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: '{}' }).catch(() => { /* shown again next time */ });
      box.remove(); done();
    } }, 'Start');
    box.append(el('div', { class: 'fv-card' }, [
      el('img', { src: '/favicon.svg', alt: '', width: '52', height: '52' }),
      el('h1', { id: 'fvTitle' }, `Welcome, ${name}`),
      el('ul', {}, [
        item(FIND, 'Find something to watch', 'Home is your own page. It learns from what you watch, and nobody else changes it.'),
        item(ASK, 'Ask for what is missing', approvals ? 'Press Request on any movie or series. Once it is approved, it downloads and appears in Plex.' : 'Press Request on any movie or series, and it appears in Plex when it is ready.'),
        installed ? null : item(PHONE, 'Keep it on your phone', 'Add NickSeer to your home screen from the browser\'s Share or menu button. It then opens like an app.')
      ]),
      start
    ]));
    document.body.append(box);
    start.focus({ preventScroll: true });
  });
}

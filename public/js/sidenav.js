// sidenav.js: the menu on the left of computers, tablets and TVs (new design).
//
// The buttons are the same ones as in the old top menu, only placed on the left
// by CSS (pages.css), so every page that listens to its button keeps working.
// Here: open or icons only, names on hover while closed, the two counts, and the
// name and picture on the profile button. Phones and the previous design never
// show any of it.
import { escHTML } from './util.js';

const root = document.documentElement, btn = document.getElementById('sideBtn'), nav = document.getElementById('sideNav');
const wide = matchMedia('(min-width: 769px)'), roomy = matchMedia('(min-width: 1100px)');
const isSide = () => wide.matches && root.classList.contains('ns-look') && root.dataset.menu !== 'top';
const token = () => localStorage.getItem('nickseer_token') || '';
const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };

if (btn && nav) {
  // ---- open or icons only ----
  const paint = () => { const open = root.dataset.side === 'open'; btn.setAttribute('aria-expanded', String(open)); btn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu'); tip(null); };
  const set = (open, keep = true) => {
    root.dataset.side = open ? 'open' : 'shut'; paint();
    // On a small window the open menu lies over the page: that is not a choice to keep.
    if (keep && roomy.matches) try { localStorage.setItem('ns_side', open ? 'open' : 'shut'); } catch { /* private mode */ }
  };
  btn.addEventListener('click', (e) => { e.stopPropagation(); set(root.dataset.side !== 'open'); });
  roomy.addEventListener('change', () => { let saved = null; try { saved = localStorage.getItem('ns_side'); } catch { /* private mode */ } set(roomy.matches && (saved || (innerWidth < 1400 ? 'shut' : 'open')) === 'open', false); });
  const over = () => isSide() && !roomy.matches && root.dataset.side === 'open';
  document.addEventListener('click', (e) => { if (over() && !e.target.closest('#sideBtn')) set(false, false); });
  document.addEventListener('nav:back', (e) => { if (over()) { e.stopImmediatePropagation(); set(false, false); btn.focus(); } }, true);

  // ---- the name of an icon, while the menu is closed ----
  let tipEl = null;
  function tip(b) {
    if (!b || !isSide() || root.dataset.side === 'open') { if (tipEl) tipEl.hidden = true; return; }
    const text = (b.matches('.nav-link') && b.querySelector('span')?.textContent) || b.dataset.name || b.getAttribute('aria-label') || '';
    if (!tipEl) { tipEl = document.createElement('div'); tipEl.className = 'side-tip'; tipEl.setAttribute('aria-hidden', 'true'); document.querySelector('.topbar').append(tipEl); }
    tipEl.textContent = text; tipEl.hidden = !text;
    // The page itself is enlarged on big screens: measure in its own units.
    const k = b.getBoundingClientRect().height / b.offsetHeight || 1, r = b.getBoundingClientRect();
    tipEl.style.top = (r.top + r.height / 2) / k + 'px';
  }
  const ITEMS = '.nav-link, #sideBtn, #settingsBtn, #profileBtn';
  for (const [on, off] of [['mouseover', 'mouseout'], ['focusin', 'focusout']]) {
    document.addEventListener(on, (e) => { const b = e.target.closest?.(ITEMS); if (b && b.closest('.topbar')) tip(b); });
    document.addEventListener(off, (e) => { if (e.target.closest?.(ITEMS)) tip(null); });
  }

  // ---- how many are watching, how many requests wait (admins) ----
  const count = (name, n) => { const e = nav.querySelector(`[data-n="${name}"]`); if (!e) return; e.hidden = !(n > 0); e.textContent = n > 99 ? '99+' : String(n || ''); const b = e.closest('button'); if (n > 0) b.setAttribute('aria-label', `${b.querySelector('span').textContent}, ${n} ${name === 'live' ? 'watching now' : 'waiting'}`); else b.removeAttribute('aria-label'); };
  const ask = (path) => fetch(path, { headers: token() ? { Authorization: 'Bearer ' + token() } : {} }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const shown = (view) => { const b = nav.querySelector(`[data-view="${view}"]`); return !!b && b.style.display !== 'none'; };
  let busy = false;
  async function counts() {
    if (busy || document.hidden || !isSide()) return;
    busy = true;
    try {
      const [live, reqs] = await Promise.all([shown('live') ? ask('/api/discover/live/now') : null, shown('requests') ? ask('/api/requests') : null]);
      count('live', live?.sessions?.length || 0);
      count('requests', reqs?.admin ? (reqs.requests || []).filter((r) => r.status === 'pending').length : 0);
    } finally { busy = false; }
  }
  setTimeout(counts, 2500); setInterval(counts, 60000);
  document.addEventListener('requests:changed', () => setTimeout(counts, 600));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) counts(); });
  // The Live page has just asked: no need to ask again.
  document.addEventListener('live:count', (e) => count('live', e.detail));

  // ---- profile button: name, and the picture from Plex when there is one ----
  let last = '';
  async function me() {
    const b = document.getElementById('profileBtn'); if (!b) return;
    const p = read('nickseer_profile'), name = p?.name || '';
    if (b.dataset.name !== (name || 'Profile')) b.dataset.name = name || 'Profile';
    if (name + token() === last) return; last = name + token();
    const got = name && name !== 'Everyone' ? await ask('/api/auth/profiles') : null;
    const mine = (got?.profiles || []).find((x) => [x.name, x.username, x.id].some((v) => v && String(v).toLowerCase() === name.toLowerCase()));
    const url = /^https?:\/\//.test(mine?.thumb || '') ? mine.thumb : '';
    const el = document.getElementById('profileBtn'); if (!el) return;
    el.querySelector('.side-face')?.remove();
    if (url) { el.insertAdjacentHTML('beforeend', `<img class="side-face" src="${escHTML(url)}" alt="" referrerpolicy="no-referrer">`); el.querySelector('.side-face').addEventListener('error', (e) => e.target.remove(), { once: true }); }
  }
  // menu.js puts a fresh button in place shortly after the page opens.
  me(); setTimeout(me, 800); setTimeout(() => { last = ''; me(); }, 1600); setInterval(me, 5000);
  document.addEventListener('view:changed', me);
  document.addEventListener('menu:place', () => { tip(null); if (isSide()) { counts(); last = ''; me(); } });
  paint();
}

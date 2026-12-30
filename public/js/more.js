// more.js — top menu on narrower computer windows and tablets.
// The words that do not fit move under one "More" button at the end of the
// menu, last ones first; with enough room there is no "More" at all. The real
// menu buttons stay in the page: picking a word under "More" presses the real
// one, so every page that listens to its own button keeps working.
import { setFocus } from './nav.js';

const nav = document.querySelector('.topbar .nav-links');
const right = document.querySelector('.topbar-right');
if (nav && right) {
  const bar = nav.parentElement;
  const links = [...nav.querySelectorAll('.nav-link')];
  const wrap = document.createElement('div'); wrap.className = 'nm-wrap'; wrap.hidden = true;
  wrap.innerHTML = '<button type="button" class="nav-link nm-btn" data-nav aria-haspopup="true" aria-expanded="false">More<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button><div class="pm-pop nm-pop hidden"></div>';
  nav.after(wrap);
  const btn = wrap.firstChild, pop = wrap.lastChild;
  const isOpen = () => !pop.classList.contains('hidden');
  const under = () => links.filter((l) => l.classList.contains('nm-over'));
  const close = () => { pop.classList.add('hidden'); btn.setAttribute('aria-expanded', 'false'); };

  function open() {
    pop.replaceChildren(...under().map((l) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'pm-item'; b.dataset.nav = ''; b.textContent = l.textContent;
      if (l.classList.contains('active')) b.setAttribute('aria-current', 'page');
      b.addEventListener('click', () => { close(); l.click(); });
      return b;
    }));
    pop.classList.remove('hidden'); btn.setAttribute('aria-expanded', 'true');
    if (document.documentElement.dataset.input === 'keys') setFocus(pop.firstChild);
  }

  const mark = () => btn.classList.toggle('active', under().some((l) => l.classList.contains('active')));
  let last = '';
  function fit() {
    links.forEach((l) => l.classList.remove('nm-over'));
    wrap.hidden = true; bar.classList.remove('nm-on');
    // The menu on the left has room for every word (sidenav.js).
    const onSide = getComputedStyle(nav).position === 'fixed';
    if (!onSide && nav.offsetParent && nav.scrollWidth > nav.clientWidth + 1) {
      wrap.hidden = false; bar.classList.add('nm-on');
      // Sits right after the last word, as if it were one of them.
      wrap.style.marginLeft = `calc(${parseFloat(getComputedStyle(nav).columnGap) || 0}px - ${parseFloat(getComputedStyle(bar).columnGap) || 0}px)`;
      const seen = links.filter((l) => l.offsetParent);
      while (seen.length > 1 && nav.scrollWidth > nav.clientWidth + 1) seen.pop().classList.add('nm-over');
      nav.scrollLeft = 0;
    }
    mark();
    const now = under().map((l) => l.dataset.view).join();
    if (now !== last) { last = now; close(); }
    seenBy.takeRecords();
  }
  let due = 0;
  // Settings > General > Menu (menuplace.js).
  document.addEventListener('menu:place', () => later());
  const later = () => { if (!due) due = requestAnimationFrame(() => { due = 0; fit(); }); };

  // Menu words appear and go with the account's role; "active" moves with the page.
  const seenBy = new MutationObserver(later);
  seenBy.observe(nav, { subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
  const sizes = new ResizeObserver(later);
  [bar, right, ...links].forEach((x) => sizes.observe(x));

  btn.addEventListener('click', () => (isOpen() ? close() : open()));
  // Capture: the profile button keeps its own click from reaching the page.
  document.addEventListener('click', (e) => { if (!wrap.contains(e.target)) close(); }, true);
  // Back / Escape closes only this list. Capture runs before app.js's own listener.
  document.addEventListener('nav:back', (e) => { if (isOpen()) { e.stopImmediatePropagation(); close(); setFocus(btn); } }, true);
  fit();
}

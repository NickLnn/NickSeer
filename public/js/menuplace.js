// Where the menu stands on computers, tablets and TVs: on the left or on top.
// Each person's own choice, kept on this device, because it depends on the screen.
// index.html puts it in place before the first paint; pages.css does the rest.
const KEY = 'ns_menu', root = document.documentElement;
const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch { return {}; } };
const me = () => String(read('nickseer_profile').name || '').toLowerCase();

export const menuPlace = () => (read(KEY)[me()] === 'top' ? 'top' : 'left');
// Phones have their bar at the bottom, and the previous design always has it on top.
export const canChoose = () => root.classList.contains('ns-look') && matchMedia('(min-width: 769px)').matches;
function apply() {
  const top = menuPlace() === 'top';
  if (top === (root.dataset.menu === 'top')) return;
  if (top) root.dataset.menu = 'top'; else delete root.dataset.menu;
  document.dispatchEvent(new CustomEvent('menu:place', { detail: top ? 'top' : 'left' }));
}
export function setMenuPlace(v) {
  const all = read(KEY); if (v === 'top') all[me()] = 'top'; else delete all[me()];
  try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* private mode: until the page is closed */ if (v === 'top') root.dataset.menu = 'top'; else delete root.dataset.menu; document.dispatchEvent(new CustomEvent('menu:place', { detail: v })); return; }
  apply();
}
// Another person was picked.
document.addEventListener('view:changed', apply);

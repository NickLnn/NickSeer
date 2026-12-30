// The people who watch: a round Plex picture, and the first letter of the name when
// there is no picture or it does not load. Only admins are ever sent these names.
import { el } from './util.js';

const COLOURS = ['#2b6ea3', '#8a5a34', '#3f7a5a', '#6a5a9e', '#9a4a47', '#4c6470', '#86702c', '#7a4668'];
const colour = (name) => { let h = 0; for (const c of String(name || '')) h = (h * 31 + c.codePointAt(0)) >>> 0; return COLOURS[h % COLOURS.length]; };
// A picture that does not load leaves the letter, also where the page is written as text.
document.addEventListener('error', (e) => { if (e.target?.matches?.('.ns-face img')) e.target.remove(); }, true);
export function face(p, size = 28) {
  const name = p?.name || 'Someone';
  return el('span', { class: 'ns-face', style: `--fs:${size}px;background:${colour(name)}`, title: name }, [el('i', { 'aria-hidden': 'true' }, [...name][0].toUpperCase()),
    /^(https?:\/\/|data:image\/svg)/.test(p?.thumb || '') ? el('img', { src: p.thumb, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }) : null]);
}
// Several, one a little over the other; the ones that do not fit become a number.
export function faceRow(list, size = 26, most = 5) {
  const l = list || []; if (!l.length) return null;
  const left = l.length > most ? l.length - most + 1 : 0, shown = left ? l.slice(0, most - 1) : l;
  return el('span', { class: 'ns-faces', role: 'img', 'aria-label': 'Watched by ' + l.map((p) => p.name || 'Someone').join(', ') }, [...shown.map((p) => face(p, size)), left ? el('span', { class: 'ns-face more', style: `--fs:${size}px`, title: l.slice(most - 1).map((p) => p.name).join(', ') }, `+${left}`) : null]);
}

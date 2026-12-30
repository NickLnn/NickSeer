// A title's own logo in place of its name, where there is one that can be read.
// Used by the Movies pages, Library and Live Streaming.
import { el, api } from './util.js';

// A dark logo cannot be read on the dark part of the picture: those turn white,
// unless that would leave one solid block. Then the plain name is used.
export function logoTone(img) {
  try {
    const c = document.createElement('canvas'); c.width = 80; c.height = Math.max(8, Math.round(80 * img.naturalHeight / img.naturalWidth));
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, c.width, c.height);
    const d = x.getImageData(0, 0, c.width, c.height).data; let sum = 0, on = 0;
    for (let i = 0; i < d.length; i += 4) { const o = d[i + 3] / 255; sum += o * Math.max(d[i], d[i + 1], d[i + 2]); on += o; }
    if (!on) return '';
    return sum / on >= 150 ? 'ok' : on / (d.length / 4) < 0.6 ? 'dark' : '';
  } catch { return ''; }
}

const art = new Map(); let wait = [], timer = null;
function artOf(k) {
  if (!art.has(k)) art.set(k, new Promise((done) => { wait.push([k, done]); timer ||= setTimeout(ask, 30); }));
  return art.get(k);
}
function ask() {
  timer = null;
  while (wait.length) {
    const part = wait.splice(0, 24);
    api('/api/discover/hero-art?logos=1&ids=' + part.map((x) => x[0]).join(',')).then((d) => d?.art || null).catch(() => null)
      // No answer at all: asked again the next time the title is drawn.
      .then((a) => part.forEach(([k, done]) => { if (!a) art.delete(k); done(a?.[k] || null); }));
  }
}
// The name, replaced by the logo once that is here. w and hi: the most room it may take.
export function nameOf(c, w, hi) {
  const box = el('span', { class: 'hb-name' }, c.title);
  if (!c.id) return box;
  artOf(`${c.media === 'tv' || c.media === 'show' ? 'tv' : 'movie'}:${c.id}`).then((a) => {
    if (!a?.logo) return;
    const img = new Image(), wide = Math.round(Math.min(w, hi * a.ratio));
    img.crossOrigin = 'anonymous'; img.alt = c.title; img.width = wide; img.height = Math.round(wide / a.ratio);
    img.onload = () => { const tone = logoTone(img); if (!tone) return; if (tone === 'dark') img.classList.add('white'); box.classList.add('logo'); box.replaceChildren(img); };
    img.src = a.logo;
  });
  return box;
}

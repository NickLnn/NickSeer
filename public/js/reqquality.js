// The simple request window for non-admin users: QUALITY (4K / 1080p / Any),
// TYPE (Movie or Documentary; TV Series or Docuseries) and one STORAGE total.
// Non-admins never see Radarr/Sonarr profiles, root folders or tags — the
// server suggests those from the two picks (server/lib/quality.js) and the
// admin sees the suggestion in Requests.
//
// Also the coloured Quality / Type chips the Requests list shows the admin.
// Styles: .rq-* in css/enhance.css.
import { escHTML } from './util.js';

const LOGO_4K = `<svg viewBox="0 0 120 64" aria-hidden="true"><defs><linearGradient id="rqG4k" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe08a"/><stop offset=".5" stop-color="#f5b82e"/><stop offset="1" stop-color="#c98a0c"/></linearGradient></defs><rect x="1" y="1" width="118" height="62" rx="8" fill="#14121c" stroke="url(#rqG4k)" stroke-width="2.5"/><text x="60" y="38" text-anchor="middle" font-family="Arial Black,Arial,sans-serif" font-weight="900" font-size="34" fill="url(#rqG4k)" letter-spacing="-1">4K</text><path d="M1 44h118v11a8 8 0 0 1-8 8H9a8 8 0 0 1-8-8z" fill="url(#rqG4k)"/><text x="60" y="58.5" text-anchor="middle" font-family="Arial,sans-serif" font-weight="800" font-size="12" fill="#14121c" letter-spacing="2.5">ULTRA HD</text></svg>`;
const LOGO_1080 = `<svg viewBox="0 0 120 64" aria-hidden="true"><defs><linearGradient id="rqG1080" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5fb0ff"/><stop offset="1" stop-color="#1f6fe0"/></linearGradient></defs><rect x="1" y="1" width="118" height="62" rx="8" fill="#14121c" stroke="url(#rqG1080)" stroke-width="2.5"/><path d="M1 9a8 8 0 0 1 8-8h102a8 8 0 0 1 8 8v20H1z" fill="url(#rqG1080)"/><text x="60" y="21" text-anchor="middle" font-family="Arial,sans-serif" font-weight="800" font-size="14" fill="#fff" letter-spacing="3">FULL HD</text><text x="60" y="54" text-anchor="middle" font-family="Arial Black,Arial,sans-serif" font-weight="900" font-size="25" fill="#8cc4ff">1080<tspan font-size="15">p</tspan></text></svg>`;
const LOGO_ANY = `<svg viewBox="0 0 120 64" aria-hidden="true"><rect x="1" y="1" width="118" height="62" rx="8" fill="#14121c" stroke="#3ecf8e" stroke-width="2.5" stroke-dasharray="6 4"/><text x="60" y="34" text-anchor="middle" font-family="Arial Black,Arial,sans-serif" font-weight="900" font-size="24" fill="#3ecf8e">ANY</text><text x="60" y="52" text-anchor="middle" font-family="Arial,sans-serif" font-weight="700" font-size="10.5" fill="#8ff0c2" letter-spacing="1.5">BEST AVAILABLE</text></svg>`;

const ICON = {
  film: '<path d="M4 5h16v14H4z M8 5v14 M16 5v14 M4 9h4 M4 15h4 M16 9h4 M16 15h4"/>',
  docu: '<circle cx="12" cy="12" r="8"/><path d="M10 8.5v7l6-3.5z" fill="currentColor"/>',
  tv: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M8 21h8 M9 2l3 4 3-4"/>',
  docuTv: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M8 21h8"/><path d="M10.5 9.5v5l4-2.5z" fill="currentColor"/>'
};
const icon = (p, size = 20) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;

export const QUALITY = {
  '4k': { logo: LOGO_4K, name: '4K Ultra HD', sub: '2160p · largest files', chip: '4K', color: '#f5b82e' },
  '1080': { logo: LOGO_1080, name: 'Full HD 1080p', sub: 'Great on any TV', chip: '1080p', color: '#3d9bff' },
  any: { logo: LOGO_ANY, name: 'Any quality', sub: 'Fastest to arrive', chip: 'Any', color: '#3ecf8e' }
};

const ORDER = ['4k', '1080', 'any'];

function types(media) {
  return media === 'tv'
    ? { main: { ic: ICON.tv, name: 'TV Series', sub: 'Drama, comedy, anime…' }, docu: { ic: ICON.docuTv, name: 'Docuseries', sub: 'Documentary series' } }
    : { main: { ic: ICON.film, name: 'Movie', sub: 'Feature film' }, docu: { ic: ICON.docu, name: 'Documentary', sub: 'Documentary film' } };
}

export function fmtBytes(b) {
  const n = Number(b) || 0;
  const tb = n / 1024 ** 4;
  if (tb >= 1) return (tb >= 100 ? tb.toFixed(0) : tb.toFixed(1)) + ' TB';
  return Math.round(n / 1024 ** 3) + ' GB';
}

function storageHtml(st) {
  if (!st || !(st.free > 0)) return '';
  const used = st.total ? Math.min(100, Math.max(0, Math.round((1 - st.free / st.total) * 100))) : null;
  return `
    <div class="rq-label">Storage</div>
    <div class="rq-store">
      <span class="rq-store-ic" aria-hidden="true">💾</span>
      <div class="rq-store-main">
        <div class="rq-store-top"><span>${fmtBytes(st.free)} available</span>${st.total ? `<span>of ${fmtBytes(st.total)}</span>` : ''}</div>
        ${used !== null ? `<div class="rq-bar" role="img" aria-label="${used}% used"><i style="width:${used}%"></i></div>` : ''}
      </div>
    </div>`;
}

// The Quality, Type and Storage sections. `media` is 'movie' or 'tv'.
export function simpleRequestHtml(media, opts = {}, { withType = true } = {}) {
  const q0 = QUALITY[opts.defaultQuality] ? opts.defaultQuality : '1080';
  // Fixed order: '1080' is an integer-like key, so Object.entries would put it first.
  const tiles = ORDER.map((k) => [k, QUALITY[k]]).map(([k, q]) => `
      <button type="button" class="rq-tile${k === q0 ? ' on' : ''}" data-q="${k}" aria-pressed="${k === q0}">
        <span class="rq-check" aria-hidden="true">✓</span>
        <span class="rq-logo">${q.logo}</span>
        <span class="rq-txt"><span class="rq-name">${escHTML(q.name)}</span><span class="rq-sub">${escHTML(q.sub)}</span></span>
      </button>`).join('');
  const ty = types(media);
  const typeHtml = withType ? `
    <div class="rq-sec"><div class="rq-label">Type</div><div class="rq-seg">
      ${Object.entries(ty).map(([k, t]) => `
      <button type="button" class="rq-type${k === 'main' ? ' on' : ''}" data-t="${k}" aria-pressed="${k === 'main'}">
        <span class="rq-type-ic">${icon(t.ic)}</span>
        <span class="rq-type-txt"><b>${escHTML(t.name)}</b><small>${escHTML(t.sub)}</small></span>
      </button>`).join('')}
    </div></div>` : '';
  return `
    <div class="rq-simple" style="--rq-bar:${QUALITY[q0].color}">
      <div class="rq-sec"><div class="rq-label">Quality</div><div class="rq-row">${tiles}</div></div>
      ${typeHtml}
      ${storageHtml(opts.storage)}
    </div>`;
}

// Wires the tiles inside `root`; returns () => ({ quality, type }).
export function wireSimpleRequest(root) {
  const box = root.querySelector('.rq-simple');
  if (!box) return () => ({});
  const pick = (sel, btn) => {
    box.querySelectorAll(sel).forEach((b) => { const on = b === btn; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
  };
  box.querySelectorAll('.rq-tile').forEach((b) => b.addEventListener('click', () => {
    pick('.rq-tile', b);
    box.style.setProperty('--rq-bar', QUALITY[b.dataset.q].color);
  }));
  box.querySelectorAll('.rq-type').forEach((b) => b.addEventListener('click', () => pick('.rq-type', b)));
  return () => ({
    quality: box.querySelector('.rq-tile.on')?.dataset.q || '1080',
    type: box.querySelector('.rq-type.on')?.dataset.t || 'main'
  });
}

// Chips for the admin's Requests list: quality + type, '' when the request
// was not made through the simple window.
export function requestPickChips(r) {
  const q = QUALITY[r.quality];
  const tv = r.media === 'tv' || r.media === 'show';
  const t = r.type ? types(tv ? 'tv' : 'movie')[r.type] : null;
  let html = '';
  if (q) html += `<span class="rq-chip rq-chip-${r.quality}">${q.chip}</span>`;
  if (t) html += `<span class="rq-chip rq-chip-${r.type === 'docu' ? 'docu' : 'main'}">${icon(t.ic, 14)}${escHTML(t.name)}</span>`;
  return html;
}

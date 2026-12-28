// alltime.js — the "Top 20 of all time" window, opened from the rank beside a
// movie's revenue. Same sheet as the movie and actor pages, so Back returns to
// the movie it was opened from (app.js openAllTime draws the frame).
import { el, api } from './util.js';

const TMDB = 'https://image.tmdb.org/t/p/';
const PATH = '/api/discover/boxoffice/alltime';
const CHECK = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const full = (n) => '$' + Math.round(n).toLocaleString('en-US');
const short = (n) => (n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : `$${Math.round(n / 1e6)}M`);
const file = (url) => (String(url || '').match(/image\.tmdb\.org\/t\/p\/[^/]+(\/[^/?]+)$/) || [])[1] || '';
const pic = (url, sizes, show, attrs) => {
  const f = file(url);
  return el('img', { src: f ? `${TMDB}${sizes[0][0]}${f}` : url, srcset: f ? sizes.map(([w, px]) => `${TMDB}${w}${f} ${px}w`).join(', ') : null, sizes: f ? show : null, alt: '', decoding: 'async', ...attrs });
};

export async function renderAllTime(cardEl, from, h) {
  const page = el('div', { class: 'pl bt' }, [
    el('div', { class: 'bt-hero' }, [el('div', { class: 'bt-hero-in' }, [el('h2', {}, 'Top 20 of all time'), el('p', {}, 'Highest-grossing movies worldwide')])]),
    el('div', { class: 'bt-list' }, Array.from({ length: 8 }, () => el('div', { class: 'bt-row' }, [el('span', { class: 'shell-bar bt-ghost' })])))
  ]);
  cardEl.appendChild(page);
  const live = () => cardEl.contains(page);
  const data = await api(PATH).catch((e) => ({ error: e.message }));
  if (!live()) return false;
  const films = (data && data.films) || [];
  if (!films.length) {
    page.querySelector('.bt-list').replaceChildren(el('div', { class: 'pl-empty' }, [
      el('p', {}, 'The list could not be loaded right now.'),
      el('button', { class: 'pl-req', type: 'button', 'data-nav': '', onclick: () => { page.remove(); renderAllTime(cardEl, from, h); } }, 'Try again')
    ]));
    return true;
  }

  // Requested during this visit: the answer above can be a few minutes old.
  const seen = window.mediaStatusCache || {};
  for (const f of films) {
    if (!f.id) continue;
    if (!f.inLibrary && seen['movie:' + f.id]?.status === 'requested') f.isRequested = true;
    if (f.inLibrary) seen['movie:' + f.id] = { status: 'in_library', label: 'In library' };
    else if (f.isRequested) seen['movie:' + f.id] = { status: 'requested', label: 'Requested' };
  }

  const hero = page.querySelector('.bt-hero');
  const art = films.find((f) => f.backdrop);
  if (art) hero.prepend(pic(art.backdrop, [['w780', 780], ['w1280', 1280], ['original', 3840]], '(max-width: 860px) 100vw, 82vw', { class: 'bt-hero-pic' }));
  const facts = el('p', { class: 'bt-facts' });
  hero.querySelector('.bt-hero-in').appendChild(facts);

  const top = films[0].gross || 1;
  let show = 'all';
  const missing = (f) => !f.inLibrary;
  const tabs = el('div', { class: 'pl-tabs bt-tabs' });
  const list = page.querySelector('.bt-list');

  function row(f) {
    const act = f.inLibrary ? el('span', { class: 'tp-own', html: CHECK + 'In library' })
      : f.isRequested ? el('span', { class: 'tp-asked' }, 'Requested')
        : f.id ? el('button', { class: 'pl-req', type: 'button', 'data-nav': '', 'aria-label': `Request ${f.title}`, onclick: () => h.openRequestModal({ id: f.id, media: 'movie', title: f.title, year: f.year, poster: f.poster, backdrop: f.backdrop, rating: f.rating }) }, 'Request')
          : null;
    const imdb = window.imdbRatingFor && f.id ? window.imdbRatingFor(f.id, 'movie') : null;
    const name = f.id
      ? el('button', { class: 'bt-name', type: 'button', 'data-nav': '', onclick: () => h.openDetail({ id: f.id, media: 'movie', title: f.title, year: f.year, poster: f.poster, backdrop: f.backdrop, rating: f.rating, overview: f.overview }) }, f.title)
      : el('span', { class: 'bt-name' }, f.title);
    const here = from && String(from.id) === String(f.id);
    return el('div', { class: `bt-row${here ? ' here' : ''}`, 'data-id': String(f.id || '') }, [
      el('span', { class: `bt-n n${f.rank}`, 'aria-label': `Number ${f.rank}` }, String(f.rank)),
      f.poster ? pic(f.poster, [['w154', 154], ['w342', 342]], '64px', { class: 'bt-pic', loading: 'lazy' }) : el('span', { class: 'bt-pic' }),
      el('div', { class: 'bt-text' }, [name, el('span', { class: 'bt-sub' }, [
        f.year ? el('span', {}, String(f.year)) : null,
        el('span', { class: 'bt-score' }, imdb ? [el('i', {}, 'IMDb'), ` ${Number(imdb).toFixed(1)}`] : ''),
        here ? el('span', { class: 'bt-this' }, 'This movie') : null
      ])]),
      el('div', { class: 'bt-money' }, [
        el('b', {}, full(f.gross)),
        el('span', { class: 'bt-bar', 'aria-hidden': 'true' }, [el('i', { style: `width:${Math.max(2, (f.gross / top) * 100).toFixed(1)}%` })]),
        f.domestic ? el('span', { class: 'bt-split' }, `${short(f.domestic)} US & Canada, ${short(f.gross - f.domestic)} elsewhere`) : null
      ]),
      el('div', { class: 'bt-act' }, [act])
    ]);
  }

  function draw() {
    const own = films.filter((f) => f.inLibrary).length, asked = films.filter((f) => !f.inLibrary && f.isRequested).length;
    const total = films.reduce((n, f) => n + (f.gross || 0), 0);
    const when = data.updatedAt ? new Date(data.updatedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long' }) : '';
    facts.replaceChildren(...[
      own === films.length ? `You have all ${own}` : `You have ${own} of ${films.length}`,
      asked ? `${asked} requested` : '', `${short(total)} together`
    ].filter(Boolean).map((t) => el('span', {}, t)), el('a', { class: 'bt-src', href: data.url, target: '_blank', rel: 'noopener noreferrer', 'data-nav': '' }, `Box Office Mojo${when ? `, updated ${when}` : ''}`));
    const sets = [['all', 'All', films], ['own', 'In library', films.filter((f) => f.inLibrary)], ['miss', 'Not in library', films.filter(missing)]];
    tabs.replaceChildren(...sets.map(([k, label, set]) => el('button', { class: `pl-tab${k === show ? ' on' : ''}`, type: 'button', 'data-nav': '', 'aria-pressed': String(k === show), onclick: () => { show = k; draw(); } }, [label, el('span', {}, String(set.length))])));
    const now = sets.find(([k]) => k === show)[2];
    list.replaceChildren(...(now.length ? now.map(row) : [el('div', { class: 'pl-empty' }, show === 'own' ? 'None of these are in your library yet.' : 'You have them all.')]));
  }
  page.insertBefore(tabs, list);
  draw();
  if (window.imdbPrefetch) window.imdbPrefetch(films.filter((f) => f.id).map((f) => ({ id: f.id, media: 'movie', title: f.title, year: f.year }))).then(() => { if (live()) draw(); }).catch(() => {});

  const onAsked = (e) => {
    if (!live()) { document.removeEventListener('ns:requested', onAsked); return; }
    const f = films.find((x) => String(x.id) === String(e.detail?.id));
    if (f && e.detail.media === 'movie') { f.isRequested = true; draw(); }
  };
  document.addEventListener('ns:requested', onAsked);
  return true;
}

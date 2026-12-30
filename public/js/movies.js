// The Movies page: Discover, Browse, Top 250 and Collections, and the window of one
// collection. The TV page is the same one, with Ready to watch and Not in library
// for Collections. app.js draws the frame and hands over the helpers (`h`, blockHelpers).
// The previous design keeps its own rows and window (app.js, collections.js).
import { el, api } from './util.js';
import { nameOf } from './titlelogo.js';
import { brandSvg } from './logos.js';
import { faceRow } from './people.js';

const line = (d, s = 18) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const PLUS = '<path d="M12 5v14M5 12h14"/>', TICK = '<path d="m5 12.5 4.5 4.5L19 7.5"/>';
const PLAY = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M7 4.5v15l12-7.5z" fill="currentColor"/></svg>';
const FILTER = line('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>');
const FILM_GENRE = { 28: 'Action', 12: 'Adventure', 16: 'Animation', 35: 'Comedy', 80: 'Crime', 99: 'Documentary', 18: 'Drama', 10751: 'Family', 14: 'Fantasy', 36: 'History', 27: 'Horror', 10402: 'Music', 9648: 'Mystery', 10749: 'Romance', 878: 'Science fiction', 10770: 'TV movie', 53: 'Thriller', 10752: 'War', 37: 'Western' };
const TV_GENRE = { 10759: 'Action and adventure', 16: 'Animation', 35: 'Comedy', 80: 'Crime', 99: 'Documentary', 18: 'Drama', 10751: 'Family', 10762: 'Kids', 9648: 'Mystery', 10764: 'Reality', 10765: 'Sci-fi and fantasy', 10768: 'War and politics', 37: 'Western' };
// What differs between the two pages.
const KINDS = {
  movie: { title: 'Movies', path: 'movies', genre: FILM_GENRE, one: 'movie', all: 'movies', seen: 'Seen', unseen: 'I have not seen', words: 'movies you have not seen', notYet: 'Not seen yet', last: ['collections', 'Collections'] },
  tv: { title: 'TV', path: 'shows', genre: TV_GENRE, one: 'series', all: 'series', seen: 'Started', unseen: 'I have not started', words: 'series you have not started', notYet: 'Not started yet', ready: ['ready', 'Ready to watch'], last: ['seasons', 'Not in library'] }
};
const NOW = new Date().getFullYear(), FIRST = 1950;     // the years slider; its left end means "any"
const time = (m) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`);
const many = (n, one, more = one + 's') => `${Number(n).toLocaleString('en-US')} ${n === 1 ? one : more}`;
const ratingOf = (c) => Number(c.imdbRating || c.rating) || 0;
const score = (c) => (c.imdbRating ? el('span', { class: 'hb-star', html: `${brandSvg('imdb', 14)} ${Number(c.imdbRating).toFixed(1)}` }) : c.rating ? el('span', { class: 'hb-star' }, `★ ${Number(c.rating).toFixed(1)}`) : null);
const button = (label, icon, cls, onclick, attrs = {}) => el('button', { class: 'hb-b ' + cls, type: 'button', 'data-nav': '', ...attrs, html: icon + (label ? `<span>${label}</span>` : ''), onclick });
const shade = () => el('span', { class: 'hb-shade' });
const partOf = (p) => p.state || (p.inLibrary ? 'own' : p.isPending ? 'asked' : 'miss');
const bar = (parts) => el('span', { class: 'mv-bar', 'aria-hidden': 'true' }, parts.map((p) => el('i', { class: partOf(p) })));

let live = null;
document.addEventListener('ns:requested', (e) => live?.(e.detail || {}));

// Kept while NickSeer is open, so coming back to Browse finds the same list.
const NONE = { genre: 0, show: 'all', from: FIRST, to: NOW, imdb: 0, length: 0, state: '', sort: 'pop' };
const KEPT = { movie: { spec: { ...NONE }, top: 'all', last: '' }, tv: { spec: { ...NONE }, top: 'all', last: '', ready: 'all' } };

// Chips, one of them on.
function chips(list, on, pick, label) {
  const box = el('div', { class: 'mv-chips', role: 'group', 'aria-label': label });
  const set = (key) => [...box.children].forEach((b, i) => { b.classList.toggle('on', list[i][0] === key); b.setAttribute('aria-pressed', String(list[i][0] === key)); });
  list.forEach(([key, name]) => box.append(el('button', { type: 'button', 'data-nav': '', onclick: (e) => { set(key); e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' }); pick(key); } }, name)));
  set(on);
  return box;
}

export function moviesPage(h, { media = 'movie', tab = 'discover', force = false, onTab = () => {}, query = '' } = {}) {
  const kind = KINDS[media], tv = media === 'tv', GENRE = kind.genre, kept = KEPT[media], TABS = [['discover', 'Discover'], ['browse', 'Browse'], ['top', 'Top 250'], ...(kind.ready ? [kind.ready] : []), kind.last];
  const tabs = el('div', { class: 'seg hb-seg bo-tabs', role: 'group', 'aria-label': `${kind.title} pages` }), body = el('div', { class: 'mv-body' });
  const node = el('section', { class: 'hb bo mv' + (tv ? ' mv-tv' : ''), 'aria-label': kind.title }, [el('div', { class: 'bo-head' }, [el('div', {}, [el('h1', {}, kind.title)]), tabs]), body]);
  const url = (path, o = {}) => { const q = new URLSearchParams(query.replace(/^\?/, '')); for (const [k, v] of Object.entries(o)) if (v) q.set(k, v); return path + (String(q) ? '?' + q : ''); };
  let turn = 0; const paints = new Set(), asked = new Set();
  live = ({ id, media: of, seasons }) => { if (id && (of || 'movie') === media) { asked.add(String(id)); askedFor(id, seasons); } for (const p of paints) { if (p.node.isConnected) p(); else paints.delete(p); } };
  // Not in library: which seasons were asked for just now ([] or nothing = all).
  const series = new Map();
  const askedFor = (id, l) => { for (const s of series.get(String(id))?.parts || []) if (s.state === 'miss' && (!l?.length || l.map(Number).includes(s.n))) s.state = 'asked'; };
  const painted = (at, fn) => { fn.node = at; paints.add(fn); fn(); return at; };

  // ---- pieces ----
  const stateOf = (c) => (c.inLibrary ? 'in_library' : asked.has(String(c.id)) ? 'requested' : h.status(media, c.id)?.status || '');
  const statuses = (list) => h.loadStatuses(list.filter((c) => c.id && !c.inLibrary)).then((got) => { if (got) live?.({}); });
  const state = (c) => { const box = el('span', { class: 'hb-state' }); return painted(box, () => {
    const s = stateOf(c);
    box.replaceChildren(s === 'in_library' ? button('In library', line(TICK), 'own', () => h.openDetail(c), { 'aria-label': `In library: ${c.title}` })
      : s === 'requested' ? button('Requested', '', 'asked', () => h.openDetail(c), { 'aria-label': `Requested: ${c.title}` }) : button('Request', line(PLUS), 'go', () => h.request(c), { 'aria-label': `Request: ${c.title}` }));
  }); };
  // The same in two words, under a poster.
  const word = (c) => { const box = el('span', { class: 'mv-word' }); return painted(box, () => { const s = stateOf(c); box.className = 'mv-word ' + s; box.innerHTML = s === 'in_library' ? line(TICK, 14) + '<em>In library</em>' : s === 'requested' ? '<em>Requested</em>' : ''; }); };
  const opener = (c, label) => { const b = el('button', { class: 'hb-hit', type: 'button', 'data-nav': '', 'aria-label': label || [c.title, c.year].filter(Boolean).join(', ') }); h.activate(b, () => h.openDetail(c), () => h.prefetchDetail(c)); return b; };
  const picture = (src, size, cls = 'hb-pic', now) => (src ? el('img', { class: cls, src: h.sized(src, size), alt: '', decoding: 'async', loading: now ? null : 'lazy', onerror: (e) => e.target.remove() }) : null);
  const poster = (c, size = 'w342') => el('article', { class: 'mv-po' }, [
    el('div', { class: 'mv-pic' }, [el('span', { class: 'hb-plain' }, c.title), picture(c.poster, size), opener(c)]),
    el('b', {}, c.title), el('div', { class: 'mv-sub' }, [el('span', {}, c.year || ''), word(c), ratingOf(c) ? el('strong', {}, ratingOf(c).toFixed(1)) : null])
  ]);
  const head = (title, sub, side) => el('div', { class: 'hb-head' }, [el('h2', {}, title), sub ? el('small', {}, sub) : null, side ? el('div', { class: 'hb-side' }, [side]) : null]);
  const failed = (title, why, again) => el('div', { class: 'empty' }, [el('h3', {}, title), el('p', {}, why || ''), el('button', { class: 'hb-b', type: 'button', 'data-nav': '', onclick: again }, 'Try again')]);
  const waiting = (cls) => el('div', { class: 'mv-wait ' + cls, role: 'status', 'aria-label': 'Loading' }, Array.from({ length: 6 }, () => el('i', {})));

  // ---- Discover ----
  async function discover(me, again) {
    body.replaceChildren(waiting('mag'));
    const [trend, pics] = await Promise.all([api('/api/discover/trending' + (again ? '?refresh=1' : '')).catch((e) => ({ error: e.message })), api(`/api/discover/${kind.path}/genres`).catch(() => null)]);
    if (me !== turn) return;
    const l = ((tv ? trend?.tv : trend?.movies) || []).map((c) => ({ ...h.normalize(c, media), genres: (c.genre_ids || []).map((g) => GENRE[g]).filter(Boolean).slice(0, 2) }));
    if (!l.length) { body.replaceChildren(failed('The list could not be loaded right now', trend?.error, () => show('discover', true))); return; }
    const top = l[0], next = l.slice(1, 6), more = l.slice(6), near = el('div', {});
    const meta = (c) => el('div', { class: 'hb-meta' }, [c.year ? el('span', {}, c.year) : null, c.genres.length ? el('span', {}, c.genres.join(', ')) : null, score(c)]);
    body.replaceChildren(...[
      el('div', { class: 'mv-mag' }, [
        el('article', { class: 'mv-big' }, [picture(top.backdrop || top.poster, 'w1280', 'hb-pic', true), shade(), opener(top), el('div', { class: 'mv-in' }, [
          el('span', { class: 'mv-kick' }, 'Trending number 1'), nameOf(top, 380, 110), meta(top), top.overview ? el('p', {}, top.overview) : null,
          el('div', { class: 'hb-acts' }, [state(top), button('Trailer', PLAY, 'light', () => h.openDetail({ ...top, play: true }), { 'aria-label': `Trailer: ${top.title}` })])])]),
        next.length ? el('div', { class: 'mv-next' }, [el('h2', {}, 'Next in line'), ...next.map((c, i) => el('article', { class: 'mv-nr' }, [
          el('em', {}, String(i + 2)), el('div', { class: 'mv-wide' }, [picture(c.backdrop || c.poster, 'w300', 'hb-pic', true)]),
          el('div', { class: 'mv-t' }, [el('b', {}, c.title), el('small', {}, [c.year, c.genres[0]].filter(Boolean).join(' · ')), word(c)]), opener(c, `Number ${i + 2}, ${c.title}`)]))]) : null
      ]),
      pics?.tiles?.length ? head('Pick a genre') : null,
      pics?.tiles?.length ? el('div', { class: 'mv-gs' }, pics.tiles.map((g) => { const b = el('button', { class: 'mv-g', type: 'button', 'data-nav': '', onclick: () => { kept.spec = { ...NONE, genre: g.id }; show('browse'); window.scrollTo(0, 0); } }, [picture(g.backdrop, 'w780'), shade(), el('b', {}, g.name)]); return b; })) : null,
      near,
      more.length ? head('More trending') : null,
      more.length ? h.rail(el('div', { class: 'row-scroll mv-rail' }, more.map((c) => poster(c)))) : null
    ].filter(Boolean));
    statuses(l);
    if (tv) { oneSeason(me, near); return; }
    // Reading the collections can take a while the first time: the rest does not wait.
    api(url('/api/discover/collections')).then((d) => {
      if (me !== turn) return;
      const one = (d?.incomplete || []).filter((c) => c.parts?.filter((p) => partOf(p) === 'miss').length === 1 && c.parts.every((p) => partOf(p) !== 'asked'));
      if (!one.length) return;
      near.append(head('One film away', 'From your collections', one.length > 2 ? button('All collections', '', '', () => show('collections')) : null), el('div', { class: 'mv-ow' + (one.length === 1 ? ' one' : '') }, one.slice(0, 2).map((c) => {
        const m = c.parts.find((p) => partOf(p) === 'miss');
        const b = el('button', { class: 'hb-hit', type: 'button', 'data-nav': '', 'aria-label': `${c.name}, one film missing: ${m.title}` });
        h.activate(b, () => h.openCollection(c.id, c.name));
        return el('article', { class: 'mv-oc' }, [picture(c.backdrop || m.backdrop, 'w780'), shade(), b, el('div', { class: 'mv-in' }, [el('small', {}, c.name), el('b', {}, m.title), bar(c.parts), state({ ...m, media: 'movie' })])]);
      })));
    }).catch(() => {});
  }

  // ---- Browse ----
  function browse(me) {
    const spec = kept.spec;
    let page = 1, busy = 0, had = new Set(), all = [], fit = null;
    const count = el('small', { class: 'mv-count', role: 'status' }), wall = el('div', { class: 'mv-wall' }), foot = el('div', { class: 'mv-foot' });
    const plain = () => JSON.stringify(spec) === JSON.stringify(NONE);
    const clear = button('Clear filters', '', 'mv-clear', () => { kept.spec = { ...NONE }; show('browse'); });
    let later = null;
    const again = (wait = 0) => { clearTimeout(later); clear.hidden = plain(); later = setTimeout(() => { if (me === turn) load(true); }, wait); };
    const set = (k) => (v) => { spec[k] = v; again(); };

    // A slider that the arrow keys and a TV remote can move too.
    const slider = (label, min, max, step, value, on) => {
      const r = el('input', { type: 'range', min, max, step, 'data-nav': '', 'aria-label': label });
      r.value = value;
      r.addEventListener('input', () => on(Number(r.value), r));
      r.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); r.value = Number(r.value) + (e.key === 'ArrowRight' ? step : -step); on(Number(r.value), r); } });
      return r;
    };
    const yearText = el('small', {}), imdbText = el('small', {});
    const yearBar = el('div', { class: 'mv-range two' }), imdbBar = el('div', { class: 'mv-range' });
    const draw = () => {
      const at = (y) => `${(y - FIRST) / (NOW - FIRST) * 100}%`;
      yearBar.style.setProperty('--a', at(spec.from)); yearBar.style.setProperty('--b', at(spec.to));
      yearText.textContent = spec.from === FIRST && spec.to === NOW ? 'Any year' : spec.from === spec.to ? `${spec.from}` : spec.from === FIRST ? `Up to ${spec.to}` : `${spec.from} to ${spec.to}`;
      imdbBar.style.setProperty('--a', '0%'); imdbBar.style.setProperty('--b', `${(Math.max(4.5, spec.imdb) - 4.5) / 4.5 * 100}%`);
      imdbText.textContent = spec.imdb ? `${spec.imdb.toFixed(1)} and higher` : 'Any score';
    };
    yearBar.append(slider('From year', FIRST, NOW, 1, spec.from, (v, r) => { spec.from = Math.min(v, spec.to); r.value = spec.from; draw(); again(450); }), slider('To year', FIRST, NOW, 1, spec.to, (v, r) => { spec.to = Math.max(v, spec.from); r.value = spec.to; draw(); again(450); }));
    imdbBar.append(slider('IMDb score at least', 4.5, 9, 0.5, spec.imdb || 4.5, (v) => { spec.imdb = v > 4.5 ? v : 0; draw(); again(450); }));
    draw();

    const extra = el('div', { class: 'mv-extra' }, [el('h3', {}, 'Years'), yearBar, yearText, el('h3', {}, 'IMDb at least'), imdbBar, imdbText, ...(tv ? [el('h3', {}, 'Kind'), chips([['', 'Any'], ['running', 'Still running'], ['ended', 'Ended'], ['mini', 'Miniseries']], spec.state, set('state'), 'Kind')]
      : [el('h3', {}, 'Length'), chips([[0, 'Any'], [90, 'Under 90 min'], [120, 'Under 2 hours']], spec.length, set('length'), 'Length')])]);
    const used = () => (spec.from !== FIRST || spec.to !== NOW || spec.imdb || spec.length || spec.state ? true : false);
    const more = button(tv ? 'Years, IMDb and kind' : 'Years, IMDb and length', FILTER, 'mv-more', () => { const on = extra.classList.toggle('open'); more.setAttribute('aria-expanded', String(on)); }, { 'aria-expanded': String(used()) });
    if (used()) extra.classList.add('open');
    const sort = el('select', { class: 'mv-sort', 'data-nav': '', 'aria-label': 'Order', onchange: (e) => { spec.sort = e.target.value; again(); } }, [['pop', 'Most popular'], ['best', 'Best rated'], ['new', 'Newest first']].map(([v, n]) => el('option', { value: v }, n)));
    sort.value = spec.sort;
    const names = Object.entries(GENRE).filter(([id]) => !['10402', '10770'].includes(id)).map(([id, n]) => [Number(id), n]).sort((a, b) => a[1].localeCompare(b[1]));
    body.replaceChildren(el('div', { class: 'mv-browse' }, [
      el('aside', { 'aria-label': 'Filters' }, [el('h3', {}, 'Genre'), chips([[0, 'All'], ...names], spec.genre, set('genre'), 'Genre'),
        el('h3', {}, 'Show'), chips([['all', 'Everything'], ['new', 'Not in library'], ['own', 'In library'], ['unseen', kind.unseen]], spec.show, set('show'), 'Show'), more, extra]),
      el('div', { class: 'mv-main' }, [el('div', { class: 'mv-line' }, [count, clear, sort]), wall, foot])
    ]));
    clear.hidden = plain();
    const on = body.querySelector('aside .mv-chips .on'); if (on && spec.genre) on.scrollIntoView({ block: 'nearest', inline: 'center' });

    const wide = (c) => el('article', { class: 'mv-wd' }, [picture(c.backdrop, 'w780', 'hb-pic', true), shade(), opener(c), el('div', { class: 'mv-in' }, [nameOf(c, 230, 64), el('small', {}, [c.year, ratingOf(c) ? `${c.imdbRating ? 'IMDb ' : ''}${ratingOf(c).toFixed(1)}` : ''].filter(Boolean).join(' · ')), state(c)])]);
    const words = () => {
      const what = { all: kind.all, new: `${kind.all} that are not in your library`, own: `${kind.all} in your library`, unseen: kind.words }[spec.show];
      count.textContent = !all.length ? '' : fit != null ? `${Number(fit).toLocaleString('en-US')} ${fit === 1 ? kind.one : kind.all}${spec.show === 'own' ? ' in your library' : ''}` : what[0].toUpperCase() + what.slice(1);
    };
    async function load(fresh) {
      if (busy && !fresh) return;
      const my = busy = Math.random();
      if (fresh) { page = 1; had = new Set(); all = []; wall.classList.add('busy'); foot.replaceChildren(); if (!wall.children.length) wall.replaceChildren(...Array.from({ length: 12 }, () => el('i', { class: 'mv-ph' }))); }
      else foot.replaceChildren(el('small', { role: 'status' }, 'Loading…'));
      const d = await api(url(`/api/discover/${kind.path}/browse`, { state: spec.state, genre: spec.genre, show: spec.show === 'all' ? '' : spec.show, from: spec.from === FIRST ? '' : spec.from, to: spec.to === NOW ? '' : spec.to, imdb: spec.imdb, length: spec.length, sort: spec.sort === 'pop' ? '' : spec.sort, page: page > 1 ? page : '' })).catch((e) => ({ error: e.message }));
      if (me !== turn || my !== busy) return;
      busy = 0; wall.classList.remove('busy');
      if (fresh) wall.replaceChildren();
      // A page of this version with the server of the one before.
      if (!Array.isArray(d?.items)) { foot.replaceChildren(failed('This page needs the new version of NickSeer', 'Restart it and open this page again.', () => load(true))); count.textContent = ''; return; }
      const items = d.items.filter((c) => !had.has(c.id)); items.forEach((c) => had.add(c.id)); all.push(...items);
      if (fresh) fit = d.total ?? null;
      wall.append(...items.map((c, i) => (fresh && !i && c.backdrop ? wide(c) : poster(c))));
      statuses(items); words();
      if (d.next) page = d.next;
      foot.replaceChildren(...(d.error ? [failed(all.length ? `The next ${kind.all} could not be loaded` : 'The list could not be loaded right now', d.error, () => load(!all.length))]
        : [!all.length ? el('div', { class: 'empty' }, [el('h3', {}, d.next ? 'Nothing found yet' : tv ? 'No series fits all of this' : 'No movie fits all of this'), el('p', {}, d.next ? 'The most popular ones do not fit. There may be others further down the list.' : 'Take one filter away and there will be more.')]) : null,
          d.unknown && spec.show === 'unseen' ? el('p', { class: 'mv-tell' }, `Nobody is chosen, so NickSeer does not know what was ${tv ? 'started' : 'seen'} and leaves nothing out.`) : null, d.next ? button(all.length ? 'Show more' : 'Look further', '', '', () => load(false)) : null].filter(Boolean)));
    }
    load(true);
  }

  // ---- Top 250 ----
  async function top(me, again) {
    body.replaceChildren(waiting('list'));
    const d = await api(url(`/api/discover/${kind.path}/top`, { refresh: again ? '1' : '' })).catch((e) => ({ error: e.message }));
    if (me !== turn) return;
    if (!d?.items?.length) { body.replaceChildren(failed('The list could not be loaded right now', d?.error, () => show('top', true))); return; }
    const l = d.items.map((c) => ({ ...c, media, from: 'imdb' })), n = l.length, name = d.source === 'imdb-list' ? `IMDb Top ${n}` : `${n} best rated ${kind.all}`, own = d.have || 0, list = el('div', {});
    const ring = 97.4, knows = d.seen != null;
    if (!knows && kept.top === 'unseen') kept.top = 'all';
    const size = (c) => (c.minutes ? time(c.minutes) : c.seasonCount ? many(c.seasonCount, 'season') : '');
    const big = (c) => el('article', { class: 'mv-tb' }, [picture(c.backdrop, 'w780', 'hb-pic', true), shade(), opener(c, `Number ${c.rank}, ${c.title}`), el('span', { class: 'mv-no', 'aria-hidden': 'true' }, String(c.rank)),
      el('div', { class: 'mv-in' }, [nameOf(c, 230, 72), el('small', {}, [c.year, size(c), ratingOf(c) ? `${c.imdbRating ? 'IMDb ' : ''}${ratingOf(c).toFixed(1)}` : ''].filter(Boolean).join(' · ')), state(c)])]);
    const quick = (c) => { const box = el('span', { class: 'mv-q' }); return painted(box, () => { const s = stateOf(c);
      box.replaceChildren(s === 'in_library' ? el('span', { class: 'ok', role: 'img', 'aria-label': 'In library', title: 'In library', html: line(TICK, 20) }) : s === 'requested' ? el('span', { class: 'mv-word requested' }, 'Requested') : button('', line(PLUS), 'go icon', () => h.request(c), { title: 'Request', 'aria-label': `Request: ${c.title}` })); }); };
    const row = (c) => el('article', { class: 'mv-lr' }, [el('em', {}, String(c.rank)), el('div', { class: 'mv-sm' }, [picture(c.poster, 'w154')]),
      el('div', { class: 'mv-t' }, [el('b', {}, c.title), el('small', {}, [c.year, size(c), c.seen ? kind.seen : ''].filter(Boolean).join(' · '))]), ratingOf(c) ? el('strong', {}, ratingOf(c).toFixed(1)) : null, opener(c, `Number ${c.rank}, ${c.title}`), quick(c)]);
    const fill = () => {
      const some = l.filter((c) => (kept.top === 'miss' ? stateOf(c) !== 'in_library' : kept.top === 'own' ? stateOf(c) === 'in_library' : kept.top === 'unseen' ? !c.seen : true));
      const first = some.slice(0, 3), rest = some.slice(3);
      list.replaceChildren(...(some.length ? [el('div', { class: 'mv-t3' }, first.map(big)), rest.length ? el('div', { class: 'mv-ls' }, rest.map(row)) : null] : [el('div', { class: 'empty' }, [el('h3', {}, kept.top === 'miss' ? 'Nothing is missing' : kept.top === 'unseen' ? `You have ${tv ? 'started' : 'seen'} them all` : 'Nothing here yet')])]).filter(Boolean));
    };
    const told = [knows ? `You have ${tv ? 'started' : 'seen'} ${d.seen === n ? 'all' : d.seen} of them.` : '', own === n ? 'Nothing is missing.' : `${n - own} ${n - own === 1 ? 'is' : 'are'} missing.`].filter(Boolean).join(' ');
    body.replaceChildren(el('div', { class: 'mv-pg' }, [
      el('div', { class: 'mv-ring', 'aria-hidden': 'true', html: `<svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="15.5" stroke="#26292d"/>${own ? `<circle cx="18" cy="18" r="15.5" stroke="#6fd39a" stroke-dasharray="${own / n * ring} ${ring}" transform="rotate(-90 18 18)"/>` : ''}</svg><b>${own}</b>` }),
      el('div', {}, [el('h2', {}, own === n ? `You have the whole ${name}`.replace('whole ' + n, 'whole list of ' + n) : `You have ${own} of the ${name}`), el('p', {}, told)]),
      chips([['all', 'All'], ['miss', 'Missing'], ['own', 'In library'], ...(knows ? [['unseen', kind.notYet]] : [])], kept.top, (k) => { kept.top = k; fill(); }, 'Show')
    ]), list);
    fill(); statuses(l);
  }

  // ---- Collections ----
  async function collections(me, again) {
    body.replaceChildren(waiting('grid'), el('p', { class: 'mv-tell' }, 'Looking through the collections. The first time takes a little longer.'));
    const d = await api(url('/api/discover/collections', { refresh: again ? '1' : '' })).catch((e) => ({ error: e.message }));
    if (me !== turn) return;
    if (!d?.all?.length) { body.replaceChildren(failed(d && !d.error && d.all ? 'There are no collections to show yet' : 'The collections could not be loaded right now', d?.error, () => show('collections', true))); return; }
    const todo = d.incomplete || [], done = d.completed || [], pop = d.popular || [];
    const lists = { todo, done, pop, all: [...todo, ...done, ...pop] }, miss = todo.reduce((a, c) => a + c.parts.filter((p) => !p.inLibrary).length, 0);
    if (!lists[kept.last]?.length) kept.last = todo.length ? 'todo' : 'all';
    const grid = el('div', { class: 'mv-cg' }), foot = el('div', { class: 'mv-foot' });
    const card = (c, big) => {
      const box = el('article', { class: 'mv-cc' + (big ? ' l' : '') });
      const press = el('button', { class: 'hb-hit', type: 'button', 'data-nav': '', 'aria-label': `${c.name}, ${many(c.parts.length, 'film')}` });
      h.activate(press, () => h.openCollection(c.id, c.name));
      const inside = el('div', { class: 'mv-in' });
      box.append(...[picture(c.backdrop || c.poster, big ? 'w1280' : 'w780'), shade(), press, inside].filter(Boolean));
      return painted(box, () => {
        for (const p of c.parts) if (!p.inLibrary && asked.has(String(p.id))) p.isPending = true;
        const n = c.parts.length, own = c.parts.filter((p) => p.inLibrary).length, wait = c.parts.filter((p) => partOf(p) === 'asked').length, left = n - own - wait;
        const say = own === n ? 'Complete' : [left ? `${left} missing` : '', wait ? `${wait} requested` : ''].filter(Boolean).join(', ');
        inside.replaceChildren(el('b', {}, c.name), el('small', {}, [`${own} of ${n}`, say, c.formattedRevenue || ''].filter(Boolean).join(' · ')), bar(c.parts),
          el('div', { class: 'mv-ps' }, c.parts.slice(0, 8).map((p) => (partOf(p) === 'miss'
            ? el('button', { class: 'mv-pp miss', type: 'button', 'data-nav': '', title: `Request ${p.title}`, 'aria-label': `Request: ${p.title}`, onclick: () => h.request({ ...p, media: 'movie' }) }, [picture(p.poster, 'w185'), el('span', { html: line(PLUS, 20) })])
            : el('span', { class: 'mv-pp ' + partOf(p), title: p.title }, [picture(p.poster, 'w185')])))));
      });
    };
    const fill = () => {
      const l = lists[kept.last], n = l.length, big = [0, 4, 2][n % 3];   // no card stands alone in the last row
      let at = 0;
      const add = () => { grid.append(...l.slice(at, at + 18 + big).map((c, i) => card(c, at + i < big))); at += 18 + big; foot.replaceChildren(...(at < n ? [button('Show more', '', '', add)] : [])); };
      grid.className = 'mv-cg' + (n === 1 ? ' one' : ''); grid.replaceChildren(); add();
    };
    body.replaceChildren(el('div', { class: 'mv-pg flat' }, [el('div', {}, [el('h2', {}, todo.length ? `${many(todo.length, 'collection')} to finish` : 'Every collection you started is complete'),
      el('p', {}, [todo.length ? `${many(miss, 'film')} would complete ${todo.length === 1 ? 'it' : 'them all'}.` : '', done.length ? `${done.length} ${done.length === 1 ? 'is' : 'are'} complete already.` : ''].filter(Boolean).join(' '))]),
    chips([['todo', 'To finish'], ['done', 'Complete'], ['pop', 'Popular'], ['all', 'All']].filter(([k]) => lists[k].length), kept.last, (k) => { kept.last = k; fill(); }, 'Show')]), grid, foot);
    fill();
  }

  // ---- Not in library (TV): seasons that are out and not on Plex ----
  const missOf = (c) => c.parts.filter((s) => s.state === 'miss');
  const askSeasons = (c, label) => button(label || (missOf(c).length === 1 ? `Request season ${missOf(c)[0].n}` : `Request ${missOf(c).length} seasons`), line(PLUS), 'go', () => h.request(c), { 'aria-label': `Request the other seasons of ${c.title}` });
  const readSeasons = () => api(url('/api/discover/shows/seasons')).then((d) => { series.clear(); for (const c of [...(d?.items || []), ...(d?.asked || [])]) { if (c.seasons) { c.parts = c.seasons; delete c.seasons; } series.set(String(c.id), c); } return d; });
  // On Discover: series that only one season keeps from being complete.
  function oneSeason(me, near) {
    readSeasons().then((d) => {
      const one = (d?.items || []).filter((c) => missOf(c).length === 1 && c.parts.length > 1);
      if (me !== turn || !one.length) return;
      near.append(head('One season away', 'From your library', button('See all', '', '', () => show('seasons'))), el('div', { class: 'mv-ow' + (one.length === 1 ? ' one' : '') }, one.slice(0, 2).map((c) => {
        const s = missOf(c)[0], act = el('span', { class: 'hb-state' }), marks = el('div', {});
        return painted(el('article', { class: 'mv-oc' }, [picture(c.backdrop, 'w780'), shade(), opener(c, `${c.title}, season ${s.n} is not in your library`), el('div', { class: 'mv-in' }, [el('small', {}, `Season ${s.n} is not in your library`), el('b', {}, c.title), marks, act])]),
          () => { marks.replaceChildren(bar(c.parts)); act.replaceChildren(s.state === 'miss' ? askSeasons(c) : button('Requested', '', 'asked', () => h.openDetail(c), { 'aria-label': `Requested: ${c.title}` })); });
      })));
    }).catch(() => {});
  }
  async function seasons(me) {
    body.replaceChildren(waiting('grid'), el('p', { class: 'mv-tell' }, 'Comparing your series with all their seasons. The first time takes a little longer.'));
    const d = await readSeasons().catch((e) => ({ error: e.message }));
    if (me !== turn) return;
    if (!Array.isArray(d?.items)) { body.replaceChildren(d?.error ? failed('The seasons could not be read right now', d.error, () => show('seasons')) : failed('This page needs the new version of NickSeer', 'Restart it and open this page again.', () => show('seasons'))); return; }
    const l = d.items, miss = l.reduce((a, c) => a + missOf(c).length, 0);
    const lists = { all: l, mine: l.filter((c) => c.mine), one: l.filter((c) => missOf(c).length === 1), over: l.filter((c) => c.over), asked: d.asked || [] };
    if (!lists[kept.last]?.length) kept.last = l.length || !lists.asked.length ? 'all' : 'asked';
    const grid = el('div', { class: 'mv-cg' }), foot = el('div', { class: 'mv-foot' });
    const card = (c, big) => {
      const inside = el('div', { class: 'mv-in' }), box = el('article', { class: 'mv-cc' + (big ? ' l' : '') }, [picture(c.backdrop || c.poster, big ? 'w1280' : 'w780'), shade(), opener(c, `${c.title}, ${many(c.parts.length, 'season')}`), inside]);
      return painted(box, () => {
        const n = c.parts.length, own = c.parts.filter((s) => s.state === 'own').length, left = missOf(c), wait = n - own - left.length;
        // At most eight fit: the missing ones first, in their order.
        const some = n <= 8 ? c.parts : [...left, ...c.parts.filter((s) => s.state !== 'miss')].slice(0, 8).sort((a, b) => a.n - b.n);
        inside.replaceChildren(el('b', {}, c.title), el('small', {}, [`${own} of ${many(n, 'season')}`, left.length ? `${left.length} not in library` : '', wait ? `${wait} requested` : ''].filter(Boolean).join(' · ')), bar(c.parts),
          el('div', { class: 'mv-ps' }, some.map((s) => { const no = el('em', {}, String(s.n)), pic = picture(s.poster || c.poster, 'w185'); return s.state === 'miss'
            ? el('button', { class: 'mv-pp miss', type: 'button', 'data-nav': '', title: `Request season ${s.n}`, 'aria-label': `Request season ${s.n} of ${c.title}`, onclick: () => h.request({ ...c, onlySeason: s.n }) }, [pic, el('span', { html: line(PLUS, 20) }), no])
            : el('span', { class: 'mv-pp ' + s.state, title: `Season ${s.n}` }, [pic, no]); })),
          ...(left.length > 1 ? [el('div', { class: 'mv-all' }, [askSeasons(c)])] : []));
      });
    };
    const fill = () => wall(lists[kept.last], card, grid, foot);
    const names = [['all', 'All'], ['mine', 'What I watch'], ['one', 'One season away'], ['over', 'Ended series'], ['asked', 'Requested']].filter(([k]) => lists[k].length);
    body.replaceChildren(el('div', { class: 'mv-pg flat' }, [el('div', {}, [el('h2', {}, l.length ? `${many(l.length, 'series', 'series')} with seasons you do not have` : 'You have every season of your series'),
      el('p', {}, [l.length ? `${many(miss, 'season')} would complete ${l.length === 1 ? 'it' : 'them all'}.` : '', d.complete ? `${many(d.complete, 'series', 'series')} ${d.complete === 1 ? 'has' : 'have'} every season.` : '', d.unread ? `${d.unread} could not be compared just now.` : ''].filter(Boolean).join(' '))]),
    names.length > 1 ? chips(names, kept.last, (k) => { kept.last = k; fill(); }, 'Show') : null]), grid, foot);
    if (names.length) fill();
  }

  // Cards in rows of three; the first ones wide, so that the last row is full.
  function wall(l, card, grid, foot) {
    const n = l.length, big = [0, 4, 2][n % 3];
    let at = 0;
    const add = () => { grid.append(...l.slice(at, at + 18 + big).map((c, i) => card(c, at + i < big))); at += 18 + big; foot.replaceChildren(...(at < n ? [button('Show more', '', '', add)] : [])); };
    grid.className = 'mv-cg' + (n === 1 ? ' one' : ''); grid.replaceChildren(); add();
  }

  // ---- Ready to watch (TV): on Plex, and this person has not seen it ----
  const inPlex = (href, cls, label, inside) => el('a', { class: cls, href, target: '_blank', rel: 'noopener noreferrer', 'data-nav': '', 'aria-label': label, title: label }, inside);
  function readyCard(c, big) {
    const n = c.parts.length, seen = c.parts.filter((s) => s.state === 'seen').length;
    // At most eight fit: from the season they are at.
    const from = Math.max(0, Math.min(c.parts.findIndex((s) => s.n === c.next?.season) - 1, n - 8)), some = n <= 8 ? c.parts : c.parts.slice(from, from + 8);
    return el('article', { class: 'mv-cc' + (big ? ' l' : '') }, [picture(c.backdrop || c.poster, big ? 'w1280' : 'w780'), shade(), opener(c, `${c.title}, ${many(c.left, 'episode')} to watch`), el('div', { class: 'mv-in' }, [el('b', {}, c.title),
      el('small', {}, [c.started && c.next ? `Next: season ${c.next.season}, episode ${c.next.episode}` : many(n, 'season'), `${many(c.left, 'episode')} to watch`].join(' · ')), bar(c.parts),
      el('div', { class: 'mv-ps' }, some.map((s) => { const no = el('em', {}, String(s.n)), pic = picture(s.poster || c.poster, 'w185'), name = `Season ${s.n}`;
        return s.state === 'seen' ? el('span', { class: 'mv-pp seen', title: `${name}, seen` }, [pic, el('span', { html: line(TICK, 20) }), no])
          : inPlex(s.link, 'mv-pp open', `${name} of ${c.title}, ${s.state === 'part' ? `${s.seen} of ${s.of} episodes seen` : many(s.of, 'episode')}. Open in Plex`, [pic, no, s.state === 'part' ? el('i', { class: 'mv-far' }, el('u', { style: `width:${Math.round(s.seen / s.of * 100)}%` })) : null].filter(Boolean)); })),
      el('div', { class: 'mv-all' }, [inPlex(c.link, 'hb-b plexy', `Open ${c.title} in Plex`, [el('span', { html: PLAY }), el('span', {}, seen || c.started ? 'Continue in Plex' : 'Open in Plex')])])])]);
  }
  async function ready(me) {
    body.replaceChildren(waiting('grid'), el('p', { class: 'mv-tell' }, 'Looking at what you have seen.'));
    const d = await api(url('/api/discover/shows/ready')).catch((e) => ({ error: e.message }));
    if (me !== turn) return;
    if (d?.error || !Array.isArray(d?.items)) { body.replaceChildren(d?.error ? failed('Your series could not be read right now', d.error, () => show('ready')) : failed('This page needs the new version of NickSeer', 'Restart it and open this page again.', () => show('ready'))); return; }
    if (d.nobody) { body.replaceChildren(el('div', { class: 'mv-pg flat' }, [el('div', {}, [el('h2', {}, 'Choose who is watching'), el('p', {}, 'This list is different for each person, so NickSeer has to know who you are.')])])); return; }
    const l = d.items.map((c) => ({ ...c, parts: c.seasons, seasons: undefined })), lists = { all: l, on: l.filter((c) => c.started), new: l.filter((c) => !c.started), one: l.filter((c) => c.started && c.parts.filter((s) => s.state !== 'seen').length === 1) };
    if (!lists[kept.ready]?.length) kept.ready = 'all';
    const grid = el('div', { class: 'mv-cg' }), foot = el('div', { class: 'mv-foot' }), fill = () => wall(lists[kept.ready], readyCard, grid, foot);
    const names = [['all', 'All'], ['on', 'I started'], ['new', 'Not started'], ['one', 'One season left']].filter(([k]) => lists[k].length);
    body.replaceChildren(el('div', { class: 'mv-pg flat' }, [el('div', {}, [el('h2', {}, l.length ? `${many(l.length, 'series', 'series')} ready to watch` : 'You have seen every series in your library'),
      el('p', {}, [l.length ? `In your library, with episodes you have not seen. You started ${lists.on.length === l.length ? (l.length === 1 ? 'it' : 'all of them') : lists.on.length || 'none'}${lists.on.length && lists.on.length < l.length ? ' of them' : ''}.` : '', d.done && l.length ? `You have seen ${many(d.done, 'more series', 'more series')} to the end.` : ''].filter(Boolean).join(' '))]),
    names.length > 1 ? chips(names, kept.ready, (k) => { kept.ready = k; fill(); }, 'Show') : null]), grid, foot);
    if (l.length) fill();
  }

  const PAGES = tv ? { discover, browse, top, ready, seasons } : { discover, browse, top, collections };
  function show(key, again) {
    const me = ++turn; onTab(key); paints.clear();
    [...tabs.children].forEach((b, i) => { const on = TABS[i][0] === key; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); if (on && tabs.isConnected && tabs.scrollWidth > tabs.clientWidth) tabs.scrollTo({ left: b.offsetLeft - (tabs.clientWidth - b.offsetWidth) / 2, behavior: 'smooth' }); });
    return PAGES[key](me, again);
  }
  TABS.forEach(([key, name]) => tabs.append(el('button', { type: 'button', 'data-nav': '', onclick: () => show(key) }, name)));
  return { node, start: () => show(PAGES[tab] ? tab : 'discover', force) };
}

// ---- the window of one collection (collections.js opens it) ----
// h: { request, open, requestAll, close, people } - people(ids) gives who watched
// each film, for admins only; the server refuses everybody else.
export function collectionSheet(cardEl, col, h) {
  const parts = Array.isArray(col.parts) ? col.parts : [], sized = (u, s) => String(u || '').replace(/\/t\/p\/[^/]+\//, `/t/p/${s}/`);
  const pic = (src, size, cls) => (src ? el('img', { class: cls, src: sized(src, size), alt: '', loading: 'lazy', decoding: 'async', onerror: (e) => e.target.remove() }) : null);
  const years = parts.map((p) => p.year).filter(Boolean).sort(), top = el('div', { class: 'cs-in' }), who = new Map();
  const film = (p) => ({ id: p.id, media: 'movie', title: p.title, poster: p.poster, backdrop: p.backdrop, year: p.year });
  const paint = () => {
    const own = parts.filter((p) => p.inLibrary).length, miss = parts.filter((p) => partOf(p) === 'miss');
    const span = years.length ? (years[0] === years.at(-1) ? years[0] : `${years[0]} to ${years.at(-1)}`) : '';
    top.replaceChildren(...[el('h1', {}, col.name), el('p', {}, [`${many(parts.length, 'film')}${span ? `, ${span}` : ''}.`, parts.length && own === parts.length ? 'You have them all.' : own ? `You have ${own}.` : 'You have none of them yet.'].join(' ')), bar(parts),
      el('div', { class: 'hb-acts' }, [miss.length ? el('button', { class: 'hb-b go', id: 'btnRequestCollection', type: 'button', 'data-nav': '', html: line(PLUS) + `<span>${miss.length === 1 ? 'Request the missing one' : `Request the ${miss.length} missing`}</span>`, onclick: () => h.requestAll(col) }) : null,
        col.formattedRevenue ? el('span', { class: 'cs-money', title: `Worldwide box office: ${col.fullRevenue || col.formattedRevenue}` }, [el('b', {}, col.formattedRevenue), ' at the box office']) : null])].filter(Boolean));
    list.replaceChildren(...parts.map((p) => {
      const s = partOf(p), faces = who.get(String(p.id)) || [];
      const open = el('button', { class: 'hb-hit', type: 'button', 'data-nav': '', 'aria-label': [p.title, p.year].filter(Boolean).join(', '), onclick: () => h.open(film(p)) });
      return el('article', { class: 'cs-film ' + s }, [el('span', { class: 'cs-year' }, p.year || 'Soon'), el('div', { class: 'cs-po' }, [pic(p.poster, 'w342')]), open, el('div', { class: 'cs-text' }, [
        el('b', {}, p.title), el('small', {}, [el('span', { class: 'cs-y' }, p.year || 'Soon'), p.imdbRating ? el('span', {}, `IMDb ${Number(p.imdbRating).toFixed(1)}`) : p.rating ? el('span', {}, `★ ${Number(p.rating).toFixed(1)}`) : null, p.formattedRevenue ? el('span', {}, p.formattedRevenue) : null]),
        p.overview ? el('p', {}, p.overview) : null,
        el('div', { class: 'cs-do' }, [s === 'own' ? el('span', { class: 'cs-own', html: line(TICK) + 'In library' }) : s === 'asked' ? el('span', { class: 'cs-asked' }, 'Requested') : el('button', { class: 'hb-b go', type: 'button', 'data-nav': '', 'aria-label': `Request: ${p.title}`, html: line(PLUS) + '<span>Request</span>', onclick: () => h.request(film(p)) }),
          faces.length ? faceRow(faces, 26) : null])])]);
    }));
  };
  const list = el('div', { class: 'cs-films' });
  cardEl.replaceChildren(el('button', { class: 'modal-close', id: 'modalCloseBtn', type: 'button', 'data-nav': '', 'aria-label': 'Close', onclick: h.close }, '✕'),
    el('div', { class: 'cs hb' }, [el('div', { class: 'cs-hero' }, [pic(col.backdrop || parts.find((p) => p.backdrop)?.backdrop || col.poster, 'w1280', 'hb-pic'), el('span', { class: 'cs-shade' }), top]), el('div', { class: 'cs-body' }, [col.overview ? el('p', { class: 'cs-about' }, col.overview) : null, list])]));
  paint();
  const root = cardEl.firstElementChild;
  const onAsked = (e) => { if (!root.isConnected) { document.removeEventListener('ns:requested', onAsked); return; } const p = parts.find((x) => String(x.id) === String(e.detail?.id) && !x.inLibrary); if (p && !p.isPending) { p.isPending = true; paint(); } };
  document.addEventListener('ns:requested', onAsked);
  h.people?.(parts.filter((p) => p.inLibrary).map((p) => p.id)).then((got) => { if (!root.isConnected || !got) return; for (const [id, l] of Object.entries(got)) who.set(String(id), l); if ([...who.values()].some((l) => l.length)) paint(); }).catch(() => {});
}

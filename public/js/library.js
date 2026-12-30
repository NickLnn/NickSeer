// library.js: the "Library" page (admins). Everything on Plex next to who
// watched it and when. It only shows; nothing is deleted from here.
import { el, api, toast, authToken } from './util.js';
import { nameOf } from './titlelogo.js';
import { face as avatar } from './people.js';
import { peoplePicker } from './livepages.js';

const app = () => document.getElementById('app');
const active = () => document.querySelector('.nav-link[data-view="library"]')?.classList.contains('active');
const post = (path, body) => api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => ({ error: 'NickSeer is not reachable right now.' }));
// Right after an update, before the restart, the server does not know these addresses.
const get = (path, force) => api(path, { force }).then((r) => (r && typeof r === 'object' ? r : { error: 'NickSeer was just updated. Restart it to use this page.' })).catch(() => ({ error: 'NickSeer is not reachable right now.' }));

// ---- how things read ----
const size = (b) => (b >= 1e12 ? (b / 1e12).toFixed(b >= 1e13 ? 1 : 2) + ' TB' : b >= 1e9 ? Math.round(b / 1e9) + ' GB' : Math.max(b ? 1 : 0, Math.round(b / 1e6)) + ' MB');
const n = (v) => Number(v || 0).toLocaleString('en-US');
const day = (s) => (s ? new Date(s * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
// Watched time in days of 24 hours; less than a day stays in hours.
const time = (s) => { const d = (s || 0) / 86400, h = (s || 0) / 3600, r = (v) => (v < 9.95 ? Math.round(v * 10) / 10 : Math.round(v)); if (r(d) >= 1) return `${r(d).toLocaleString('en-US')} ${r(d) === 1 ? 'day' : 'days'}`; return h >= 0.95 ? `${r(h)} ${r(h) === 1 ? 'hour' : 'hours'}` : `${Math.round((s || 0) / 60)} min`; };
const some = (v, one, many = one + 's') => `${n(v)} ${v === 1 ? one : many}`;
export function ago(s, now = Date.now() / 1000) {
  const d = Math.max(0, (now - s) / 86400);
  if (d < 1) return 'today'; if (d < 2) return 'yesterday'; if (d < 31) return `${Math.floor(d)} days ago`;
  if (d < 365) { const m = Math.max(1, Math.round(d / 30.44)); return m === 1 ? 'a month ago' : `${m} months ago`; }
  const y = Math.max(1, Math.round(d / 365.25 * 2) / 2); return y === 1 ? 'a year ago' : `${String(y).replace('.5', '½')} years ago`;
}
const lastSeen = (i) => (!i.plays ? 'Never watched' : i.byMark ? 'Marked as watched' : `Watched ${ago(i.last)}`);

const TABS = [['overview', 'Overview'], ['titles', 'Titles'], ['open', 'Not finished'], ['problems', 'Problems']];
const SHOW = [['', 'All'], ['never', 'Never watched'], ['idle', 'Not watched for'], ['started', 'Started, not finished'], ['watched', 'Watched'], ['versions', 'Duplicates']];
const SORT = [['idle', 'Untouched longest'], ['size', 'Largest'], ['spare', 'Biggest duplicates'], ['value', 'Least watched for its size'], ['plays', 'Most played'], ['hours', 'Most time watched'], ['last', 'Watched last'], ['added', 'Added last'], ['title', 'Name']];
const MONTHS = [[3, '3 months'], [6, '6 months'], [12, '1 year'], [24, '2 years'], [36, '3 years']];
const START = { show: '', months: 12, media: '', section: '', res: '', q: '', sort: 'idle' };

let tab = 'overview', f = { ...START }, seq = 0, sections = [];
const alive = (s) => s === seq && !!document.getElementById('libView');

function head(o) {
  const v = document.getElementById('libHead'); if (!v) return;
  const seg = el('div', { class: 'lb-tabs', role: 'tablist' }, TABS.map(([k, label]) => el('button', { type: 'button', role: 'tab', 'data-nav': '', 'aria-selected': String(tab === k), onclick: () => { tab = k; draw(); } }, [label, k === 'problems' && o?.problems ? el('b', {}, String(o.problems)) : null])));
  v.replaceChildren(el('div', { class: 'lb-h' }, [el('h1', {}, 'Library'), el('p', {}, tab === 'open' ? 'Everything somebody started and did not finish' : o?.all ? `${n(o.all.n)} titles, ${size(o.all.size)}${o.playsSince ? `. Watching is known since ${new Date(o.playsSince * 1000).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}.` : ''}` : 'Reading Plex…')]), seg);
}
const oops = (text, again) => el('div', { class: 'lb-empty' }, [el('p', {}, text), again ? el('button', { class: 'lb-btn', type: 'button', 'data-nav': '', onclick: again }, 'Try again') : null]);
const go = (filter) => { f = { ...START, ...filter }; tab = 'titles'; draw(); window.scrollTo(0, 0); };

async function draw(force = false) {
  hideTip();
  const root = app(); if (!root) return;
  const my = ++seq;
  if (!document.getElementById('libView')) root.replaceChildren(el('div', { id: 'libView', class: 'lb' }, [el('div', { id: 'libHead', class: 'lb-head' }), el('div', { id: 'libBody' })]));
  const body = document.getElementById('libBody');
  head(lastOverview);
  if (tab !== 'overview' || !lastOverview) body.replaceChildren(el('div', { class: 'lb-wait', role: 'status' }, tab === 'overview' ? 'Reading every title and every play. The first time takes a few seconds.' : 'Loading…'));
  const o = await get('/api/library/overview' + (force ? '?refresh=1' : ''), true);
  if (!alive(my)) return;
  if (!o.error) { lastOverview = o; sections = o.sections || []; head(o); }
  if (tab === 'problems') return problems(body, my);
  if (o.error) return body.replaceChildren(oops(o.error, () => draw()));
  if (tab === 'titles') return titles(body, my);
  if (tab === 'open') return unfinished(body, my);
  overview(body, o, my);
}
let lastOverview = null;

// ---- not finished ----
// Everything somebody started and did not finish, a line for each person.
const half = { person: '', media: '', when: '', sort: '' };
function unfinished(body, my) {
  const who = el('div', {}), grid = el('div', { class: 'nf' }), more = el('div', { class: 'lb-more' });
  let run = 0, shown = 0, cols = [];
  const chips = (key, list, label) => { const box = el('div', { class: 'mv-chips', role: 'group', 'aria-label': label }, list.map(([v, t]) => el('button', { type: 'button', 'data-nav': '', class: half[key] === v ? 'on' : '', 'aria-pressed': String(half[key] === v), onclick: (e) => { half[key] = v; [...box.children].forEach((b) => { b.classList.toggle('on', b === e.currentTarget); b.setAttribute('aria-pressed', String(b === e.currentTarget)); }); load(); } }, t))); return box; };
  const sort = el('select', { class: 'mv-sort', 'aria-label': 'Order', 'data-nav': '', onchange: (e) => { half.sort = e.target.value; load(); } }, [['', 'Watched last'], ['near', 'Nearly finished'], ['long', 'Left longest ago']].map(([v, t]) => el('option', { value: v }, t))); sort.value = half.sort;
  const left = (m) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`);
  const lineOf = (i) => (p) => {
    const part = i.media === 'tv' ? p.episodes / i.episodes * 100 : p.percent, rest = Math.max(1, Math.round((i.minutes || 0) * (1 - p.percent / 100)));
    return el('div', { class: 'nf-p' }, [avatar(p, 34), el('div', {}, [el('p', {}, [el('b', {}, p.name), el('span', {}, i.media === 'tv' ? `${n(p.episodes)} of ${some(i.episodes, 'episode')}` : i.minutes ? `${left(rest)} left` : `${p.percent}% watched`)]), el('span', { class: 'lv-bar' }, [el('i', { style: `width:${Math.max(2, part)}%` })]), el('small', {}, p.last ? ago(p.last) : '')])]);
  };
  const cardOf = (i) => el('article', { class: 'nf-c' }, [el('button', { class: 'nf-pic', type: 'button', 'data-nav': '', 'aria-label': i.title, onclick: () => openTitle(i) }, [i.backdrop || i.poster ? el('img', { src: i.backdrop || i.poster, alt: '', loading: 'lazy', decoding: 'async', onerror: (e) => e.target.remove() }) : null, el('span', { class: 'hb-shade' }), nameOf(i, 150, 46)]),
    el('div', { class: 'nf-b' }, [el('small', { class: 'k' }, i.media === 'tv' ? `Series, ${some(i.episodes, 'episode')}` : ['Movie', i.minutes ? left(Math.round(i.minutes)) : i.year].filter(Boolean).join(', ')), ...i.people.map(lineOf(i))])]);
  // Each card goes to the shortest column, so the last watched stay on top.
  const lay = (items) => { for (const i of items) { const at = cols.reduce((a, c) => (c.h < a.h ? c : a)); at.h += 214 + i.people.length * 66; at.node.append(cardOf(i)); } };
  let all = [];
  const columns = () => Math.max(1, Math.min(5, Math.floor((grid.clientWidth + 18) / 330)));
  const start = () => { cols = Array.from({ length: columns() }, () => ({ h: 0, node: el('div', {}) })); grid.replaceChildren(...cols.map((c) => c.node)); };
  const size = new ResizeObserver(() => { if (!grid.isConnected) { size.disconnect(); return; } if (all.length && columns() !== cols.length) { start(); lay(all); } });
  const load = async (from = 0) => {
    const mine = ++run;
    if (!from) { grid.classList.add('dim'); shown = 0; }
    const d = await get('/api/library/unfinished?' + new URLSearchParams({ ...half, from }), true);
    if (mine !== run || !alive(my)) return;
    grid.classList.remove('dim');
    if (d.error || !d.items) { all = []; grid.replaceChildren(oops(d.error || 'NickSeer was just updated. Restart it to use this page.', () => load())); more.replaceChildren(); return; }
    const l = d.people.map((p) => ({ ...p, id: p.name })); l.total = d.all;
    who.replaceChildren(peoplePicker(l, half.person, (id) => { half.person = id; load(); }, 54));
    if (!from) { all = []; start(); }
    all.push(...d.items); lay(d.items); shown = from + d.items.length;
    if (!d.n) grid.replaceChildren(oops(half.person || half.media || half.when ? 'Nothing fits these filters.' : 'Everybody finished what they started.'));
    more.replaceChildren(...(shown < d.n ? [el('button', { class: 'lb-btn', type: 'button', 'data-nav': '', onclick: (e) => { e.target.disabled = true; load(shown); } }, `Show more (${n(d.n - shown)} left)`)] : []));
  };
  body.replaceChildren(who, el('div', { class: 'nf-line' }, [chips('media', [['', 'Movies and series'], ['movie', 'Movies'], ['tv', 'Series']], 'Type'), chips('when', [['', 'Any time'], ['30', 'Last 30 days'], ['old', 'Older than 6 months']], 'When'), sort]), grid, more);
  size.observe(grid);
  load();
}

// ---- charts ----
// One colour: they show how much, never who. The value is written beside each bar.
let tipEl = null;
function tip(node, text) {
  const show = () => {
    if (!tipEl) { tipEl = el('div', { class: 'lb-tip', role: 'status' }); document.body.append(tipEl); }
    tipEl.textContent = text; tipEl.hidden = false;
    const r = node.getBoundingClientRect(), w = tipEl.offsetWidth;
    tipEl.style.left = Math.min(innerWidth - w - 8, Math.max(8, r.left + r.width / 2 - w / 2)) + 'px'; tipEl.style.top = Math.max(8, r.top - tipEl.offsetHeight - 8) + 'px';
  };
  const hide = () => { if (tipEl) tipEl.hidden = true; };
  // With a finger only a real tap shows it: a scroll may start on a bar too.
  node.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch') show(); });
  node.addEventListener('focus', () => { if (node.matches(':focus-visible')) show(); }); node.addEventListener('blur', hide);
  node.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') hide(); }); node.addEventListener('click', show);
  return node;
}
// A tapped bar keeps the focus, so on a phone the label would stay on the glass
// while the page moves under it.
const hideTip = () => { if (tipEl) tipEl.hidden = true; };
for (const ev of ['scroll', 'touchmove', 'resize', 'view:changed']) (ev === 'view:changed' ? document : window).addEventListener(ev, hideTip, { capture: true, passive: true });
document.addEventListener('pointerdown', (e) => { if (!e.target.closest?.('.lb-grow .c span')) hideTip(); }, true);
const bars = (rows) => { const top = Math.max(1, ...rows.map((r) => r.v)); return el('div', { class: 'lb-bars' }, rows.map((r) => el(r.go ? 'button' : 'div', { class: 'lb-bar', ...(r.go ? { type: 'button', 'data-nav': '', onclick: r.go } : {}) }, [el('span', { class: 'k' }, r.k), el('span', { class: 't' }, [el('i', { style: `width:${Math.max(0.6, r.v / top * 100)}%` })]), el('span', { class: 'v' }, r.text)]))); };
const card = (title, note, node) => el('section', { class: 'lb-card' }, [el('h2', {}, title), note ? el('p', {}, note) : null, node]);
function growth(rows) {
  const top = Math.max(1, ...rows.map((r) => r.total)), name = (m, long) => new Date(m + '-15').toLocaleDateString(undefined, { month: long ? 'long' : 'short', year: 'numeric' });
  return el('div', { class: 'lb-grow' }, [
    el('div', { class: 'c' }, rows.map((r) => tip(el('span', { tabindex: '0', 'aria-label': `${name(r.month, 1)}: ${size(r.total)}, ${size(r.added)} added` }, [el('i', { style: `height:${r.total / top * 100}%` })]), `${name(r.month, 1)}: ${size(r.total)}, ${size(r.added)} added`))),
    el('div', { class: 'x' }, [el('span', {}, `${name(rows[0].month)}: ${size(rows[0].total)}`), el('span', {}, `now: ${size(rows[rows.length - 1].total)}`)])
  ]);
}

function overview(body, o, my) {
  const pct = (a, b) => (b ? Math.round(a / b * 100) : 0);
  const tile = (value, label, sub, fn) => el(fn ? 'button' : 'div', { class: 'lb-tile', ...(fn ? { type: 'button', 'data-nav': '', onclick: fn } : {}) }, [el('strong', {}, value), el('span', {}, label), el('small', {}, sub)]);
  const idle = el('div', { class: 'lb-idle' });
  body.replaceChildren(
    ...(o.missing?.length ? [el('p', { class: 'lb-warn' }, `Could not read ${o.missing.join(' and ')} just now, so some titles may look less watched than they are.`)] : []),
    el('div', { class: 'lb-tiles' }, [
      tile(n(o.movies.n), 'Movies', `${size(o.movies.size)}, ${pct(o.watched.movies, o.movies.n)}% watched`, () => go({ media: 'movie', sort: 'added' })),
      tile(n(o.series.n), 'Series', `${size(o.series.size)}, ${pct(o.watched.episodes, o.series.episodes)}% of ${n(o.series.episodes)} episodes watched`, () => go({ media: 'tv', sort: 'added' })),
      tile(time(o.seconds), 'Watched in total', 'day and night, by everyone together', () => go({ sort: 'hours' })),
      tile(n(o.never.n), 'Never watched', `by anyone, ${size(o.never.size)}`, () => go({ show: 'never', sort: 'size' })),
      tile(n(o.idle.n), 'Not watched for a year', size(o.idle.size), () => go({ show: 'idle', sort: 'size' })),
      tile(n(o.versions.n), 'Duplicates', `the smaller files take ${size(o.versions.size)}`, () => go({ show: 'versions', sort: 'spare' }))
    ]),
    o.people?.length ? el('section', { class: 'lb-top' }, [el('div', { class: 'lb-sech' }, [el('h2', {}, 'Who watches the most')]), el('div', { class: 'lv-tops' }, o.people.map((p) => el('article', { class: 'lv-top' }, [avatar(p, 60), el('b', {}, p.name), el('strong', {}, time(p.seconds)), el('small', {}, [p.movies ? some(p.movies, 'movie') : '', p.episodes ? some(p.episodes, 'episode') : ''].filter(Boolean).join(', '))])))]) : '',
    idle,
    el('div', { class: 'lb-cards' }, [
      card('Size over two years', 'By the date each file was added.', growth(o.growth)),
      card('Quality', 'Space each one takes. Press one to see its titles.', bars(o.quality.map((q) => ({ k: q.name, v: q.size, text: size(q.size), go: () => go({ res: q.name, sort: 'size' }) })))),
      card('What gets watched', 'Days of watching by genre. A title can have more than one.', bars(o.genres.map((g) => ({ k: g.name, v: g.seconds, text: time(g.seconds) })))),
      card('Video format', 'HEVC and AV1 need about half the space of H.264.', bars(o.codecs.map((c) => ({ k: c.name, v: c.size, text: size(c.size) }))))
    ]),
    el('p', { class: 'lb-foot' }, [`Read from Plex ${Date.now() / 1000 - o.at < 90 ? 'just now' : `${Math.round((Date.now() / 1000 - o.at) / 60)} minutes ago`}. `, el('button', { type: 'button', 'data-nav': '', onclick: () => draw(true) }, 'Read again')])
  );
  // The largest ones nobody watched for a year.
  if (o.idle.n) get('/api/library/titles?show=idle&months=12&sort=size').then((d) => {
    if (!alive(my) || !d.items?.length) return;
    const row = el('div', { class: 'lb-row' }, d.items.slice(0, 14).map((i) => el('button', { class: 'lb-post', type: 'button', 'data-nav': '', onclick: () => openTitle(i) }, [art(i), el('b', {}, i.title), el('span', {}, `${size(i.size)}, ${lastSeen(i).toLowerCase()}`)])));
    idle.replaceChildren(el('div', { class: 'lb-sech' }, [el('h2', {}, 'Largest, not watched for a year'), el('button', { type: 'button', 'data-nav': '', onclick: () => go({ show: 'idle', sort: 'size' }) }, 'Show all')]), row);
  });
}
const art = (i) => (i.poster ? el('img', { src: i.poster, alt: '', loading: 'lazy' }) : el('span', { class: 'lb-noart', 'aria-hidden': 'true' }, (i.title || '?')[0]));
const openTitle = (i) => { if (i.id) window.openDetail?.({ id: i.id, media: i.media, title: i.title, year: i.year, poster: i.poster?.replace('/w185/', '/w500/') }); else files(i); };
const files = (i) => window.openLibraryInfo?.({ key: i.key, media: i.media, title: i.title, year: i.year, poster: i.poster });

// ---- people ----
// Their Plex picture; the first letter stands under it for when there is none.
const face = (p) => el('span', { class: 'lb-face', title: p.name }, [el('i', { 'aria-hidden': 'true' }, (p.name || '?')[0].toUpperCase()), p.thumb ? el('img', { src: p.thumb, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => e.target.remove() }) : null]);
const faces = (i, cls = '') => (i.faces?.length ? el('span', { class: 'lb-faces ' + cls, role: 'img', 'aria-label': 'Watched by ' + i.faces.map((p) => p.name).join(', ') + (i.people > i.faces.length ? ` and ${i.people - i.faces.length} more` : '') }, [...i.faces.map(face), i.people > i.faces.length ? el('b', {}, '+' + (i.people - i.faces.length)) : null]) : null);
function people(d) {
  const did = (p) => {
    const what = d.media === 'tv' ? (p.episodes ? `${n(p.episodes)} of ${some(d.episodes, 'episode')}` : 'Started') : !p.plays ? '' : p.episodes ? some(p.plays, 'time') : 'Not finished';
    return [what, p.seconds ? time(p.seconds) : '', p.plays ? '' : 'marked as watched, not played'].filter(Boolean).join(', ');
  };
  return el('section', { class: 'lb-who' }, [el('h4', {}, `Watched by ${some(d.watchers.length, 'person', 'people')}`), el('ul', {}, d.watchers.map((p) => el('li', {}, [face(p), el('span', {}, [el('strong', {}, p.name), el('small', {}, did(p)), p.last ? el('small', {}, p.plays ? `Last time ${ago(p.last)}` : `Marked ${ago(p.last)}`) : null])])))]);
}

// ---- titles ----
function titles(body, my) {
  const list = el('div', { class: 'lb-list' }), sum = el('p', { class: 'lb-sum', role: 'status' }), more = el('div', { class: 'lb-more' });
  let run = 0, shown = 0;
  const pick = (key, opts, label) => { const s = el('select', { 'aria-label': label, 'data-nav': '', onchange: (e) => { f[key] = e.target.value; load(); } }, opts.map(([v, t]) => el('option', { value: v }, t))); s.value = String(f[key]); return s; };
  const months = pick('months', MONTHS, 'How long'); months.className = 'lb-long';
  const chips = el('div', { class: 'lb-chips', role: 'group', 'aria-label': 'Show' });
  const drawChips = () => {
    chips.replaceChildren(...SHOW.map(([k, t]) => el('button', { type: 'button', 'data-nav': '', 'aria-pressed': String(f.show === k), onclick: () => { f.show = k; drawChips(); load(); } }, k === 'idle' ? `${t} ${MONTHS.find((m) => m[0] === Number(f.months))[1]}` : t)));
    months.hidden = f.show !== 'idle';
    requestAnimationFrame(() => { const on = chips.querySelector('[aria-pressed="true"]'); if (on) chips.scrollLeft = on.offsetLeft - chips.offsetLeft - 60; });
  };
  months.addEventListener('change', drawChips);
  let wait = 0;
  const search = el('input', { type: 'search', placeholder: 'Search in the library', 'aria-label': 'Search in the library', value: f.q, 'data-nav': '', oninput: (e) => { clearTimeout(wait); wait = setTimeout(() => { f.q = e.target.value.trim(); load(); }, 250); } });
  const load = async (from = 0) => {
    const mine = ++run;
    if (!from) { list.classList.add('dim'); shown = 0; }
    const d = await get('/api/library/titles?' + new URLSearchParams({ ...f, from }));
    if (mine !== run || !alive(my)) return;
    list.classList.remove('dim');
    if (d.error) { list.replaceChildren(oops(d.error, () => load())); sum.textContent = ''; more.replaceChildren(); return; }
    if (!from) list.replaceChildren();
    list.append(...d.items.map(rowOf)); shown = from + d.items.length;
    sum.textContent = d.n ? `${some(d.n, 'title')}, ${size(d.size)}${f.show === 'versions' ? `. The smaller files take ${size(d.spare)}.` : ''}` : '';
    if (!d.n) list.replaceChildren(oops('Nothing fits these filters.'));
    more.replaceChildren(...(shown < d.n ? [el('button', { class: 'lb-btn', type: 'button', 'data-nav': '', onclick: (e) => { e.target.disabled = true; load(shown); } }, `Show more (${n(d.n - shown)} left)`)] : []));
  };
  drawChips();
  body.replaceChildren(
    el('div', { class: 'lb-tools' }, [search, months, pick('media', [['', 'Movies and series'], ['movie', 'Movies'], ['tv', 'Series']], 'Type'),
      sections.length > 1 ? pick('section', [['', 'All libraries'], ...sections.map((s) => [s.title, s.title])], 'Library') : null,
      pick('res', [['', 'Any quality'], ...(lastOverview?.quality || []).map((q) => [q.name, q.name])], 'Quality'), pick('sort', SORT, 'Sort by')]),
    chips, sum,
    el('div', { class: 'lb-cols', 'aria-hidden': 'true' }, ['', 'Title', 'Size', 'Quality', 'Added', 'Watched', 'Last watched'].map((t) => el('span', {}, t))),
    list, more, el('p', { class: 'lb-foot' }, 'NickSeer never deletes a file. To remove a title, open its page and use Radarr or Sonarr.'));
  load();
}
const watchedText = (i) => (i.media === 'tv' ? `${n(i.watchedEpisodes)} of ${some(i.episodes, 'episode')}` : i.plays ? (i.byMark ? 'Marked' : i.finished ? some(i.finished, 'time') : 'Started') : 'No');
function rowOf(i) {
  const box = el('div', { class: 'lb-item' }), detail = el('div', { class: 'lb-det', hidden: '' });
  const btn = el('button', { class: 'lb-line', type: 'button', 'data-nav': '', 'aria-expanded': 'false', onclick: async () => {
    const open = detail.hidden; detail.hidden = !open; btn.setAttribute('aria-expanded', String(open));
    if (open && !detail.firstChild) { detail.append(el('p', { class: 'lb-wait' }, 'Loading…')); const d = await get('/api/library/title/' + encodeURIComponent(i.key)); detail.replaceChildren(...(d.error ? [oops(d.error)] : facts({ ...i, ...d, poster: i.poster }, !!i.doubles))); }
  } }, [
    art(i),
    el('span', { class: 't' }, [el('b', {}, i.title), el('small', {}, [i.year || '', i.section].filter(Boolean).join(', ')), el('small', { class: 'ph' }, `${size(i.size)}, ${i.res}${i.media === 'tv' ? `, ${watchedText(i)}` : ''}`), el('small', { class: 'ph' + (i.plays ? '' : ' hot') }, lastSeen(i)), faces(i, 'ph')]),
    el('span', { class: 'n' }, size(i.size)), el('span', {}, i.doubles && i.media === 'movie' ? [...new Set(i.doubles[0].copies.map((c) => c.res))].join(' and ') : i.res), el('span', {}, day(i.addedAt)), el('span', {}, [el('span', { class: 'w' }, watchedText(i)), faces(i)]),
    el('span', { class: i.plays ? '' : 'hot' }, !i.plays ? 'Never' : i.byMark ? 'Not known' : ago(i.last))
  ]);
  // In the list of duplicates every file is in sight without pressing anything.
  if (i.doubles) box.append(btn, copies(i.doubles, 3), detail); else box.append(btn, detail);
  return box;
}
// Each file of a duplicate: what it is and where it is.
function copies(list, first = 0) {
  const one = (d) => {
    const top = d.copies[0], twins = d.copies.every((c) => c.size === top.size);
    return el('div', { class: 'lb-dup' }, [
      d.episode != null ? el('h4', {}, `Season ${d.season}, episode ${d.episode}`) : null,
      el('ol', {}, d.copies.map((c) => el('li', {}, [
        el('div', { class: 'q' }, [el('b', {}, c.res), el('span', {}, [c.codec, size(c.size), c.bitrate ? `${(c.bitrate / 1000).toFixed(1)} Mbps` : ''].filter(Boolean).join(', ')),
          twins ? el('em', {}, 'Same size') : c === top ? el('em', {}, 'Largest') : null, c.managed ? el('em', { class: 'own' }, `Used by ${c.managed}`) : null]),
        ...c.paths.map((p) => { const at = p.search(/[^\\/]*$/); return el('p', { class: 'path' }, [p.slice(0, at), el('strong', {}, p.slice(at))]); })
      ])))
    ]);
  };
  const box = el('div', { class: 'lb-dups' }), few = first && list.length > first;
  box.append(...(few ? list.slice(0, first) : list).map(one));
  if (few) box.append(el('button', { class: 'lb-btn', type: 'button', 'data-nav': '', onclick: () => box.replaceChildren(...list.map(one)) }, `Show all ${list.length} episodes with duplicates`));
  return box;
}
function facts(d, shown = false) {
  const row = (k, v) => (v ? [el('dt', {}, k), el('dd', {}, v)] : []), gb = d.size / 1e9;
  return [
    el('div', { class: 'lb-acts' }, [d.id ? el('button', { class: 'lb-btn', type: 'button', 'data-nav': '', onclick: () => openTitle(d) }, 'Open its page') : null, el('button', { class: 'lb-btn', type: 'button', 'data-nav': '', onclick: () => files(d) }, 'Files and audio')]),
    el('dl', {}, [
      ...row('Added', day(d.addedAt)), ...(d.media === 'tv' && day(d.newest) !== day(d.addedAt) ? row('Newest episode', `added ${day(d.newest)}`) : []),
      ...row('First watched', day(d.first)), ...row('Last watched', d.plays ? (d.byMark ? `not known, marked as watched in Plex` : day(d.last)) : 'never, as far as Plex and Tautulli know'),
      ...row('Untouched for', d.idleSince ? ago(d.idleSince).replace(/ ago$/, '').replace(/^(today|yesterday)$/, 'less than two days') : ''),
      ...row('Plays', d.plays && !d.byMark ? `${n(d.plays)}, ${n(d.finished)} to the end` : ''),
      ...row('Time watched', d.seconds ? `${time(d.seconds)}${gb >= 1 ? `, ${time(d.seconds / gb * 100)} for each 100 GB` : ''}` : ''),
      ...row('Size', `${size(d.size)}${d.media === 'tv' ? `, about ${size(d.size / d.episodes)} an episode` : ''}`), ...row('Duplicates', d.versions > 1 ? `the smaller files take ${size(d.spare)}` : ''),
      ...row('Video', `${d.res} ${d.codec}${d.bitrate ? `, ${(d.bitrate / 1000).toFixed(1)} Mbps` : ''}`)
    ]),
    d.watchers?.length ? people(d) : null,
    d.doubles && !shown ? copies(d.doubles, 3) : null,
    d.seasons?.length ? el('div', { class: 'lb-seas' }, d.seasons.map((s) => el('div', {}, [el('span', {}, s.season ? `Season ${s.season}` : 'Specials'), el('span', { class: 't' }, [el('i', { style: `width:${s.watched / s.episodes * 100}%` })]), el('span', {}, `${s.watched} of ${s.episodes} watched`), el('span', {}, size(s.size))]))) : null
  ].filter(Boolean);
}

// ---- problems people reported ----
async function problems(body, my) {
  const d = await get('/api/library/problems', true);
  if (!alive(my)) return;
  if (d.error) return body.replaceChildren(oops(d.error, () => draw()));
  const open = d.problems.filter((p) => p.status === 'open'), done = d.problems.filter((p) => p.status !== 'open');
  const where = (p) => (p.season != null ? `Season ${p.season}${p.episode != null ? `, episode ${p.episode}` : ''}. ` : '');
  const one = (p) => {
    const reply = el('input', { type: 'text', maxlength: '300', placeholder: 'A few words back (not needed)', 'aria-label': 'Answer', 'data-nav': '' });
    const close = async (status, b) => { b.disabled = true; const r = await post('/api/library/problems/' + p.id, { status, reply: reply.value }); if (r.error) { b.disabled = false; return toast(r.error, 'bad'); } toast(r.already ? 'Someone already answered it' : p.by ? `${p.by} gets a message` : 'Saved', 'ok'); draw(); };
    return el('article', { class: 'lb-prob' }, [
      el('button', { class: 'p', type: 'button', 'data-nav': '', 'aria-label': `Open ${p.title}`, onclick: () => openTitle({ ...p, id: p.tmdbId }) }, [art(p)]),
      el('div', {}, [
        el('h3', {}, p.title), el('p', { class: 'w' }, where(p) + (d.kinds[p.kind] || '')), p.note ? el('p', {}, `“${p.note}”`) : null,
        el('small', {}, `${p.by ? `From ${p.by}` : 'No name'}, ${ago(p.at / 1000)}${p.status === 'open' ? '' : `. ${p.status === 'fixed' ? 'Fixed' : 'Not fixed'} ${ago(p.doneAt / 1000)}${p.reply ? `: “${p.reply}”` : ''}`}`),
        p.status === 'open' ? el('div', { class: 'lb-ans' }, [reply, el('button', { class: 'lb-btn go', type: 'button', 'data-nav': '', onclick: (e) => close('fixed', e.target) }, 'It is fixed'), el('button', { class: 'lb-btn', type: 'button', 'data-nav': '', onclick: (e) => close('wontfix', e.target) }, 'Cannot be fixed')]) : null
      ])
    ]);
  };
  body.replaceChildren(open.length ? el('div', { class: 'lb-probs' }, open.map(one)) : el('div', { class: 'lb-empty' }, [el('p', {}, 'No open problems. People report one from the page of a title.')]),
    ...(done.length ? [el('h2', { class: 'lb-h2' }, 'Answered'), el('div', { class: 'lb-probs old' }, done.slice(0, 50).map(one))] : []));
}

document.addEventListener('view:changed', (e) => {
  if (e.detail?.view !== 'library' || !active() || !authTokenOk()) return;
  // From a message about a report: straight to the reports.
  const q = new URLSearchParams(location.search);
  if (q.get('tab') === 'problems') { tab = 'problems'; q.delete('tab'); history.replaceState(null, '', location.pathname + (q.size ? '?' + q : '') + location.hash); }
  draw();
});
// Another person signed in on this device: nothing of the previous one stays.
let who = authToken();
function authTokenOk() { if (who !== authToken()) { who = authToken(); lastOverview = null; tab = 'overview'; f = { ...START }; } return true; }

// The Box Office tab: "This weekend" and "All time", both drawn the same way.
// The first three stand on a podium, the rest are cinema tickets.
// app.js draws the frame and hands over the helpers (`h`, blockHelpers).
import { el, api } from './util.js';

const line = (d) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const PLUS = line('<path d="M12 5v14M5 12h14"/>'), CHECK = line('<path d="m5 12.5 4.5 4.5L19 7.5"/>');
const TABS = [['weekend', 'This weekend'], ['alltime', 'All time']];
const COUNTRY = { GR: 'Greece', GB: 'United Kingdom', DE: 'Germany', FR: 'France', AU: 'Australia' };
const place = (code) => COUNTRY[code] || 'US and Canada';
const short = (n) => (n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : `$${(n / 1e6).toFixed(1)}M`);

let live = null;
document.addEventListener('ns:requested', () => live?.());

// "Up 6", "Down 5", "New": where a film stood last weekend.
function moved(c) {
  if (c.weeks === 1) return el('em', { class: 'bo-mv new' }, 'New');
  if (!c.lastRank || c.lastRank === c.rank) return null;
  const by = c.lastRank - c.rank;
  return el('em', { class: 'bo-mv ' + (by > 0 ? 'up' : 'down'), 'aria-label': `${by > 0 ? 'Up' : 'Down'} ${Math.abs(by)} from last weekend` }, `${by > 0 ? '▲' : '▼'} ${Math.abs(by)}`);
}
// A film that opens wide after a small start can jump by thousands of percent.
const change = (c) => (c.weeks === 1 ? 'First weekend' : c.change == null ? '' : c.change > 200 ? 'Now in many more cinemas' : `${c.change > 0 ? '+' : '−'}${Math.abs(Math.round(c.change))}% from last weekend`);

// Both lists as the same kind of film: money, one line for the podium, one for a ticket.
function weekend(data) {
  const real = data.source === 'box-office-mojo';
  const where = place(data.area), asked = data.asked && data.asked !== data.area;
  return {
    sub: real ? [where, data.days].filter(Boolean).join(' · ') : 'In cinemas now, by what they made worldwide',
    note: asked ? `There are not enough figures for ${place(data.asked)} yet, so this is the list for the ${where}.` : real ? '' : 'The weekend figures are not available right now.',
    source: real ? ['https://www.boxofficemojo.com/weekend/chart/', 'Box Office Mojo'] : null,
    films: data.items.map((c, i) => {
      const total = c.total ? `${c.total} ${c.totalKind === 'worldwide' ? 'worldwide' : 'in total'}` : '';
      return { ...c, media: 'movie', rank: c.rank || i + 1, money: c.weekend || c.total || '', line: real ? change(c) : '', more: real ? [c.weeks ? `Week ${c.weeks}` : '', total].filter(Boolean).join(' · ') : String(c.year || ''), move: real ? moved(c) : null };
    })
  };
}
function alltime(data) {
  const own = data.films.filter((f) => f.inLibrary).length;
  const when = data.updatedAt ? new Date(data.updatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }) : '';
  return {
    sub: `Worldwide · you have ${own === data.films.length ? `all ${own}` : `${own} of ${data.films.length}`}`, note: '',
    source: [data.url, `Box Office Mojo${when ? `, updated ${when}` : ''}`],
    films: data.films.map((f) => ({ ...f, media: 'movie', money: short(f.gross), line: String(f.year || ''), more: [f.year, f.domestic ? `${short(f.domestic)} in the US` : ''].filter(Boolean).join(' · ') }))
  };
}
const LISTS = {
  weekend: { path: '/api/discover/boxoffice', of: (d) => d.items, make: weekend },
  alltime: { path: '/api/discover/boxoffice/alltime', of: (d) => d.films, make: alltime }
};

// opts: tab to start on, `find` = id of the film to show, onTab = remember the choice.
export function boxOffice(h, { tab = 'weekend', find = null, force = false, onTab = () => {} } = {}) {
  const sub = el('p', { class: 'bo-sub' }), body = el('div', { class: 'bo-body' });
  const tabs = el('div', { class: 'seg hb-seg bo-tabs', role: 'group', 'aria-label': 'Box office list' });
  const node = el('section', { class: 'hb bo', 'aria-label': 'Box Office' }, [
    el('div', { class: 'bo-head' }, [el('div', {}, [el('h1', {}, 'Box Office'), sub]), tabs]), body
  ]);
  let turn = 0, states = [];
  live = () => states.forEach((paint) => paint());

  // Request, Requested or In library.
  function state(c) {
    const box = el('span', { class: 'hb-state' });
    if (!c.id) return box;
    const b = (label, icon, cls, onclick, say) => el('button', { class: 'hb-b ' + cls, type: 'button', 'data-nav': '', 'aria-label': `${say}: ${c.title}`, html: icon + `<span>${label}</span>`, onclick });
    const paint = () => {
      const s = c.inLibrary ? 'in_library' : h.status('movie', c.id)?.status || (c.isRequested ? 'requested' : '');
      box.replaceChildren(s === 'in_library' ? b('In library', CHECK, 'own', () => h.openDetail(c), 'In library') : s === 'requested' ? b('Requested', '', 'asked', () => h.openDetail(c), 'Requested') : b('Request', PLUS, 'go', () => h.request(c), 'Request'));
    };
    paint(); states.push(paint);
    return box;
  }
  function opener(c) {
    if (!c.id) return null;
    const b = el('button', { class: 'hb-hit', type: 'button', 'data-nav': '', 'aria-label': `Number ${c.rank}, ${[c.title, c.year].filter(Boolean).join(', ')}, ${c.money}` });
    h.activate(b, () => h.openDetail(c), () => h.prefetchDetail(c));
    return b;
  }
  const poster = (c, size) => (c.poster ? el('img', { class: 'bo-po', src: h.sized(c.poster, size), alt: '', decoding: 'async', loading: c.rank > 9 ? 'lazy' : null }) : el('span', { class: 'bo-po bo-none' }, c.title));

  const step = (c, i) => el('article', { class: `bo-step s${i + 1}`, 'data-id': String(c.id || '') }, [
    el('div', { class: 'bo-pic' }, [poster(c, i ? 'w500' : 'w780'), opener(c)]),
    el('div', { class: 'bo-text' }, [el('span', { class: 'bo-medal', 'aria-hidden': 'true' }, String(c.rank)), el('strong', { class: 'bo-money' }, c.money), el('b', {}, c.title), el('small', {}, c.line || '\u00a0'), state(c)])
  ]);
  const ticket = (c, cls) => el('article', { class: 'bo-ticket' + cls, 'data-id': String(c.id || '') }, [
    poster(c, 'w185'),
    el('div', { class: 'bo-mid' }, [el('div', { class: 'bo-rank' }, [el('span', {}, String(c.rank)), c.move]), el('b', {}, c.title), el('small', {}, c.more)]),
    opener(c),
    el('div', { class: 'bo-stub' }, [el('strong', { class: 'bo-money' }, c.money), state(c)])
  ]);

  async function show(key, again) {
    const me = ++turn, list = LISTS[key];
    [...tabs.children].forEach((b, i) => { const on = TABS[i][0] === key; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); });
    states = []; sub.textContent = '\u00a0';
    body.replaceChildren(el('div', { class: 'bo-podium bo-wait', 'aria-hidden': 'true' }, [1, 2, 3].map((n) => el('div', { class: `bo-step s${n}` }, [el('div', { class: 'bo-pic' }), el('div', { class: 'bo-text' })]))));
    const data = await api(list.path + (again ? '?refresh=1' : '')).catch((e) => ({ error: e.message }));
    if (me !== turn || !node.isConnected) return;
    const got = list.of(data || {}) || [];
    if (!got.length) {
      body.replaceChildren(el('div', { class: 'empty' }, [el('h3', {}, 'The list could not be loaded right now'), el('p', {}, data?.error || ''), el('button', { class: 'hb-b', type: 'button', 'data-nav': '', onclick: () => show(key, true) }, 'Try again')]));
      return;
    }
    const v = list.make(data), rest = v.films.slice(3), n = rest.length;
    // No ticket stands alone: rows of three, the last ones in rows of two.
    const wide = [0, 4, 2][n % 3];
    sub.textContent = v.sub;
    body.replaceChildren(...[
      v.note ? el('p', { class: 'bo-note' }, v.note) : null,
      el('div', { class: 'bo-podium' }, v.films.slice(0, 3).map(step)),
      n ? el('div', { class: 'bo-tickets' + (n % 2 ? ' odd' : '') }, rest.map((c, i) => ticket(c, i >= n - wide ? ' wide' : ''))) : null,
      v.source ? el('p', { class: 'bo-src' }, ['Figures from ', el('a', { href: v.source[0], target: '_blank', rel: 'noopener noreferrer', 'data-nav': '' }, v.source[1])]) : null
    ].filter(Boolean));
    h.loadStatuses(v.films.filter((c) => c.id)).then((ok) => { if (ok && me === turn) live?.(); });
    // Opened from a film's page: bring that film into view and mark it.
    const hit = find && body.querySelector(`[data-id="${Number(find)}"]`);
    find = null;
    if (hit) { hit.classList.add('here'); requestAnimationFrame(() => hit.scrollIntoView({ block: 'center' })); const b = hit.querySelector('.hb-hit'); setTimeout(() => b?.focus({ preventScroll: true }), 200); }
    return !!hit;
  }
  TABS.forEach(([key, name]) => tabs.append(el('button', { type: 'button', 'data-nav': '', onclick: () => { onTab(key); show(key); } }, name)));
  return { node, start: () => show(LISTS[tab] ? tab : 'weekend', force) };
}

// Home under the slideshow, as blocks that each have their own shape:
//   Trending Movies · Trending Series · Picked for you · Because you watched · Yes or no · Ready to watch
// app.js draws the page and hands over the helpers (`h`). The plain rows are still
// there: Settings › General › Home page, and always with the previous design.
// Everything except Trending belongs to one person.
import { el, api, toast, clearApiCache } from './util.js';
import { brandSvg } from './logos.js';

const line = (d, s = 18) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I = {
  play: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M7 4.5v15l12-7.5z" fill="currentColor"/></svg>',
  plus: line('<path d="M12 5v14M5 12h14"/>'), check: line('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
  seen: line('<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/>'),
  no: line('<path d="M7 13V4H4v9zm0 0 4 7c1.5 0 2.5-1 2.5-2.5V14H19a2 2 0 0 0 2-2.3l-1.1-6A2 2 0 0 0 18 4H7"/>'),
  again: line('<path d="M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6"/>'), back: line('<path d="M9 7 4 12l5 5M4 12h10a6 6 0 0 1 6 6"/>')
};
const keyOf = (c) => `${c.media === 'show' ? 'tv' : c.media || 'movie'}:${c.id}`;
const time = (m) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`);
const long = (c) => (c.media === 'tv' ? (c.seasons ? `${c.seasons} season${c.seasons === 1 ? '' : 's'}` : 'Series') : c.minutes ? time(c.minutes) : '');
const day = (s) => { const d = new Date(s * 1000); return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) }); };
// "New" or "Coming 14 March", for what came out lately or is not out yet.
const tagOf = (c) => {
  const at = Date.parse(c.date || '');
  if (!Number.isFinite(at)) return null;
  const coming = at > Date.now();
  return coming ? el('span', { class: 'hb-tag coming' }, `Coming ${new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}`) : Date.now() - at < 60 * 86400000 ? el('span', { class: 'hb-tag' }, 'New') : null;
};
const input = () => document.documentElement.dataset.input;
const PHONE = '(max-width: 600px)';
const isPhone = () => { try { return matchMedia(PHONE).matches; } catch { return false; } };

// One Home at a time: a mark or a request made in a title's window reaches the
// Home that is on the page now.
let live = null;
document.addEventListener('taste:changed', (e) => live?.changed(e.detail));
document.addEventListener('ns:requested', () => live?.restate());

const button = (label, icon, cls, onclick, attrs = {}) => el('button', { class: 'hb-b ' + cls, type: 'button', 'data-nav': '', ...attrs, html: icon + (label ? `<span>${label}</span>` : ''), onclick });
const score = (c) => (c.imdbRating ? el('span', { class: 'hb-star', html: `${brandSvg('imdb', 14)} ${Number(c.imdbRating).toFixed(1)}` }) : c.rating ? el('span', { class: 'hb-star' }, `★ ${Number(c.rating).toFixed(1)}`) : null);
const meta = (c, short) => el('div', { class: 'hb-meta' }, [...[c.year, long(c), short ? '' : (c.genre || '').replace(' & ', ' and ')].filter(Boolean).map((t) => el('span', {}, String(t))), score(c)]);
const section = (name, title, sub) => {
  const more = el('div', { class: 'hb-side' }), h2 = el('h2', {}, title);
  const node = el('section', { class: 'row hb hb-' + name, 'aria-label': title }, [el('div', { class: 'hb-head' }, [h2, sub ? el('small', {}, sub) : null, more])]);
  return { node, more, h2 };
};
// Two or more choices, one of them on.
const choice = (names, on, pick, label) => {
  const box = el('div', { class: 'seg hb-seg', role: 'group', 'aria-label': label });
  names.forEach((n, i) => box.append(el('button', { type: 'button', 'data-nav': '', class: i === on ? 'active' : '', 'aria-pressed': String(i === on), onclick: () => {
    [...box.children].forEach((b, k) => { b.classList.toggle('active', k === i); b.setAttribute('aria-pressed', String(k === i)); }); pick(i);
  } }, n)));
  return box;
};

export function homeBlocks(h) {
  const at = Object.fromEntries(['films', 'series', 'picked', 'because', 'deck', 'ready'].map((k) => [k, el('div', { class: 'hb-at' })]));
  const node = el('div', { id: 'homeBlocks' }, Object.values(at));
  const hidden = new Set(), draw = {}, states = new Set();
  const left = (list) => (list || []).filter((c) => !hidden.has(keyOf(c)));

  // ---- a title's own logo ----
  const art = new Map(); let wait = [], timer = null;
  function artOf(c) {
    const k = keyOf(c);
    if (!art.has(k)) art.set(k, new Promise((done) => { wait.push([k, done]); timer ||= setTimeout(ask, 30); }));
    return art.get(k);
  }
  function ask() {
    timer = null;
    while (wait.length) { const part = wait.splice(0, 24); api('/api/discover/hero-art?logos=1&ids=' + part.map((x) => x[0]).join(',')).then((d) => d?.art || {}).catch(() => ({})).then((a) => part.forEach(([k, done]) => done(a[k] || null))); }
  }
  // The name, replaced by the logo once that is here and can be read.
  function nameOf(c, w, hi) {
    const box = el('span', { class: 'hb-name' }, c.title);
    artOf(c).then((a) => {
      if (!a?.logo) return;
      const img = new Image(), wide = Math.round(Math.min(w, hi * a.ratio));
      img.crossOrigin = 'anonymous'; img.alt = c.title; img.width = wide; img.height = Math.round(wide / a.ratio);
      img.onload = () => { const tone = h.logoTone(img); if (!tone) return; if (tone === 'dark') img.classList.add('white'); box.classList.add('logo'); box.replaceChildren(img); };
      img.src = a.logo;
    });
    return box;
  }
  const picture = (url, size) => (url ? el('img', { class: 'hb-pic', src: h.sized(url, size), alt: '', loading: 'lazy', decoding: 'async', onerror: (e) => e.target.remove() }) : null);
  // A press on the whole tile; buttons on it lie above.
  const opener = (c, label) => { const b = el('button', { class: 'hb-hit', type: 'button', 'data-nav': '', 'aria-label': label || [c.title, c.year].filter(Boolean).join(', ') }); h.activate(b, () => h.openDetail(c), () => h.prefetchDetail(c)); return b; };

  // ---- buttons under or on a title ----
  function stateButton(c) {
    const box = el('span', { class: 'hb-state' });
    const paint = () => {
      const s = c.inLibrary ? 'in_library' : h.status(c.media, c.id)?.status;
      box.replaceChildren(s === 'in_library' ? button('In library', I.check, 'own', () => h.openDetail(c), { title: 'Open this title' })
        : s === 'requested' ? button('Requested', '', 'asked', () => h.openDetail(c), { title: 'Open this title' }) : button('Request', I.plus, 'go', () => h.request(c)));
    };
    paint(); states.add(paint); paint.box = box;
    h.loadStatuses([c]).then((got) => { if (got) paint(); });
    return box;
  }
  const restate = () => { for (const p of states) { if (p.box.isConnected) p(); else states.delete(p); } };
  const acts = (c, own, small) => el('div', { class: 'hb-acts' }, [
    stateButton(c), button('Trailer', I.play, 'light', () => h.openDetail({ ...c, play: true })),
    own ? button(small ? '' : 'Seen it', I.seen, small ? 'icon' : '', () => mark(c, 'seen'), { title: 'I watched it somewhere else', 'aria-label': `Seen it: ${c.title}` }) : null,
    own ? button(small ? '' : 'Not interested', I.no, 'no' + (small ? ' icon' : ''), () => mark(c, 'no'), { title: 'Never suggest this to me again', 'aria-label': `Not interested: ${c.title}` }) : null
  ]);
  async function mark(c, kind) {
    try { await h.mark(c, true, kind); undoBar(kind === 'seen' ? `${c.title} is marked as seen` : `${c.title} will not be suggested again`, () => h.mark(c, false, kind)); }
    catch { toast('Could not save it, try again', 'bad'); }
  }
  let bar = null;
  function undoBar(text, undo) {
    bar?.remove();
    const me = bar = el('div', { class: 'hb-undo', role: 'status' }, [el('span', {}, text), button('Undo', I.back, '', async () => { me.remove(); try { await undo(); } catch { toast('Could not undo it, try again', 'bad'); } })]);
    document.body.append(me);
    setTimeout(() => me.remove(), 8000);
  }

  // ---- a line of posters, one of them open ----
  function openLine(items, { own = false, ranked = false, start = 0 } = {}) {
    const scroll = el('div', { class: 'row-scroll hb-line' }), info = el('div', { class: 'hb-info' }), box = el('div', { class: 'hb-open' });
    let now = -1;
    const cards = items.map((c, i) => {
      const card = el('div', { class: 'hb-card', tabindex: '0', 'data-nav': '', role: 'button', 'aria-label': [ranked ? `Number ${i + 1}` : '', c.title, c.year, ranked ? '' : tagOf(c)?.textContent].filter(Boolean).join(', '), 'data-id': c.id, 'data-media': c.media }, [
        c.poster ? el('img', { class: 'hb-po', src: h.sized(c.poster, 'w342'), alt: '', loading: 'lazy', decoding: 'async' }) : el('span', { class: 'hb-plain' }, c.title),
        ranked ? el('span', { class: 'hb-nr' }, String(i + 1)) : tagOf(c)
      ]);
      let rest = null, sure = null;
      const calm = () => { clearTimeout(rest); clearTimeout(sure); rest = sure = null; };
      // Opens when the mouse comes to rest, not while it passes on its way to a button.
      card.addEventListener('pointermove', (e) => { if (e.pointerType !== 'mouse' || now === i) return; clearTimeout(rest); rest = setTimeout(() => open(i), 130); sure ||= setTimeout(() => open(i), 650); });
      card.addEventListener('pointerleave', calm);
      card.addEventListener('focus', () => { if (input() === 'keys') open(i); });
      h.activate(card, () => { calm(); if (now !== i && input() === 'touch') open(i, true); else h.openDetail(c); }, () => { if (now === i) h.prefetchDetail(c); });
      return card;
    });
    function open(i, show) {
      if (i === now || !cards[i]) return;
      const c = items[i], card = cards[i];
      cards[now]?.classList.remove('open');
      if (!card.querySelector('.hb-wide')) card.append(el('span', { class: 'hb-wide' }, [picture(c.backdrop, 'w780'), el('span', { class: 'hb-shade' }), nameOf(c, isPhone() ? 170 : 240, isPhone() ? 44 : 66)]));
      card.classList.add('open'); now = i;
      info.replaceChildren(el('div', { class: 'hb-text' }, [meta(c), el('p', {}, c.overview || '')]), acts(c, own, isPhone()));
      if (show) setTimeout(() => scroll.scrollTo({ left: Math.max(0, card.offsetLeft - 16), behavior: h.calm() ? 'auto' : 'smooth' }), 260);
    }
    scroll.append(...cards);
    box.append(h.rail(scroll), info);
    open(Math.min(start, items.length - 1));
    return { node: box, index: () => now };
  }

  // ---- Trending: the only block that is the same for everyone ----
  function trending(rows) {
    const again = rows.filter((r) => r.items.length).map(trend);
    me.redrawTrend = () => again.forEach((f) => f());
  }
  function trend(row) {
    const items = row.items, s = section('trend', row.title, 'the same for everyone'), body = el('div', {});
    const show = () => {
      if (!isPhone()) return body.replaceChildren(openLine(items, { ranked: true }).node);
      const [first, ...rest] = items, scroll = el('div', { class: 'row-scroll hb-line' });
      rest.forEach((c, i) => scroll.append(el('div', { class: 'hb-card' }, [el('img', { class: 'hb-po', src: h.sized(c.poster, 'w342'), alt: '', loading: 'lazy', decoding: 'async' }), el('span', { class: 'hb-nr' }, String(i + 2)), opener(c, `Number ${i + 2}, ${c.title}`)])));
      body.replaceChildren(el('div', { class: 'hb-tile hb-first' }, [el('div', { class: 'hb-frame' }, [picture(first.backdrop, 'w780'), el('span', { class: 'hb-shade' }), el('div', { class: 'hb-in' }, [nameOf(first, 210, 64), meta(first)]), el('span', { class: 'hb-nr' }, '1')]), opener(first, `Number 1, ${first.title}`)]), h.rail(scroll));
    };
    show(); s.node.append(body);
    (/series/i.test(row.title) ? at.series : at.films).replaceChildren(s.node);
    return show;
  }

  // ---- Picked for you: one big, four small ----
  function picked(row) {
    // The slideshow above already shows the first seven, so this starts after those.
    const all = row.items.length >= 12 ? [...row.items.slice(7), ...row.items.slice(0, 7)] : row.items;
    let from = 0;
    draw.picked = () => {
      const list = left(all);
      if (!list.length) return at.picked.replaceChildren();
      if (from >= list.length) from = 0;
      const five = [...list.slice(from), ...list.slice(0, from)].slice(0, 5);
      const s = section('picked', 'Picked for you', 'from what you have watched'), grid = el('div', { class: 'hb-grid' + (five.length < 5 ? ' few' : '') });
      five.forEach((c, i) => {
        const big = i === 0, ph = isPhone();
        grid.append(el('div', { class: 'hb-tile' + (big ? ' big' : '') }, [
          el('div', { class: 'hb-frame' }, [picture(c.backdrop, big ? 'w1280' : 'w780'), el('span', { class: 'hb-shade' }), tagOf(c)]), opener(c, [c.title, tagOf(c)?.textContent, c.why].filter(Boolean).join('. ')),
          el('div', { class: 'hb-in' }, [nameOf(c, big ? (ph ? 210 : 320) : ph ? 120 : 170, big ? (ph ? 56 : 80) : ph ? 34 : 46), c.why ? el('p', { class: 'hb-why' }, c.why) : null, big ? meta(c) : null, big ? acts(c, true, true) : null])
        ]));
      });
      const others = list.length > 5 ? button('Show others', I.again, 'hb-others', () => { from = (from + 5) % list.length; draw.picked(); at.picked.querySelector('.hb-others')?.focus({ preventScroll: true }); }) : null;
      if (others) s.more.append(others);
      s.node.append(grid); at.picked.replaceChildren(s.node);
    };
    draw.picked();
  }

  // ---- Because you watched: one title at a time ----
  const HEAD = { like: 'Because you like', request: 'Because you requested', watchlist: 'Because it is on your watchlist', want: 'Because you want to see', seen: 'Because you watched' };
  const aboutText = (a) => {
    if (a.via && a.via !== 'seen') return { like: 'You said you like it.', request: 'You asked for it.', watchlist: 'It is on your Plex watchlist.', want: 'You said yes to it.' }[a.via] || '';
    if (!a.last) return '';
    return a.media === 'tv' && a.plays > 1 ? `You watched ${a.plays} episodes, the last one on ${day(a.last)}.` : `You watched it on ${day(a.last)}.`;
  };
  function because(rows) {
    let on = rows[0]?.about ? keyOf(rows[0].about) : '', line = null;
    draw.because = (keep) => {
      const list = rows.map((r) => ({ ...r, items: left(r.items) })).filter((r) => r.items.length && r.about);
      if (!list.length) return at.because.replaceChildren();
      const n = Math.max(0, list.findIndex((r) => keyOf(r.about) === on)), r = list[n], a = r.about;
      on = keyOf(a);
      const title = HEAD[a.via] || 'Because you watched', s = section('because', title);
      if (list.length > 1) s.more.append(choice(list.map((x) => x.about.title), n, (i) => { on = keyOf(list[i].about); draw.because(); at.because.querySelectorAll('.hb-seg button')[i]?.focus({ preventScroll: true }); }, title));
      line = openLine(r.items, { own: true, start: keep && line ? line.index() : 0 });
      const text = aboutText(a);
      s.node.prepend(el('div', { class: 'hb-behind', 'aria-hidden': 'true' }, [picture(a.backdrop, 'w1280')]));
      s.node.append(el('div', { class: 'hb-two' }, [el('div', { class: 'hb-about' }, [nameOf(a, isPhone() ? 230 : 290, isPhone() ? 54 : 80), text ? el('p', {}, text) : null]), line.node]));
      const was = at.because.querySelector('.hb-seg')?.scrollLeft || 0;
      at.because.replaceChildren(s.node);
      const seg = s.node.querySelector('.hb-seg'); if (seg) seg.scrollLeft = was;
    };
    draw.because();
  }

  // ---- Yes or no: ten titles a day ----
  function deck(d) {
    const cards = d.items || [], said = { ...d.said }, order = Object.keys(said);
    let wants = d.wanted || [], finished = false, sending = Promise.resolve();
    const todo = () => cards.filter((c) => !said[keyOf(c)] && !hidden.has(keyOf(c)));
    async function answer(c, say) {
      const k = keyOf(c), before = said[k];
      if (say) { said[k] = say; order.push(k); } else { delete said[k]; order.splice(order.lastIndexOf(k), 1); }
      finished = !todo().length; draw.deck();
      // One after the other, so an undo never overtakes the answer it takes back.
      sending = sending.then(async () => {
        const r = await api('/api/discover/deck' + h.query, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ media: c.media, id: c.id, say }) }).catch(() => null);
        clearApiCache('/api/discover/deck'); h.forgetMarks();
        if (r?.ok) { if (say === 'seen' || (!say && before === 'seen')) h.traktSeen?.(c, say === 'seen'); wants = r.wanted || []; drawWants(); return; }
        if (before) said[k] = before; else delete said[k];
        draw.deck(); toast(r?.error || 'Could not save it, try again', 'bad');
      });
    }
    const wantBox = el('div', { class: 'hb-wants' });
    const drawWants = () => {
      const list = left(wants).filter((c) => h.status(c.media, c.id)?.status !== 'requested');
      wantBox.replaceChildren(...(list.length ? [el('span', { class: 'hb-wants-t' }, 'You said yes to'), el('div', { class: 'hb-wants-l' }, list.map((c) => { const b = opener({ ...c, from: 'mine' }); b.className = 'hb-want'; b.title = c.title; b.append(el('img', { src: h.sized(c.poster, 'w185'), alt: '', loading: 'lazy' })); return b; })), el('span', { class: 'hb-wants-n' }, 'Press one to see it or ask for it.')] : []));
      return list.length;
    };
    draw.deck = () => {
      const list = todo(), done = cards.length - list.length, some = drawWants();
      // Answered on an earlier visit: only what they said yes to is left.
      if (!list.length && !finished) {
        if (!some) return at.deck.replaceChildren();
        const s = section('deck', 'You want to see', 'your answers from Yes or no'); s.node.append(wantBox); return at.deck.replaceChildren(s.node);
      }
      const s = section('deck', 'Yes or no', 'ten a day, Home learns from your answers'), ph = isPhone();
      const lastKey = order[order.length - 1], last = cards.find((c) => keyOf(c) === lastKey);
      if (last) s.more.append(button('Undo', I.back, 'hb-undo-b', () => answer(last, ''), { 'aria-label': `Undo the answer for ${last.title}` }));
      s.more.append(el('span', { class: 'hb-count', role: 'status' }, `${Math.min(done + (list.length ? 1 : 0), cards.length)} of ${cards.length}`));
      if (!list.length) { s.node.append(el('p', { class: 'hb-done' }, 'That was all for today. Ten new ones tomorrow.'), wantBox); return at.deck.replaceChildren(s.node); }
      const c = list[0], say = (x) => () => answer(c, x);
      const b = [button(ph ? '' : 'Not interested', I.no, 'no', say('no'), { 'aria-label': `Not interested: ${c.title}` }), button(ph ? '' : 'Seen it', I.seen, '', say('seen'), { 'aria-label': `Seen it: ${c.title}` }), button(ph ? '' : 'I want this', I.plus, 'go', say('want'), { 'aria-label': `I want this: ${c.title}` })];
      if (ph) {
        const card = swipeCard(c, answer), under = list[1] ? el('div', { class: 'hb-swipe under', 'aria-hidden': 'true' }, [el('img', { src: h.sized(list[1].poster, 'w500'), alt: '' })]) : null;
        s.node.append(el('div', { class: 'hb-deck-ph' }, [under, card]), el('div', { class: 'hb-round' }, b));
      } else {
        s.node.append(el('div', { class: 'hb-board' }, [
          el('div', { class: 'hb-behind', 'aria-hidden': 'true' }, [picture(c.backdrop, 'w1280')]),
          el('div', { class: 'hb-stack', 'aria-hidden': 'true' }, list.slice(0, 3).reverse().map((x) => el('img', { src: h.sized(x.poster, 'w342'), alt: '' }))),
          el('div', { class: 'hb-side-text' }, [nameOf(c, 280, 96), meta(c), c.overview ? el('p', {}, c.overview) : null, el('div', { class: 'hb-acts' }, [b[2], b[1], b[0], button('Trailer', I.play, 'plain', () => h.openDetail({ ...c, from: 'mine', play: true }))])])
        ]));
      }
      s.node.append(wantBox);
      const had = at.deck.contains(document.activeElement) && document.activeElement.className;
      at.deck.replaceChildren(s.node);
      if (had) [...at.deck.querySelectorAll('button')].find((x) => x.className.split(' nav-focus')[0] === had.split(' nav-focus')[0])?.focus({ preventScroll: true });
    };
    draw.deck();
    h.loadStatuses(wants).then((got) => { if (got) drawWants(); });
  }
  function swipeCard(c, answer) {
    const yes = el('span', { class: 'hb-say yes' }, 'I want this'), no = el('span', { class: 'hb-say not' }, 'Not interested');
    const img = el('img', { src: h.sized(c.poster, 'w780'), alt: '', draggable: 'false' });
    const card = el('div', { class: 'hb-swipe', role: 'group', 'aria-label': c.title }, [img, el('span', { class: 'hb-shade' }), yes, no]);
    // A poster without writing gets the title's logo; the normal one has its own.
    artOf(c).then((a) => { if (a?.poster && a.logo) { img.src = h.sized(a.poster, 'w780'); card.append(el('div', { class: 'hb-in' }, [nameOf(c, 210, 64), meta(c, true)])); } else card.append(el('div', { class: 'hb-in' }, [meta(c, true)])); });
    let x0 = 0, y0 = 0, dx = 0, on = false, side = false;
    const put = (x, t = '') => { card.style.transition = t; card.style.transform = x ? `translateX(${x}px) rotate(${x / 22}deg)` : ''; yes.style.opacity = Math.max(0, Math.min(1, x / 80)); no.style.opacity = Math.max(0, Math.min(1, -x / 80)); };
    card.addEventListener('pointerdown', (e) => { if (e.button) return; on = true; side = false; dx = 0; x0 = e.clientX; y0 = e.clientY; h.prefetchDetail(c); });
    card.addEventListener('pointermove', (e) => {
      if (!on) return;
      dx = e.clientX - x0;
      if (!side) { if (Math.abs(dx) < 9) return; if (Math.abs(e.clientY - y0) > Math.abs(dx)) { on = false; dx = 0; return; } side = true; try { card.setPointerCapture(e.pointerId); } catch { /* gone */ } }
      put(dx);
    });
    const end = (e) => {
      if (!on) return;
      on = false;
      if (e.type === 'pointercancel') return put(0, 'transform .2s');
      if (side && Math.abs(dx) > 90) { put(Math.sign(dx) * 520, 'transform .22s ease-in'); setTimeout(() => answer(c, dx > 0 ? 'want' : 'no'), h.calm() ? 0 : 190); return; }
      put(0, 'transform .2s');
    };
    card.addEventListener('pointerup', end); card.addEventListener('pointercancel', end);
    // On click, not on lifting the finger: the click that follows would land in the window that just opened.
    card.addEventListener('click', () => { if (!side) h.openDetail({ ...c, from: 'mine' }); });
    return card;
  }

  // ---- Ready to watch: a list, by length ----
  const FITS = [['Any length', () => true], ['Under 2 hours', (c) => c.media === 'movie' && c.minutes > 0 && c.minutes <= 120], ['Short series', (c) => c.media === 'tv' && c.episodes > 0 && c.episodes <= 10]];
  function ready(row) {
    const all = [...row.items, ...(row.more || []).map((c) => ({ ...c, from: 'mine' }))].map((c) => ({ ...c, inLibrary: true }));
    let fit = 0, many = 1;
    draw.ready = () => {
      const list = left(all);
      if (!list.length) return at.ready.replaceChildren();
      const s = section('ready', 'Ready to watch', 'on your Plex, not seen yet'), fits = FITS.filter(([, f], i) => !i || list.some(f));
      if (fit >= fits.length) fit = 0;
      const body = el('div', { class: 'hb-list' }), foot = el('div', { class: 'hb-foot' });
      const fill = () => {
        const some = fit ? list.filter(fits[fit][1]) : list.slice(0, 20), step = isPhone() ? 4 : 6;
        body.replaceChildren(...some.slice(0, step * many).map((c) => el('div', { class: 'hb-item' }, [el('div', { class: 'hb-frame' }, [picture(c.backdrop, 'w300')]), el('div', {}, [el('b', {}, c.title), el('small', {}, [long(c), (c.genre || '').replace(' & ', ' and ')].filter(Boolean).join(' · ') || c.year), score(c)]), opener(c)])));
        foot.replaceChildren(...(some.length > step * many ? [button('Show more', '', '', () => { const had = body.children.length; many++; fill(); body.children[had]?.querySelector('button')?.focus({ preventScroll: true }); })] : []));
      };
      if (fits.length > 1) s.more.append(choice(fits.map((f) => f[0]), fit, (i) => { fit = i; many = 1; fill(); }, 'How long'));
      fill(); s.node.append(body, foot); at.ready.replaceChildren(s.node);
    };
    draw.ready();
  }

  const me = {
    node,
    // Today's cards; left out when they cannot be read.
    start(alive) { api('/api/discover/deck' + h.query).then((d) => { if (alive() && d && (d.items?.length || d.wanted?.length)) deck(d); }).catch(() => {}); },
    trending,
    personal(rows) {
      const one = (k) => rows.find((r) => r.kind === k), why = rows.filter((r) => r.kind === 'because');
      if (one('picked')) picked(one('picked'));
      if (why.length) because(why);
      if (one('ready')) ready(one('ready'));
    },
    changed({ media, id, hide }) { const k = `${media}:${id}`; if (hide === hidden.has(k)) return; hidden[hide ? 'add' : 'delete'](k); for (const f of Object.values(draw)) f(true); },
    restate() { restate(); draw.deck?.(); }
  };
  live = me;
  // Turned the tablet or changed the window past the phone width.
  try { matchMedia(PHONE).addEventListener('change', () => { if (live === me && node.isConnected) { me.redrawTrend?.(); for (const f of Object.values(draw)) f(true); } }); } catch { /* old browser */ }
  return me;
}

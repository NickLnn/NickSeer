// "What do you like?" on Home, for people who have not watched much yet: pick a
// few titles and the suggestions start from those. app.js draws it under the
// big pictures when the server asks for it (home.picks).
import { el, api, toast, clearApiCache } from './util.js';

const WANT = 5, MOST = 20;
const keyOf = (t) => `${t.media}:${t.id}`;

async function send(query, body) {
  const r = await api('/api/discover/likes' + query, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r?.ok) throw new Error(r?.error || 'not saved');
  // The browser's own copies are from before.
  clearApiCache('/api/discover/home'); clearApiCache('/api/discover/likes');
}

// The question itself. `h`: { query, done() } — done() redraws Home.
export function pickBanner(h) {
  const box = el('section', { class: 'tpk', 'aria-label': 'What do you like?' });
  const later = el('button', { class: 'tpk-b', type: 'button', 'data-nav': '', onclick: async () => {
    try { await send(h.query, { later: true }); box.remove(); } catch { toast('Could not save it, try again', 'bad'); }
  } }, 'Not now');
  box.append(el('div', { class: 'tpk-ask' }, [
    el('div', {}, [el('h2', {}, 'What do you like?'), el('p', {}, 'Pick a few movies or series you enjoyed, and this page starts with suggestions made for you.')]),
    el('div', { class: 'tpk-acts' }, [el('button', { class: 'tpk-b go', type: 'button', 'data-nav': '', onclick: () => openPicker(box, h) }, 'Choose titles'), later])
  ]));
  return box;
}

// For people who already answered: a quiet way back to it.
export function changePicks(h) {
  const box = el('section', { class: 'tpk quiet' });
  box.append(el('button', { class: 'tpk-b', type: 'button', 'data-nav': '', onclick: () => openPicker(box, h) }, 'Change the titles you like'));
  return box;
}

async function openPicker(box, h) {
  const before = [...box.childNodes];
  const close = () => { box.classList.remove('open'); box.replaceChildren(...before); };
  box.classList.add('open');
  box.replaceChildren(el('p', { class: 'tpk-note', role: 'status' }, 'Loading titles…'));
  const data = await api('/api/discover/likes' + h.query).catch(() => null);
  if (!data || data.error || !(data.titles || []).length) { close(); toast('Could not load the titles, try again', 'bad'); return; }

  const chosen = new Map((data.picked || []).map((t) => [keyOf(t), t]));
  const grid = el('div', { class: 'tpk-grid' });
  const count = el('span', { class: 'tpk-count', role: 'status' });
  const save = el('button', { class: 'tpk-b go', type: 'button', 'data-nav': '' }, 'Show my suggestions');
  const search = el('input', { class: 'tpk-find', type: 'search', placeholder: 'Search for any title', 'aria-label': 'Search for any title', autocomplete: 'off', enterkeyhint: 'search' });

  const say = () => {
    const n = chosen.size;
    count.textContent = n >= WANT ? `${n} chosen` : `${n} of ${WANT} chosen`;
    save.disabled = !n;
  };
  const tile = (t) => {
    const k = keyOf(t);
    const b = el('button', { class: 'tpk-t', type: 'button', 'data-nav': '', 'aria-pressed': String(chosen.has(k)), title: t.title }, [
      t.poster ? el('img', { src: t.poster.replace('/w500/', '/w342/'), alt: '', loading: 'lazy', decoding: 'async', onerror: (e) => e.target.remove() }) : null,
      el('span', { class: 'tpk-name' }, t.year ? `${t.title} (${t.year})` : t.title),
      el('span', { class: 'tpk-tick', 'aria-hidden': 'true', html: '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.2 8.4l3.1 3.1 6.5-7"/></svg>' })
    ]);
    b.addEventListener('click', () => {
      if (chosen.has(k)) chosen.delete(k);
      else if (chosen.size >= MOST) { toast(`${MOST} titles is the most`, 'bad'); return; }
      else chosen.set(k, { media: t.media, id: t.id, title: t.title });
      b.setAttribute('aria-pressed', String(chosen.has(k)));
      say();
    });
    return b;
  };
  const suggested = data.titles;
  const draw = (list, empty) => grid.replaceChildren(...(list.length ? list.map(tile) : [el('p', { class: 'tpk-note' }, empty)]));
  draw(suggested);

  let timer = null, asked = 0;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    const q = search.value.trim(), mine = ++asked;
    if (q.length < 2) { draw(suggested); return; }
    timer = setTimeout(async () => {
      const r = await api('/api/discover/search?q=' + encodeURIComponent(q)).catch(() => null);
      if (mine !== asked) return; // typed on meanwhile
      const list = (Array.isArray(r) ? r : []).filter((t) => t.id && t.title && ['movie', 'tv'].includes(t.media)).slice(0, 24);
      draw(list, Array.isArray(r) ? `Nothing found for "${q}".` : 'Search did not answer, try again.');
    }, 350);
  });
  // Enter searches; it must not jump anywhere.
  search.addEventListener('keydown', (e) => e.stopPropagation());

  save.addEventListener('click', async () => {
    save.disabled = true; save.textContent = 'Saving…';
    try { await send(h.query, { titles: [...chosen.values()] }); toast('Your page is ready', 'ok'); h.done(); }
    catch { save.disabled = false; save.textContent = 'Show my suggestions'; toast('Could not save it, try again', 'bad'); }
  });
  say();
  box.replaceChildren(
    el('div', { class: 'tpk-head' }, [el('h2', {}, `Pick ${WANT} titles you like`), search]),
    grid,
    el('div', { class: 'tpk-bar' }, [count, el('button', { class: 'tpk-b', type: 'button', 'data-nav': '', onclick: close }, 'Cancel'), save])
  );
  box.scrollIntoView({ block: 'nearest' });
}

// year.js: "Your year", from the profile menu. One person's own plays; the server
// decides whose, this page never sends a name.
import { el, api } from './util.js';

// Watched time in days of 24 hours; less than a day stays in hours.
const time = (s) => { const d = (s || 0) / 86400, h = (s || 0) / 3600, r = (v) => (v < 9.95 ? Math.round(v * 10) / 10 : Math.round(v)); if (r(d) >= 1) return `${r(d).toLocaleString('en-US')} ${r(d) === 1 ? 'day' : 'days'}`; return h >= 0.95 ? `${r(h)} ${r(h) === 1 ? 'hour' : 'hours'}` : `${Math.round((s || 0) / 60)} min`; };
const inDays = (s) => { const d = s / 86400; return d < 0.05 ? '' : String(d < 9.95 ? Math.round(d * 10) / 10 : Math.round(d)); };
const some = (v, one, many = one + 's') => `${Number(v).toLocaleString('en-US')} ${v === 1 ? one : many}`;
const MONTHS = Array.from({ length: 12 }, (_, i) => new Date(2024, i, 15).toLocaleDateString(undefined, { month: 'short' }));
let seq = 0;

async function draw(year = '') {
  const root = document.getElementById('app'), my = ++seq; if (!root) return;
  if (!document.getElementById('yearView')) root.replaceChildren(el('div', { id: 'yearView', class: 'yr' }, [el('p', { class: 'lb-wait', role: 'status' }, 'Adding up what you watched…')]));
  const v = document.getElementById('yearView'); v.classList.add('dim');
  let d = await api('/api/mine/year?year=' + year).catch(() => ({ error: 'NickSeer is not reachable right now.' }));
  if (my !== seq || !v.isConnected) return;
  v.classList.remove('dim');
  if (!d || typeof d !== 'object') d = { error: 'NickSeer was just updated. Restart it to use this page.' };
  if (d.error) return v.replaceChildren(el('div', { class: 'lb-empty' }, [el('p', {}, d.error)]));
  if (d.empty || !d.seconds) return v.replaceChildren(el('div', { class: 'lb-empty' }, [el('h1', {}, 'Your year'), el('p', {}, 'Nothing here yet. Watch something in Plex and come back.')]));
  const top = Math.max(...d.months), poster = (t, sub) => el('button', { class: 'lb-post', type: 'button', 'data-nav': '', ...(t.id ? { onclick: () => window.openDetail?.({ id: t.id, media: t.media, title: t.title }) } : {}) }, [t.poster ? el('img', { src: t.poster, alt: '', loading: 'lazy' }) : el('span', { class: 'lb-noart' }, t.title[0]), el('b', {}, t.title), el('span', {}, sub)]);
  const part = (title, node) => (node ? el('section', {}, [el('h2', {}, title), node]) : null);
  const pick = d.years.length > 1 ? el('select', { 'aria-label': 'Year', 'data-nav': '', onchange: (e) => draw(e.target.value) }, d.years.map((y) => el('option', { value: String(y) }, String(y)))) : null;
  if (pick) pick.value = String(d.year);
  v.replaceChildren(
    el('div', { class: 'yr-top' }, [
      el('div', {}, [el('h1', {}, `Your ${d.year}`), el('p', { class: 'yr-big' }, [el('strong', {}, `${d.about ? 'About ' : ''}${time(d.seconds)}`), ' of watching']),
        el('p', { class: 'yr-sum' }, [some(d.films, 'film'), some(d.episodes, 'episode'), `${some(d.series, 'series', 'series')}`].join(', ') + (d.busiest ? `. Your longest day was ${new Date(d.busiest.day + 'T12:00').toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}, ${time(d.busiest.seconds)}.` : '.') + ` You watched something on ${d.days === 1 ? 'one day' : `${d.days} different days`}.`)]), pick]),
    ...[
      part('Days of watching, month by month', el('div', { class: 'yr-months' }, d.months.map((s, i) => el('div', {}, [el('small', {}, inDays(s)), el('i', { style: `height:${top ? s / top * 110 : 0}px` }), el('span', {}, MONTHS[i])])))),
      d.topSeries.length ? part('Series you gave the most time', el('div', { class: 'lb-row' }, d.topSeries.map((t) => poster(t, `${time(t.seconds)}, ${some(t.episodes || 0, 'episode')}`)))) : null,
      d.topFilms.length ? part('Films', el('div', { class: 'lb-row' }, d.topFilms.map((t) => poster(t, time(t.seconds))))) : null,
      d.genres.length ? part('Your genres', el('div', { class: 'lb-bars' }, d.genres.map((g) => el('div', { class: 'lb-bar' }, [el('span', { class: 'k' }, g.name), el('span', { class: 't' }, [el('i', { style: `width:${g.share / d.genres[0].share * 100}%` })]), el('span', { class: 'v' }, `${Math.round(g.share * 100)}% of your time`)])))) : null,
      d.people.length ? part('Faces you saw the most', el('div', { class: 'lb-row' }, d.people.map((p) => el('button', { class: 'lb-post face', type: 'button', 'data-nav': '', onclick: () => window.openPerson?.({ id: p.id, name: p.name }) }, [p.photo ? el('img', { src: p.photo, alt: '', loading: 'lazy' }) : el('span', { class: 'lb-noart' }, p.name[0]), el('b', {}, p.name), el('span', {}, p.titles > 1 ? `in ${p.titles} titles` : p.hint)])))) : null
    ].filter(Boolean),
    el('p', { class: 'lb-foot' }, `Only you can open this page.${d.about ? ' Some older plays have no exact time, so the length of the title was used.' : ''}`)
  );
}
document.addEventListener('view:changed', (e) => { if (e.detail?.view === 'year') draw(); });

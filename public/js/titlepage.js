// titlepage.js — the movie and series page (2026-12-26 design).
//
// app.js openDetail() draws either this page or the previous one, depending on
// Settings › General › "Design" (config app.titlePage). The
// previous page is still complete in app.js, so switching back needs no code.
//
// Everything that belongs to app.js (cards, request window, sheet history) is
// handed in as `h`, so this file never imports app.js: index.html loads that
// one without a version stamp and a second copy would run the whole app twice.
import { el, api, toast } from './util.js';

const TMDB = 'https://image.tmdb.org/t/p/';
const icon = (d) => `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I_FILES = icon('<path d="M2.5 4h11M2.5 8h11M2.5 12h7"/>');
const pic = (d) => `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I_NO = pic('<path class="fill" d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z"/><path d="M17 14V2"/>');
const I_SEEN = pic('<path d="M2.2 12.3a1 1 0 0 1 0-.7 10.7 10.7 0 0 1 19.6 0 1 1 0 0 1 0 .7 10.7 10.7 0 0 1-19.6 0"/><circle cx="12" cy="12" r="3"/>');
const I_SHARE = icon('<path d="M8 10V2M5 4.6 8 1.8l3 2.8M3 8.5V14h10V8.5"/>');
const I_FLAG = icon('<path d="M3.5 14.5v-12M3.5 3h8.5l-2 3 2 3H3.5"/>');
const I_CHECK = icon('<path d="M3 8.5 6.5 12 13 4.5"/>');

// The brands' own artwork (vector, so sharp at any size), not letters set in a
// similar font. Studio, network and streaming logos come from TMDB.
import { LOGO } from './logos.js';

// Requests made in this visit. The title data is cached for five minutes, so
// reopening a title you just requested would otherwise offer it again.
const asked = new Set();
const keyOf = (d) => `${d.media === 'tv' ? 'tv' : 'movie'}:${d.id}`;

const day = (iso) => {
  if (!iso) return '';
  try { return new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }); } catch { return iso; }
};
const money = (n) => (n > 0 ? '$' + Math.round(n).toLocaleString('en-US') : '');
// "#3 all time" beside the revenue of a film in the worldwide top 20.
const I_CUP = '<svg viewBox="0 0 24 24" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4h10v5a5 5 0 0 1-10 0zM7 5H4v1a4 4 0 0 0 3.5 4M17 5h3v1a4 4 0 0 1-3.5 4M12 14v4M8 20h8M10 18h4"/></svg>';
const revenue = (d, open) => {
  const n = Number(d.revenueRank), text = money(d.revenue);
  if (!text || !(n >= 1 && n <= 20)) return text;
  const label = `Number ${n} highest-grossing movie of all time worldwide. Show the top 20`;
  return el('span', { class: 'tp-rev' }, [el('span', {}, text), el('button', { class: 'tp-rank', type: 'button', 'data-nav': '', onclick: open, title: label, 'aria-label': label, html: `${I_CUP}<b>#${n}</b><i>all time</i>` })]);
};
// "#3 this weekend": its place in the weekend box office. Opens that list.
const I_TICKET = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V6h16v3a3 3 0 0 0 0 6v3H4v-3a3 3 0 0 0 0-6Z"/><path d="M14 6v12" stroke-dasharray="2 2.6"/></svg>';
const weekendPlace = (d, open) => {
  const n = Number(d.weekendRank?.rank);
  if (!(n >= 1 && n <= 10)) return null;
  const label = `Number ${n} at the box office this weekend. Show the list`;
  return el('button', { class: 'tp-top tp-week', type: 'button', 'data-nav': '', title: label, 'aria-label': label, onclick: open, html: `${I_TICKET}<b>#${n}</b><i>this weekend</i>` });
};
const runtime = (m) => (!m ? '' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`);
const path = (url) => (String(url || '').match(/image\.tmdb\.org\/t\/p\/[^/]+(\/[^/?]+)$/) || [])[1] || '';
const webUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : null);

// Artwork at the size the screen can show: phones get a phone-sized file, large
// and high-density screens the original (up to 4K).
function art(url, widths, sizes, attrs = {}) {
  const p = path(url);
  const set = p ? widths.map(([w, px]) => `${TMDB}${w}${p} ${px}w`).join(', ') : null;
  return el('img', { src: p ? `${TMDB}${widths[0][0]}${p}` : url, srcset: set, sizes: set ? sizes : null, alt: '', decoding: 'async', ...attrs });
}

// Its place in the services' lists. "Top 10" is a service's own chart (Netflix
// publishes one); "Popular" is TMDB's order for the others. Opens that list.
const ranks = (d, source, h) => {
  const list = (d.streamRanks || []).filter((r) => r.source === source && r.rank >= 1 && r.rank <= 10);
  return list.length ? el('span', { class: 'tp-tops' }, list.map((r) => {
    const label = `Number ${r.rank} ${source === 'netflix' ? `in the ${r.name} Top 10 for ${r.country}` : `by popularity on ${r.name}`}. Show the list`;
    return el('button', { class: 'tp-top', type: 'button', 'data-nav': '', title: label, 'aria-label': label, onclick: () => h.openStreaming(d.media, r.key) }, [
      r.logo ? el('img', { src: r.logo.replace('/original/', '/w92/'), alt: '', width: '22', height: '22', decoding: 'async', onerror: (e) => e.target.replaceWith(el('span', {}, r.name)) }) : el('span', {}, r.name),
      el('b', {}, '#' + r.rank)
    ]);
  })) : null;
};

// A studio, network or streaming logo. Most are dark artwork made for white
// paper; TMDB can return them in white, which is what this page needs. App
// icons (square JPEGs) and brands whose own colour reads well stay as they are.
const OWN_COLOUR = new Set(['netflix', 'hulu', 'crunchyroll', 'amazon']);
function brandLogo({ name, logo, key }, cls = '', icons = false) {
  const p = path(logo);
  if (!p) return name ? el('span', { class: 'tp-brand-text ' + cls }, name) : null;
  let app = /\.jpe?g$/i.test(p);
  const src = app || OWN_COLOUR.has(key) ? `${TMDB}w300${p}` : `${TMDB}w300_filter(duotone,ffffff,6a6f78)${p}`;
  const img = el('img', { class: `tp-brand ${app ? 'tp-icon ' : ''}${cls}`, src, alt: name || '', title: name || '', decoding: 'async' });
  img.addEventListener('error', () => img.replaceWith(el('span', { class: 'tp-brand-text ' + cls }, name || '')), { once: true });
  // A film's streaming service comes as a square app icon, sometimes a PNG:
  // turned white that is just a white square, so show it as the icon it is.
  if (icons && !app) img.addEventListener('load', () => {
    if (app || Math.abs(img.naturalWidth - img.naturalHeight) > 4) return;
    app = true; img.classList.add('tp-icon'); img.src = `${TMDB}w300${p}`;
  });
  return img;
}

const ownTag = (text = 'In library') => el('span', { class: 'tp-own', html: I_CHECK + text });
const ask = (label, onclick, aria) => el('button', { class: 'pl-req', type: 'button', 'data-nav': '', 'aria-label': aria || null, onclick }, label);

// `loading` draws the same page from what the poster card already knows, with
// grey bars where the rest will appear, so nothing moves when it arrives.
export function renderTitlePage(cardEl, d, item, h, { loading = false } = {}) {
  const tv = d.media === 'tv';
  const req = { ...item, id: d.id, media: d.media, title: d.title, poster: d.poster || item.poster, backdrop: d.backdrop || item.backdrop };
  const isAsked = () => !d.inLibrary && (d.isRequested || asked.has(keyOf(d)));
  const ghost = (style) => el('span', { class: 'shell-bar', style });

  // ---- picture and trailer
  const hero = el('div', { class: 'tp-hero' });
  const low = h.sheetArt(item.backdrop ? item : d);
  if (low) hero.style.backgroundImage = `url("${low}")`;
  if (d.backdrop && !loading) {
    const img = art(d.backdrop, [['w1280', 1280], ['original', 3840]], '(max-width: 860px) 100vw, (max-width: 1499px) 912px, min(calc(82vw - 320px), 1360px)', { class: 'tp-back' });
    const show = () => img.classList.add('on');
    img.addEventListener('load', show, { once: true });
    if (img.complete && img.naturalWidth) show();
    hero.appendChild(img);
  }
  // On the picture on wide screens; beside the studio logo on a phone, so the
  // picture stays clear. CSS shows one of the two.
  let trailerBtn = null;
  if (d.trailerKey) {
    const play = () => {
      hero.classList.add('playing');
      hero.replaceChildren(el('iframe', { src: `https://www.youtube.com/embed/${encodeURIComponent(d.trailerKey)}?autoplay=1&rel=0&playsinline=1`, title: `${d.title} trailer`, allow: 'accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; fullscreen', allowfullscreen: '' }));
      hero.scrollIntoView({ block: 'nearest' });
    };
    // "Trailer" on Home: opened to watch it, once.
    if (item.play && !loading) { item.play = false; queueMicrotask(play); }
    hero.appendChild(el('button', { class: 'tp-play', type: 'button', 'data-nav': '', html: LOGO.youtube + '<span>Play trailer</span>', onclick: play }));
    trailerBtn = el('button', { class: 'tp-trailer', type: 'button', 'data-nav': '', 'aria-label': 'Play trailer', html: LOGO.youtube + '<span>Trailer</span>', onclick: play });
  }

  if (item.play && !loading && !d.trailerKey) { item.play = false; toast('There is no trailer for this title', 'bad'); }

  // ---- title, facts line, scores
  const imdb = el('a', { class: 'tp-score', target: '_blank', rel: 'noopener noreferrer', 'data-nav': '', href: d.imdbUrl || null, html: LOGO.imdb }, []);
  const imdbN = el('b', {}, '');
  imdb.appendChild(imdbN);
  imdb.hidden = true;
  const tmdbUrl = `https://www.themoviedb.org/${tv ? 'tv' : 'movie'}/${d.id}`;
  const tmdb = Number(d.rating) > 0 ? el('a', { class: 'tp-score', target: '_blank', rel: 'noopener noreferrer', 'data-nav': '', href: tmdbUrl, html: `${LOGO.tmdb}<b>${Number(d.rating).toFixed(1)}</b>` }) : null;
  const seasons = (d.seasons || []).filter((s) => s.season_number > 0);
  const aired = seasons.filter((s) => s.episode_count > 0).length;
  const service = d.streamingService ? brandLogo(d.streamingService, 'svc', !tv) : null;
  // On a phone the poster sits here, over the edge of the picture; the side
  // column has its own for wide screens. Whichever is hidden never downloads.
  const mini = d.poster ? art(d.poster, [['w185', 185], ['w342', 342], ['w500', 500], ['w780', 780]], '(min-width: 600px) 160px, 116px', { class: 'tp-mini', alt: `${d.title} poster`, loading: 'lazy' }) : null;
  const head = el('div', { class: 'tp-head' + (mini ? ' with-poster' : '') + ((d.title || '').length > 26 ? ' long' : '') }, [
    mini,
    el('div', { class: 'tp-title' }, [el('h2', {}, d.title || ''), service, trailerBtn]),
    el('div', { class: 'tp-meta' }, [
      ...[d.year, tv ? (aired ? `${aired} season${aired === 1 ? '' : 's'}` : 'Series') : (runtime(d.runtime) || 'Movie'), (d.genres || []).slice(0, 3).join(', ')].filter(Boolean).map((t) => el('span', {}, String(t))),
      loading ? ghost('width:120px') : null,
      el('span', { class: 'tp-scores' }, [imdb, tmdb])
    ]),
    item.why ? el('p', { class: 'tp-why' }, item.why) : null,
    d.overview ? el('p', { class: 'tp-over' }, d.overview)
      : loading ? el('div', { class: 'tp-over' }, [ghost('display:block;width:100%'), ghost('display:block;width:96%;margin-top:10px'), ghost('display:block;width:60%;margin-top:10px')])
        : el('p', { class: 'tp-over' }, 'No description yet.')
  ]);

  // ---- actions
  const actions = el('div', { class: 'tp-acts' });
  let marks = null; // { no, seen }: null = not known yet, no buttons
  // Which of the two buttons belong here. They answer a suggestion, so only on
  // titles opened from the person's own rows (from: 'mine'); "Seen it" also from
  // the IMDb top lists (from: 'imdb'). A title already marked always has its
  // button, or a mistake could not be undone.
  let can = {};
  async function flip(kind) {
    const on = !marks[kind];
    marks[kind] = on; drawActions();
    actions.querySelector('.tp-' + kind)?.focus({ preventScroll: true });
    try { await h.notInterested.set(d.media, d.id, on, kind, d.title); toast(!on ? 'It can be suggested again' : kind === 'seen' ? 'Marked as seen' : 'We won\'t suggest it again', 'ok'); }
    catch { marks[kind] = !on; drawActions(); toast('Could not save it, try again', 'bad'); }
  }
  function drawActions() {
    const out = [];
    const files = d.libraryKey && window.openLibraryInfo ? () => window.openLibraryInfo({ key: d.libraryKey, media: d.media, title: d.title, year: d.year, poster: d.poster, backdrop: d.backdrop }) : null;
    if (loading) out.push(el('span', { class: 'shell-bar tp-btn wide' }), el('span', { class: 'shell-bar tp-btn' }), el('span', { class: 'shell-bar tp-btn' }));
    else {
      if (d.inLibrary) {
        out.push(webUrl(d.plexUrl)
          ? el('a', { class: 'tp-btn plex wide', 'data-nav': '', href: d.plexUrl, target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'Open in Plex', html: '<span>Open in</span>' + LOGO.plex })
          : el('div', { class: 'tp-btn state own wide', html: I_CHECK + 'In library' }));
        if (files) out.push(el('button', { class: 'tp-btn', type: 'button', 'data-nav': '', title: 'Files, audio tracks and subtitles', onclick: files, html: I_FILES + 'Files &amp; audio' }));
      } else if (isAsked()) out.push(el('div', { class: 'tp-btn state asked wide', role: 'status' }, 'Requested'));
      else out.push(el('button', { class: 'tp-btn go wide', type: 'button', 'data-nav': '', onclick: () => h.openRequestModal(req) }, tv ? 'Request this series' : 'Request this movie'));
      const url = d.imdbUrl || tmdbUrl;
      const canShare = typeof navigator.share === 'function';
      if (canShare || navigator.clipboard) out.push(el('button', { class: 'tp-btn', type: 'button', 'data-nav': '', html: I_SHARE + (canShare ? 'Share' : 'Copy link'), onclick: async () => {
        const text = d.year ? `${d.title} (${d.year})` : d.title;
        try { if (canShare) await navigator.share({ title: text, text, url }); else { await navigator.clipboard.writeText(url); toast('Link copied', 'ok'); } }
        catch (e) { if (e && e.name !== 'AbortError') toast('Could not share', 'bad'); }
      } }));
    }
    if (!loading && d.inLibrary && window.openReport) out.push(el('button', { class: 'tp-btn', type: 'button', 'data-nav': '', title: 'Wrong subtitles, no sound, bad picture', onclick: () => window.openReport({ id: d.id, media: d.media, title: d.title, seasons: d.seasons || [] }), html: I_FLAG + 'Report a problem' }));
    if (!loading && marks) {
      if (can.seen) out.push(el('button', { class: 'tp-btn tp-seen', type: 'button', 'data-nav': '', 'aria-pressed': String(marks.seen), title: marks.seen ? 'Press to undo' : 'I watched it somewhere else', html: I_SEEN + 'Seen it', onclick: () => flip('seen') }));
      if (can.no) out.push(el('button', { class: 'tp-btn tp-no', type: 'button', 'data-nav': '', 'aria-pressed': String(marks.no), title: marks.no ? 'Press to allow it again' : 'Never suggest this to me again', html: I_NO + 'Not interested', onclick: () => flip('no') }));
    }
    // One button left over in the two-column row: let it have the whole row.
    if (out.length % 2 === 0) out[out.length - 1].classList.add('wide');
    actions.replaceChildren(...out);
  }
  drawActions();
  if (!loading) h.notInterested.load().then((m) => { const k = `${d.media}:${d.id}`; marks = { no: m.no.has(k), seen: m.seen.has(k) }; can = { no: item.from === 'mine' || marks.no, seen: ['mine', 'imdb'].includes(item.from) || marks.seen }; drawActions(); }).catch(() => { /* no buttons then */ });

  // ---- facts
  const link = (href, logo, label) => (webUrl(href) ? el('a', { class: 'tp-link', href, target: '_blank', rel: 'noopener noreferrer', 'data-nav': '', title: label, 'aria-label': label, html: logo }) : null);
  const country = (d.productionCountries || []).length ? h.resolveCountries(d.productionCountries) : [];
  const companies = d.productionCompanies || [];
  const studios = companies.some((c) => c.logo) ? companies.filter((c) => c.logo).slice(0, 2) : companies.slice(0, 1);
  const eps = d.episodesTotal ? (d.episodePercent >= 100 ? `All ${d.episodesTotal} episodes` : `${d.episodesOwned || 0} of ${d.episodesTotal} episodes`) : 'In library';
  const rows = loading ? [] : [
    ['Top 10', ranks(d, 'netflix', h)],
    ['Popular', ranks(d, 'tmdb', h)],
    ['Box office', weekendPlace(d, () => h.openBoxOffice('weekend', d.id))],
    ['Library', d.inLibrary ? ownTag(tv ? eps : 'In library') : null],
    ['Status', tv ? (d.seriesStatus === 'ended' ? 'Ended' : d.seriesStatus === 'continuing' ? 'Continuing' : d.status) : d.status],
    [tv ? 'First aired' : 'Release', day(d.releaseDate)],
    ['Revenue', revenue(d, () => h.openBoxOffice('alltime', d.id))],
    ['Budget', money(d.budget)],
    ['Language', d.originalLanguage ? h.resolveLanguage(d.originalLanguage, d.spokenLanguages) : ''],
    ['Country', country.length ? el('span', { class: 'tp-flags' }, country.map((c) => el('span', {}, [el('img', { src: c.flagUrl, srcset: c.flagSrcset, alt: '', width: '20', height: '14', onerror: (e) => e.target.remove() }), c.name]))) : null],
    ['Studio', studios.length ? el('span', { class: 'tp-studios' }, studios.map((c) => brandLogo(c))) : null],
    ['Links', el('span', { class: 'tp-links' }, [
      link(d.imdbUrl, LOGO.imdb, 'Open on IMDb'),
      link(tmdbUrl, LOGO.tmdb, 'Open on TMDB'),
      d.trailerKey ? link(`https://www.youtube.com/watch?v=${encodeURIComponent(d.trailerKey)}`, LOGO.youtube, 'Trailer on YouTube') : null,
      h.isAdmin() ? link(d.arrUrl, d.arrKind === 'sonarr' ? h.SONARR_LOGO : LOGO.radarr, d.arrKind === 'sonarr' ? 'Open in Sonarr' : 'Open in Radarr') : null
    ])]
  ].filter(([, v]) => v);
  const facts = el('dl', { class: 'pl-facts tp-facts' }, rows.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, [v])]));

  // ---- rails
  const rail = (cls, nodes) => h.railWithArrows(el('div', { class: `cast-row tp-rail ${cls}` }, nodes));
  const section = (title, node, cls = '') => el('section', { class: 'tp-sec ' + cls }, [el('h3', {}, title), node]);
  const live = () => cardEl.contains(page);
  // Scores under a row of posters: IMDb's, or TMDB's where IMDb has none.
  function rate(list, root) {
    if (!window.imdbPrefetch) return;
    const paint = () => list.forEach((m) => {
      const out = root.querySelector(`.pl-it[data-rid="${m.id}"] .pl-r`);
      const n = window.imdbRatingFor(m.id, m.media);
      if (!out || n === undefined) return;
      const v = n != null ? n : m.rating;
      out.textContent = v ? Number(v).toFixed(1) : '';
      out.title = n != null ? 'IMDb rating' : 'TMDB rating';
      out.classList.toggle('tmdb', n == null);
    });
    paint();
    window.imdbPrefetch(list).then(() => { if (live()) paint(); });
  }

  const inner = el('div', { class: 'tp-in' }, [head]);
  const seasonBox = tv && seasons.length ? el('div', { class: 'tp-seasons' }) : null;
  if (seasonBox) inner.appendChild(section('Seasons', seasonBox));
  const colBox = d.collection ? el('section', { class: 'tp-sec tp-col' }) : null;
  if (colBox) inner.appendChild(colBox);

  const faces = (people) => rail('people', people.map((p) => el('button', { class: 'tp-p', type: 'button', 'data-nav': '', 'aria-label': !p.character ? p.name : p.as ? `${p.name}, ${p.character}` : `${p.name} as ${p.character}`, onclick: () => h.openPerson(p) }, [
    p.photo ? art(p.photo, [['w185', 185], ['h632', 421]], '116px', { loading: 'lazy' }) : el('span', { class: 'tp-noface' }, (p.name || '?')[0]),
    el('span', { class: 'pl-t' }, p.name),
    el('span', { class: 'pl-s' }, p.character || '')
  ])));
  if ((d.cast || []).length) {
    inner.appendChild(section('Cast', faces(d.cast)));
  }
  // Under the cast: the director. A series shows its creators and main directors.
  const makers = d.makers || [];
  if (makers.length) inner.appendChild(section(h.makersTitle ? h.makersTitle(d) : 'Director', faces(makers.map((p) => ({ ...p, as: 'director' }))), 'tp-makers'));
  const more = ((d.recommendations || []).length ? d.recommendations : d.similar || []).map((m) => h.normalize(m, m.media));
  let moreSec = null;
  if (more.length) inner.appendChild(moreSec = section('More like this', rail('titles', more.map(h.tile))));

  const page = el('div', { class: 'pl tp' }, [
    el('aside', { class: 'pl-side' }, [el('div', { class: 'pl-side-in' }, [
      d.poster ? art(d.poster, [['w342', 342], ['w500', 500], ['w780', 780]], '236px', { class: 'tp-poster', alt: `${d.title} poster`, loading: 'lazy' }) : el('div', { class: 'tp-poster none' }, d.title || ''),
      actions,
      loading ? null : facts
    ])]),
    el('div', { class: 'pl-main' }, [hero, inner])
  ]);
  cardEl.appendChild(page);
  if (loading) return page;

  // ---- scores
  if (window.imdbPrefetch) {
    const paint = () => { const n = window.imdbRatingFor(d.id, d.media); if (n != null) { imdbN.textContent = Number(n).toFixed(1); imdb.hidden = false; } };
    paint();
    window.imdbPrefetch([{ id: d.id, media: d.media }]).then(() => { if (live()) paint(); });
  }
  if (moreSec) rate(more, moreSec);

  // ---- seasons
  let seasonInfo = null, showAll = seasons.length <= 8;
  function drawSeasons() {
    const today = new Date().toISOString().slice(0, 10);
    const list = showAll ? seasons : seasons.slice(0, 6);
    seasonBox.replaceChildren(...list.map((s) => {
      const n = s.season_number;
      const st = seasonInfo && (seasonInfo[n] || { state: 'missing', requestable: true });
      const soon = s.air_date > today;
      let right = null;
      if (!s.episode_count && (!st || st.state === 'missing')) right = el('span', { class: 'tp-dim' }, s.air_date ? day(s.air_date) : 'No date yet');
      else if (!st) right = null;
      else if (st.state === 'available') right = ownTag();
      else if (st.requestable) right = ask('Request', () => h.openRequestModal({ ...req, seasons: d.seasons, onlySeason: n }), `Request ${s.name || 'season ' + n}`);
      else if (st.state === 'partial') right = el('span', { class: 'tp-dim' }, 'Partly in library');
      else right = el('span', { class: 'tp-asked' }, st.state === 'pending' ? 'Waiting for approval' : 'Requested');
      const total = st && st.state === 'available' && st.of ? st.of : s.episode_count;
      const have = st && st.state === 'partial' && st.of ? `${st.have} of ${st.of} episodes` : total ? `${total} episode${total === 1 ? '' : 's'}` : 'Announced';
      return el('div', { class: 'tp-season', 'data-season': String(n) }, [
        el('b', {}, s.name || `Season ${n}`),
        el('span', { class: 'tp-dim yr' }, soon && s.episode_count ? day(s.air_date) : (s.air_date || '').slice(0, 4)),
        el('span', { class: 'tp-dim eps' }, have),
        el('span', { class: 'tp-right' }, [right])
      ]);
    }));
    if (!showAll) seasonBox.appendChild(el('button', { class: 'pl-more', type: 'button', 'data-nav': '', onclick: () => { showAll = true; drawSeasons(); } }, `Show all ${seasons.length} seasons`));
  }
  async function loadSeasons(fresh) {
    const r = await api(`/api/request/seasons?tmdbId=${encodeURIComponent(d.id)}`, { force: !!fresh }).catch(() => null);
    if (live() && r && r.ok && r.seasons) { seasonInfo = r.seasons; drawSeasons(); }
  }
  if (seasonBox) { drawSeasons(); loadSeasons(asked.has(keyOf(d))); }

  // ---- collection
  async function loadCollection(again) {
    const c = d.collection;
    // Same height before and after the films arrive, so the page stays put.
    colBox.replaceChildren(el('div', { class: 'tp-banner' }, [el('div', { class: 'tp-banner-in' }, [el('h3', {}, c.name)])]), rail('titles', Array.from({ length: 5 }, () => el('div', { class: 'pl-it' }, [el('div', { class: 'skeleton pl-ghost' }), el('div', { style: 'height:86px' })]))));
    const col = await api(`/api/discover/collection/${c.id}`, { force: again === true }).catch((e) => ({ error: e.message }));
    if (!live()) return;
    const open = el('button', { class: 'tp-btn quiet', type: 'button', 'data-nav': '', onclick: () => window.openCollectionModal && window.openCollectionModal(c.id, c.name) }, 'View collection');
    const parts = (col && col.parts) || [];
    if (!parts.length) {
      colBox.replaceChildren(el('div', { class: 'tp-banner' }, [el('div', { class: 'tp-banner-in' }, [el('h3', {}, c.name), el('p', {}, 'The films in this collection could not be loaded.'), el('div', { class: 'tp-banner-acts' }, [el('button', { class: 'tp-btn quiet', type: 'button', 'data-nav': '', onclick: () => loadCollection(true) }, 'Try again')])])]));
      return;
    }
    const banner = el('div', { class: 'tp-banner' });
    const pic = col.backdrop || c.backdrop;
    if (pic) banner.appendChild(art(pic, [['w780', 780], ['w1280', 1280], ['original', 3840]], '(max-width: 860px) 100vw, (max-width: 1499px) 850px, min(calc(82vw - 384px), 1296px)', { class: 'tp-banner-pic' }));
    const text = el('div', { class: 'tp-banner-in' });
    banner.appendChild(text);
    // The page itself knows best whether this very film is in the library.
    const self = parts.find((p) => String(p.id) === String(d.id));
    if (self) { self.inLibrary = !!d.inLibrary; self.isPending = isAsked(); }
    const drawBanner = () => {
      const missing = parts.filter((p) => !p.inLibrary && !p.isPending && !asked.has('movie:' + p.id));
      const own = parts.filter((p) => p.inLibrary).length;
      const waiting = parts.length - own - missing.length;
      const say = [own === parts.length ? `You have all ${own} films` : `You have ${own} of ${parts.length} films`, waiting ? `${waiting} requested` : '', col.formattedRevenue ? `${col.formattedRevenue} box office` : ''].filter(Boolean);
      text.replaceChildren(
        el('h3', {}, col.name || c.name),
        el('p', {}, say.map((s) => el('span', {}, s))),
        el('div', { class: 'tp-banner-acts' }, [
          missing.length && window.openCollectionRequestModal ? el('button', { class: 'tp-btn go', type: 'button', 'data-nav': '', onclick: () => window.openCollectionRequestModal({ ...col, parts: parts.map((p) => ({ ...p, isPending: p.isPending || asked.has('movie:' + p.id) })) }) }, `Request ${missing.length} missing`) : null,
          open
        ])
      );
    };
    const tiles = parts.map((p) => {
      // The collection answer is newer than what the posters remember.
      if (window.mediaStatusCache) {
        if (p.inLibrary) window.mediaStatusCache['movie:' + p.id] = { status: 'in_library', label: 'In library' };
        else if (p.isPending || asked.has('movie:' + p.id)) window.mediaStatusCache['movie:' + p.id] = { status: 'requested', label: 'Requested' };
      }
      const here = String(p.id) === String(d.id);
      const t = h.tile({ ...p, media: 'movie', year: p.year || 'No date yet', when: here ? `${p.year || ''} · This film`.replace(/^ · /, '') : null });
      if (here) t.classList.add('here');
      return t;
    });
    drawBanner();
    const films = rail('titles', tiles);
    colBox.replaceChildren(banner, films);
    colBox.redraw = drawBanner;
    // Bring this film into view when it sits further along the row.
    const here = films.querySelector('.here'), row = films.querySelector('.tp-rail');
    if (here && row) row.scrollLeft = Math.max(0, here.offsetLeft - row.clientWidth / 2 + here.offsetWidth / 2);
    rate(parts.map((p) => ({ ...p, media: 'movie' })), colBox);
  }
  if (colBox) loadCollection();

  // ---- a request made from anywhere while this page is open
  const onAsked = (e) => {
    if (!live()) { document.removeEventListener('ns:requested', onAsked); return; }
    if (`${e.detail.media}:${e.detail.id}` === keyOf(d)) { drawActions(); if (seasonBox) loadSeasons(true); }
    colBox?.redraw?.();
  };
  document.addEventListener('ns:requested', onAsked);
  return page;
}

// One listener for the whole visit; the open page has its own above. Runs first
// because this module is loaded before any page is drawn.
document.addEventListener('ns:requested', (e) => { if (e.detail) asked.add(`${e.detail.media}:${e.detail.id}`); });

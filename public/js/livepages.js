// Live Streaming in the new design: who is watching, each with their Plex picture.
// live.js reads the numbers, keeps the detail sheets and the previous design; a press
// on anything with data-key or data-ls is handled there.
import { el } from './util.js';
import { nameOf } from './titlelogo.js';
import { face, faceRow } from './people.js';

const mins = (ms) => { const m = Math.max(0, Math.round((ms || 0) / 60000)); return m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`; };
// Days of 24 hours, as on the Library page; less than a day stays in hours.
export const long = (s) => { const d = (s || 0) / 86400, h = (s || 0) / 3600, r = (v) => (v < 9.95 ? Math.round(v * 10) / 10 : Math.round(v)); return r(d) >= 1 ? `${r(d)} ${r(d) === 1 ? 'day' : 'days'}` : h >= 0.95 ? `${r(h)} ${r(h) === 1 ? 'hour' : 'hours'}` : `${Math.round((s || 0) / 60)} min`; };
export const some = (n, one, many = one + 's') => `${Number(n || 0).toLocaleString('en-US')} ${n === 1 ? one : many}`;
const how = (d) => { d = String(d || '').toLowerCase(); return d === 'transcode' ? ['Transcode', 'tc'] : d === 'copy' || d === 'direct stream' ? ['Direct Stream', 'ds'] : ['Direct Play', 'dp']; };
const res = (r) => { r = String(r || ''); return /4k|2160/i.test(r) ? '4K' : /^\d+$/.test(r) ? r + 'p' : r; };
const bar = (v) => el('span', { class: 'lv-bar' }, [el('i', { style: `width:${Math.max(0, Math.min(100, v || 0))}%` })]);
const pic = (src, size) => (src ? el('img', { src: String(src).replace(/(image\.tmdb\.org\/t\/p\/)[^/]+/, `$1${size}`), alt: '', loading: 'lazy', decoding: 'async', onerror: (e) => e.target.remove() }) : null);

// ---- Now Watching ----
const kind = (s) => { const all = [s.transcode, s.videoDecision, s.audioDecision].map((x) => String(x || '').toLowerCase()); return all.some((x) => /transcode/.test(x)) ? 'transcode' : all.some((x) => x === 'copy') ? 'copy' : 'direct play'; };
function about(s) {
  const d = s.detail || {}, p = d.player || {}, [label, cls] = how(kind(s)), state = { paused: 'Paused', buffering: 'Loading' }[s.state];
  const src = res(d.video?.src?.resolution) || (s.is4k ? '4K' : res(s.resolution)), out = res(d.video?.out?.resolution);
  const where = p.place || (p.local || p.location === 'lan' ? 'On your network' : ''), hdr = s.dynamicRange && !/sdr/i.test(s.dynamicRange) ? s.dynamicRange : '';
  const left = d.duration ? `${mins(d.duration - d.viewOffset)} left` : `${s.progress || 0}% watched`;
  const ep = s.type === 'episode' ? [d.season || d.episode ? `Season ${d.season}, episode ${d.episode}` : '', s.title].filter(Boolean).join('. ') : ['Movie', s.year].filter(Boolean).join(', ');
  return [
    el('div', { class: 'lv-who' }, [face({ name: s.user, thumb: s.userThumb || d.userThumb }, 52), el('div', {}, [el('b', {}, s.user || 'Someone'), el('small', {}, [s.player || s.device, where].filter(Boolean).join(' · '))]), state ? el('span', { class: 'lv-state' }, state) : el('span', { class: 'lv-dot', role: 'img', 'aria-label': 'Playing' })]),
    el('p', {}, ep), bar(s.progress),
    el('div', { class: 'lv-foot' }, [el('small', {}, left), el('span', { class: 'lv-tag ' + cls }, label), src ? el('span', { class: 'lv-tag' }, out && out !== src && cls === 'tc' ? `${src} to ${out}` : src) : null, hdr ? el('span', { class: 'lv-tag' }, hdr) : null]),
    el('small', { class: 'lv-tech' }, [s.videoCodec, [s.audioCodec, s.audioChannels].filter(Boolean).join(' '), s.bandwidth ? `${(s.bandwidth / 1000).toFixed(1)} Mbps` : ''].filter(Boolean).join(' · '))
  ];
}
const sameTitle = (s) => `${s.media}:${s.tmdbId}:${s.grandparent || s.title}`;
export function nowGrid(sessions, old) {
  const had = new Map([...(old?.querySelectorAll('.lv-card') || [])].map((c) => [c.dataset.key, c]));
  const cards = sessions.map((s) => {
    const name = s.grandparent || s.title || '', say = `${s.user || 'Someone'} is watching ${name}. Stream details`;
    // Every ten seconds only the words and the bar change, so nothing blinks and the
    // remote keeps its place.
    const c = had.get(String(s.sessionKey));
    if (c && c.dataset.title === sameTitle(s)) { c.querySelector('.lv-body').replaceChildren(...about(s)); return c; }
    return el('article', { class: 'lv-card', 'data-key': s.sessionKey || '', 'data-title': sameTitle(s), 'data-nav': '', tabindex: '0', role: 'button', 'aria-label': say }, [
      el('div', { class: 'lv-pic' }, [pic(s.backdrop || s.poster, 'w780'), el('span', { class: 'hb-shade' }), nameOf({ id: s.tmdbId, media: s.media, title: name }, 190, 60)]), el('div', { class: 'lv-body' }, about(s))]);
  });
  const same = old && cards.length === old.children.length && cards.every((c, i) => old.children[i] === c);
  if (same) return old;
  return el('div', { class: 'live-grid lv-grid' }, cards);
}

// ---- Stats ----
export function statsPage(d, { reg, platform }) {
  const press = (key, label) => (key ? { 'data-ls': key, 'data-nav': '', role: 'button', tabindex: '0', 'aria-label': `More about ${label}` } : {});
  const users = (d.topUsers || []).map((u) => el('article', { class: 'lv-top', ...press(u.userId != null ? reg('user', { userId: u.userId, name: u.name, thumb: u.thumb }) : '', u.name) }, [face(u, 68), el('b', {}, u.name || 'Someone'), el('strong', {}, u.seconds ? long(u.seconds) : some(u.total, 'play')), el('small', {}, u.seconds ? some(u.total, 'play') : '')]));
  const titles = (name, l, media) => el('section', {}, [el('h2', {}, name), ...((l || []).length ? l.map((r, i) => el('article', { class: 'lv-row', ...press(r.ratingKey ? reg('title', { name: r.name, year: r.year, media, poster: r.poster, backdrop: r.backdrop, tmdbId: r.id, tmdbMedia: r.media, ratingKey: media === 'movie' ? r.ratingKey : null, showKey: media === 'tv' ? r.ratingKey : null }) : '', r.name) }, [
    el('em', {}, String(i + 1)), el('span', { class: 'lv-po' }, [pic(r.poster, 'w154')]), el('div', {}, [el('b', {}, r.name || ''), el('small', {}, some(r.total, 'play'))]), faceRow(r.people, 30, 4)])) : [el('p', {}, 'Nothing was played.')])]);
  const plats = el('section', { class: 'lv-plats' }, [el('h2', {}, 'Players'), el('div', {}, (d.topPlatforms || []).map((r) => el('div', { class: 'lv-plat' }, [el('span', { html: platform(r.name) }), el('b', {}, r.name || 'Unknown'), el('small', {}, some(r.total, 'play'))])))]);
  return el('div', { class: 'lv-stats' }, [users.length ? el('div', { class: 'lv-tops' }, users) : null, el('div', { class: 'lv-two' }, [titles('Movies', d.topMovies, 'movie'), titles('Series', d.topTv, 'tv')]), (d.topPlatforms || []).length ? plats : null]);
}

// ---- History ----
// The people, Everyone first. `on` is the chosen id, '' for everyone.
export function peoplePicker(list, on, pick, size = 44) {
  const one = (key, name, picture, n) => el('button', { type: 'button', 'data-nav': '', class: String(on) === String(key) ? 'on' : '', 'aria-pressed': String(String(on) === String(key)), onclick: () => pick(key) }, [picture, el('b', {}, name), n != null ? el('small', {}, String(n)) : null]);
  const all = (list || []).reduce((a, p) => a + (p.all || 0), 0);
  const box = el('div', { class: 'pp', role: 'group', 'aria-label': 'Person' }, [one('', 'Everyone', el('span', { class: 'pp-all', style: `--fs:${size}px` }, 'All'), list?.total ?? (all || null)), ...(list || []).map((p) => one(p.id, p.name, face(p, size), p.n))]);
  requestAnimationFrame(() => { const b = box.querySelector('.on'); if (b && b.offsetLeft + b.offsetWidth > box.clientWidth) box.scrollLeft = b.offsetLeft - 80; });
  return box;
}
export function historyRow(r, key, time) {
  const [label, cls] = how(r.decision), done = r.watched || r.percent >= 95;
  return el('article', { class: 'lv-hr', 'data-ls': key, 'data-nav': '', role: 'button', tabindex: '0', 'aria-label': `${r.user}, ${r.title}` }, [
    el('span', { class: 'lv-fp' }, [el('span', { class: 'lv-po' }, [pic(r.poster, 'w154')]), face({ name: r.user, thumb: r.thumb }, 34)]),
    el('div', { class: 'lv-ht' }, [el('b', {}, r.title || ''), el('small', {}, r.ep ? [`Season ${r.season}, episode ${r.episode}`, r.episodeTitle && !/^episode \d+$/i.test(r.episodeTitle) ? r.episodeTitle : ''].filter(Boolean).join('. ') : 'Movie')]),
    el('div', { class: 'lv-hw' }, [el('b', {}, r.user || ''), el('small', {}, [r.player || r.platform, time].filter(Boolean).join(', '))]),
    el('div', { class: 'lv-hp' }, [bar(done ? 100 : r.percent), el('small', {}, [done ? 'Finished' : `${r.percent}% watched`, r.duration ? el('span', {}, `, ${mins(r.duration * 1000)}`) : null])]),
    el('span', { class: 'lv-tag ' + cls }, label)
  ]);
}

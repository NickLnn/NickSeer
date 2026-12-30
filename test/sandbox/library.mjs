// Made-up library, plays, reports and choices for the sandbox. The sums are done
// by the real code (libstats.js, problems shapes), so the pages see real shapes.
import { build, query, overview, idleSince, named, unfinished } from '../../server/services/libstats.js';
import { KINDS } from '../../server/services/problems.js';

const DAY = 86400, GB = 1e9;
export function makeSandboxLibrary(titles) {
  const now = Date.now() / 1000, r = (i, k) => ((i * 7919 + k * 104729) % 1000) / 1000;
  const movies = [], shows = [], episodes = [], plays = [], art = new Map();
  titles.forEach((t, i) => {
    const key = String(1000 + i), four = r(i, 1) > 0.55, added = now - (20 + r(i, 2) * 1300) * DAY, genres = [['Drama', 'Crime'], ['Action', 'Adventure'], ['Comedy'], ['Science Fiction', 'Action'], ['Documentary']][i % 5];
    art.set(key, { id: Number(t.id), poster: t.poster, backdrop: t.backdrop });
    const file = (k, size) => ({ key: k, addedAt: added, marked: 0, markedAt: 0, minutes: 110, size, spare: i % 9 === 0 ? size * 0.2 : 0, versions: i % 9 === 0 ? 2 : 1, res: four ? '4k' : i % 7 ? '1080' : '720', codec: four || i % 3 ? 'hevc' : 'h264', bitrate: four ? 52000 : 9000,
      ...(i % 9 === 0 ? { copies: [['4k', 0.8, 'Movies 4K', '2160p.BluRay.HEVC'], ['1080', 0.2, 'Movies', '1080p.WEB.H264']].map(([res, part, dir, tag]) => ({ res, codec: res === '4k' ? 'hevc' : 'h264', bitrate: res === '4k' ? 52000 : 9000, size: Math.round(size * part), paths: [`/volume1/Media/${t.media === 'tv' ? dir.replace('Movies', 'Series') : dir}/${t.title}/${t.title}.${tag}.mkv`] })) } : {}) });
    const play = (p) => plays.push({ from: 'tautulli', at: 0, title: t.title, show: '', year: 0, season: 0, episode: 0, percent: 100, done: true, ...p });
    if (t.media === 'tv') {
      shows.push({ key, title: t.title, year: Number(t.year) || 0, section: 'TV Shows', genres });
      for (let s = 1; s <= 1 + i % 4; s++) for (let e = 1; e <= 8; e++) {
        const k = `${key}${s}${e}`; episodes.push({ ...file(k, (four ? 9 : 2) * GB), title: 'Episode ' + e, showKey: key, season: s, episode: e, minutes: 50 });
        if (i % 6 && r(i, 3) > (s - 1) / 4) for (let w = 0; w <= i % 3; w++) if (i % 4 === 1 || e <= 8 - w * 3) play({ ep: true, key: k, showKey: key, show: t.title, season: s, episode: e, who: String(w), seconds: 2900, at: added + (5 + (now - added) / DAY * r(i, 5) * 0.8) * DAY });
      }
    } else {
      movies.push({ ...file(key, (four ? 58 : 11) * GB * (0.6 + r(i, 6))), title: t.title, year: Number(t.year) || 0, section: i % 5 === 4 ? 'Documentaries' : 'Movies', genres });
      if (i % 5) for (let w = 0; w <= i % 4; w++) play({ ep: false, key, showKey: '', who: String(w), seconds: 6400, ...(i % 11 && (i + w) % 5 !== 2 ? { percent: 100, done: true } : { percent: 18 + (i * 13 + w * 29) % 66, done: false }), at: added + (3 + (now - added) / DAY * r(i + w, 7) * 0.9) * DAY });
    }
  });
  const lib = build({ sections: [{ key: '1', title: 'Movies', type: 'movie' }, { key: '2', title: 'Documentaries', type: 'movie' }, { key: '3', title: 'TV Shows', type: 'show' }], movies, shows, episodes }, plays, now);
  for (const i of lib.items) i.id = art.get(i.key).id;
  const pic = (a, b) => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="${a}"/><circle cx="20" cy="16" r="7" fill="${b}"/><path d="M6 40a14 14 0 0 1 28 0" fill="${b}"/></svg>`);
  const faces = new Map([['0', { name: 'Maria', thumb: pic('#8a4b5e', '#f3d9c9') }], ['1', { name: 'Alex', thumb: pic('#2f6f62', '#e9d3b4') }], ['2', { name: 'Eleni', thumb: pic('#5b5a94', '#f0dfd2') }], ['3', { name: 'Kostas', thumb: '' }]]);
  const own = (i) => (i.doubles ? { ...i, doubles: i.doubles.map((x) => ({ ...x, copies: x.copies.map((c, n) => (n ? c : { ...c, managed: i.media === 'tv' ? 'Sonarr' : 'Radarr' })) })) } : i);
  const reports = [], byMedia = (m) => titles.filter((t) => t.media === m), film = byMedia('movie')[2], tv = byMedia('tv')[1];
  const add = (t, x) => t && reports.push({ id: 'r' + reports.length, media: t.media, tmdbId: Number(t.id), title: t.title, poster: t.poster, note: '', at: Date.now() - 3 * 3600e3, status: 'open', ...x });
  add(film, { kind: 'subtitles', note: 'The Greek subtitles come two seconds late', by: 'Maria' });
  add(tv, { kind: 'sound', season: 2, episode: 3, note: '', by: 'Alex', at: Date.now() - 26 * 3600e3 });
  add(byMedia('movie')[5], { kind: 'picture', by: 'Alex', at: Date.now() - 9 * 86400e3, status: 'fixed', doneAt: Date.now() - 8 * 86400e3, reply: 'New copy is in' });
  const choice = { together: false, episodes: true }, me = 'Sandbox';

  return (pathname, url, body) => {
    if (pathname === '/api/library/overview') return { ...overview({ ...lib, faces }, now), missing: [], problems: reports.filter((p) => p.status === 'open').length };
    if (pathname === '/api/library/unfinished') { const d = unfinished({ ...lib, faces }, Object.fromEntries(url.searchParams), now); return { ...d, items: d.items.map((i) => ({ ...i, poster: art.get(i.key).poster, backdrop: art.get(i.key).backdrop })) }; }
    if (pathname === '/api/library/watched-by') return { people: Object.fromEntries(String(url.searchParams.get('ids')).split(',').map((id, n) => [id, [...faces.values()].slice(0, n % 5).map(({ name, thumb }) => ({ name, thumb }))])) };
    if (pathname === '/api/library/titles') { const d = query(lib, Object.fromEntries(url.searchParams), now); return { ...d, items: d.items.map(({ seasons, genres, watchers, ...i }) => ({ ...own(i), faces: named(watchers.slice(0, 5), faces), poster: art.get(i.key).poster })) }; }
    if (pathname.startsWith('/api/library/title/')) { const i = lib.items.find((x) => x.key === pathname.split('/').pop()); return i ? { ...own(i), watchers: named(i.watchers, faces), idleSince: idleSince(i), hoursPerGb: i.seconds / 3600 / (i.size / GB) } : { error: 'Not in the library any more' }; }
    if (pathname === '/api/library/problems') return { problems: [...reports].sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || b.at - a.at), kinds: KINDS };
    if (pathname.startsWith('/api/library/problems/')) { const p = reports.find((x) => x.id === pathname.split('/').pop()); if (!p) return { error: 'This report is gone' }; Object.assign(p, { status: body.status, reply: body.reply, doneAt: Date.now() }); return { ok: true, problem: p }; }
    if (pathname === '/api/mine/problems' && !body) return { kinds: KINDS, problems: reports.filter((p) => p.by === me && p.media === url.searchParams.get('media') && String(p.tmdbId) === url.searchParams.get('id')) };
    if (pathname === '/api/mine/problems') { if (!KINDS[body.kind]) return { error: 'Choose what is wrong' }; const p = { ...body, tmdbId: Number(body.id), id: 'r' + reports.length, title: titles.find((t) => String(t.id) === String(body.id))?.title || 'Title', by: me, at: Date.now(), status: 'open' }; reports.push(p); return { ok: true, problem: p }; }
    if (/^\/api\/mine\/problems\/[^/]+\/withdraw$/.test(pathname)) { const i = reports.findIndex((p) => p.id === pathname.split('/')[4]); if (i >= 0) reports.splice(i, 1); return { ok: true }; }
    if (pathname === '/api/mine/choices') { if (body) { choice[body.name] = body.on; return { ok: true, ...choice }; } return { signedIn: true, devices: 1, ...choice }; }
    if (pathname === '/api/mine/together' && !body) return { signedIn: true, on: choice.together, people: choice.together ? [{ name: 'Maria' }, { name: 'Alex' }, { name: 'Eleni' }] : [] };
    if (pathname === '/api/mine/together') return { items: titles.filter((t) => !body.media || t.media === body.media).slice(6, 30).map((t, i) => ({ ...t, overview: '', rating: 7.4, inLibrary: body.library || i % 3 === 0, why: 'Drama, crime · 2 h 8 min' })) };
    if (pathname === '/api/mine/year') {
      const card = (t, h, episodes) => ({ id: t.id, media: t.media, title: t.title, poster: t.poster, seconds: h * 3600, episodes });
      return { year: Number(url.searchParams.get('year')) || 2026, years: [2026, 2025, 2024], seconds: 471 * 3600, about: true, days: 236, films: 66, series: 24, episodes: 380, months: [52, 41, 38, 29, 22, 31, 18, 44, 51, 47, 55, 43].map((h) => h * 3600), busiest: { day: '2026-11-14', seconds: 9 * 3600 },
        genres: [['Drama', 0.52], ['Crime', 0.34], ['Sci-Fi & Fantasy', 0.27], ['Action & Adventure', 0.21], ['Comedy', 0.14]].map(([name, share]) => ({ name, share })),
        people: ['Tom Hanks', 'Robin Wright', 'Gary Sinise', 'Sally Field'].map((name, i) => ({ id: 31 + i, name, photo: null, titles: 4 - i, hint: '' })),
        topSeries: byMedia('tv').slice(0, 6).map((t, i) => card(t, 60 - i * 8, 48 - i * 6)), topFilms: byMedia('movie').slice(0, 6).map((t) => card(t, 2.2)) };
    }
    return null;
  };
}

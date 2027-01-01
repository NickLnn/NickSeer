// NickSeer UI sandbox.
//
// Serves the REAL public/ directory against stubbed API responses so the front
// end can be driven in a browser without touching the NAS container.
//
// This deliberately does NOT import server/index.js. That module calls
// startMonitoring() on boot, which dispatches real Telegram and Discord alerts
// using the live config — booting it locally is exactly what must not happen.
// Nothing here reads config/, opens a socket to Plex/Radarr/Sonarr, or sends a
// notification. It is a static file server plus a fixture table.
//
//   node test/sandbox/server.mjs [port]      # default 5099
//
// Fixtures are shaped to exercise the things that are hard to eyeball:
//   * ROWS x PER_ROW cards, so the old document-wide repaint loop would be
//     plainly visible as jank and the viewport-scoped one plainly is not.
//   * Deliberate same-title collisions (Dune 1984/2021, IT 1990/2017) with
//     DIFFERENT ratings, so a card painted from a title match instead of its
//     data-id shows the wrong number and the bug is visible rather than subtle.
//   * Posters are generated locally as SVG — no image.tmdb.org dependency, so
//     the sandbox works with no outbound network at all.

import http from 'http';
import crypto from 'crypto';
import { buildPersonView, pickMakers, seriesDirectors } from '../../server/services/personview.js';
import { sumStorage } from '../../server/lib/quality.js';
import { allTimeRank, allTimeTop, topWeekend, weekendView } from '../../server/services/boxoffice.js';
import { serviceRows, titleRanks } from '../../server/services/streamcharts.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { makeSandboxLibrary } from './library.mjs';
import { fakeTrakt } from './faketrakt.mjs';
import trakt, { net as traktNet } from '../../server/services/trakt.js';

// As long as real ones get (the server cuts them at 60 characters).
const AI_REASONS = ['Gritty crime saga with intense drama', 'Slow-burn mystery, like Severance', 'Because you finished Dune', 'Extraordinarily atmospheric psychological thriller, brooding'];
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, '..', '..', 'public');
const PORT = Number(process.argv[2] || 5099);

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
  '.webp': 'image/webp', '.woff2': 'font/woff2'
};

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------
// Sets a counter if it ever executes — the sandbox check reads window.__xss.
const XSS = '<img src=x onerror="window.__xss=(window.__xss||0)+1">';
const ROWS = 8;
const PER_ROW = 30;

// [title, year, imdb, tmdb] — the pairs sharing a title carry different scores
// on purpose. Under the old title-keyed lookup both cards resolved to whichever
// was harvested last, so they rendered identical numbers.
const COLLIDERS = [
  ['Dune', '1984', 6.3, 6.2],
  ['Dune', '2021', 8.0, 7.8],
  ['IT', '1990', 6.9, 7.0],
  ['IT', '2017', 7.3, 7.2],
  ['The Lion King', '1994', 8.5, 8.3],
  ['The Lion King', '2019', 6.8, 7.1]
];

const FILLER = [
  'Queen of the South', 'Breaking Bad', 'The Bear', 'Severance', 'Andor',
  'Shogun', 'Fallout', 'The Last of Us', 'Arcane', 'Dark', 'Chernobyl',
  'True Detective', 'Mr Robot', 'Peaky Blinders', 'The Wire', 'Fargo',
  'Better Call Saul', 'Succession', 'The Boys', 'Barry', 'Ozark', 'Mindhunter'
];

let nextId = 1000;
const byId = new Map();

// Latency knobs, so the things that only show up on a real network are
// visible here: the detail sheet's instant shell, and the AI tab's two phases.
//   node test/sandbox/server.mjs 5099 --detail-delay=900 --ai-pending=8000
const argNum = (name, dflt) => { const a = process.argv.find((x) => x.startsWith(`--${name}=`)); return a ? Number(a.split('=')[1]) : dflt; };
const DETAIL_DELAY_MS = argNum('detail-delay', 900);
const AI_PENDING_MS = argNum('ai-pending', 8000);
// Slow Home (/api/discover/home + /rows), to reproduce typing into search while Home
// is still loading behind it: --home-delay=4000
const HOME_DELAY_MS = argNum('home-delay', 0);
let aiFirstSeen = 0;
const apiHits = { detail: 0 };

// Mutable so the Settings integrations panel can be tested end to end.
const secrets = {
  apiKey: 'SANDBOX-api-key-0000000000',
  webhookSecret: 'SANDBOX-webhook-secret-111'
};

function makeItem(title, year, imdb, tmdb, media = 'movie') {
  const id = nextId++;
  const it = {
    id, media, title, year,
    poster: `/sandbox-poster/${id}.svg`,
    backdrop: `/sandbox-poster/${id}.svg`,
    rating: tmdb,
    overview: `${title} (${year}) — sandbox fixture.`,
    imdbRating: imdb,
    imdbUrl: `https://www.imdb.com/find/?q=${encodeURIComponent(title)}`
  };
  byId.set(String(id), it);
  return it;
}

const rows = [];
let sbHome = '';
const sbNo = new Set();   // "Not interested"
const sbSaw = new Set();  // "Seen it"
let sbLikes = [];         // titles picked on Home

// --real-art : fill the rows with real titles and artwork from TMDB instead of
// the generated fixtures. For taking screenshots only. This is the ONE mode
// that reads config (the TMDB key) and uses the network; every stubbed service
// (Plex, Radarr, Sonarr, notifications) stays stubbed, and nothing is written.
const REAL_ART = process.argv.includes('--real-art');
// "Ready to watch" through the real browse.js: two made-up people, each with their own.
async function sbReady(b, HELD, me) {
  const w = (await import('../../server/services/watched.js')).default, SEEN = me.user === 'maria' ? { 1668: 2, 1399: 7 } : { 66732: 2.5, 1396: 3, 82856: 2, 100088: .4, 71446: 1, 2316: 5 }, order = Object.keys(SEEN);
  w.seriesOf = async () => Object.fromEntries(Object.entries(HELD).map(([id, l]) => { let left = SEEN[id] || 0, next = null; const seasons = Object.fromEntries([...l].map((n) => { const part = Math.min(1, Math.max(0, left)), seen = Math.floor(8 * part); left -= 1; if (seen < 8) next ||= { season: Number(n), episode: seen + 1 }; return [n, { key: '1', of: 8, seen }]; })); return [id, { last: SEEN[id] ? 99 - order.indexOf(id) : 0, added: Number(id), seasons, next }]; }));
  return b.ready('x', { ...me, map: Object.fromEntries(Object.keys(HELD).map((id) => ['tv:' + id, { ratingKey: id, type: 'show', title: 'Show ' + id, machineIdentifier: 'x' }])) });
}
let realTmdb = null, sbTvChart = null, sbTvNow = null;
let sbHomePage = 'blocks';    // Settings › General › Home page
let sbTitlePage = 'new';      // Settings › General › Design
const sbAsked = new Set();    // movie ids requested through the collection window
if (REAL_ART) {
  const tmdb = (await import('../../server/services/tmdb.js')).default;
  realTmdb = tmdb;
  const real = (r, media) => {
    const it = makeItem(r.title || r.name, String(r.release_date || r.first_air_date || '').slice(0, 4), Math.round((r.vote_average || 0) * 10) / 10 || null, Math.round((r.vote_average || 0) * 10) / 10, media);
    it.poster = tmdb.img(r.poster_path, 'w500');
    it.backdrop = tmdb.img(r.backdrop_path, 'w1280');
    it.overview = r.overview || '';
    return it;
  };
  const lists = [
    ['Trending Movies', 'movie', () => tmdb.trending('movie', 'week')],
    ['Trending Series', 'tv', () => tmdb.trending('tv', 'week')],
    ['Popular Movies', 'movie', () => tmdb.popular('movie')],
    ['Popular Series', 'tv', () => tmdb.popular('tv')],
    ['Top Rated Movies', 'movie', () => tmdb.topRated('movie')],
    ['Top Rated Series', 'tv', () => tmdb.topRated('tv')]
  ];
  for (const [title, media, fn] of lists) {
    try {
      const d = await fn();
      const items = (d.results || []).filter((r) => r.poster_path && r.backdrop_path && r.overview).map((r) => real(r, media));
      if (items.length) rows.push({ title, items });
    } catch (e) { console.warn('[sandbox] --real-art:', title, e.message); }
  }
}

const USE_FIXTURES = rows.length === 0;   // real art unavailable or not asked for
for (let r = 0; r < ROWS && USE_FIXTURES; r++) {
  const items = [];
  // Every row leads with the colliding titles so they are on screen immediately.
  for (const [t, y, i, m] of COLLIDERS) items.push(makeItem(t, y, i, m));
  for (let n = items.length; n < PER_ROW; n++) {
    const title = FILLER[n % FILLER.length];
    const year = String(2005 + ((n * 3) % 20));
    // A third of the filler has no IMDb rating, to exercise the card fallback.
    const imdb = n % 3 === 0 ? null : Math.round((5.5 + (n % 45) / 10) * 10) / 10;
    const tmdb = Math.round((5.0 + (n % 50) / 10) * 10) / 10;
    items.push(makeItem(`${title}`, year, imdb, tmdb, n % 4 === 0 ? 'tv' : 'movie'));
  }
  rows.push({ title: `Sandbox Row ${r + 1}`, items });
}

const allItems = rows.flatMap((r) => r.items);
const sbLibrary = makeSandboxLibrary([...new Map(allItems.map((i) => [`${i.media}:${i.id}`, i])).values()]);

function poster(id) {
  const it = byId.get(String(id));
  const label = it ? it.title : 'poster';
  const year = it ? it.year : '';
  const hue = (Number(id) * 37) % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 342 513">
  <rect width="342" height="513" fill="hsl(${hue},45%,22%)"/>
  <circle cx="171" cy="200" r="90" fill="hsl(${hue},55%,38%)"/>
  <text x="171" y="400" font-family="sans-serif" font-size="22" font-weight="700"
        fill="#fff" text-anchor="middle">${escapeXml(label)}</text>
  <text x="171" y="432" font-family="sans-serif" font-size="18"
        fill="#ffffffaa" text-anchor="middle">${year}</text>
</svg>`;
}

// Live Streaming fixtures, in the shape tautulli.activity() returns. The
// playing sessions advance with wall-clock time so the detail sheet's live
// progress can be watched moving between polls.
const LIVE_T0 = Date.now();
function liveNow() {
  const mv = allItems.find((i) => i.media === 'movie');
  const ep = allItems.find((i) => i.media === 'tv');
  const elapsed = Date.now() - LIVE_T0;
  const base = (it, o) => ({
    title: it.title, year: it.year, poster: it.poster, backdrop: it.backdrop,
    tmdbId: it.id, media: it.media, ...o,
    progress: Math.round((o.detail.viewOffset / o.detail.duration) * 100)
  });
  const det = (o) => ({
    summary: 'Sandbox summary from Plex.', tagline: '', contentRating: 'PG-13', studio: 'Sandbox Studios',
    released: '2010-11-19', genres: ['Adventure', 'Fantasy'], directors: ['Jane Director'],
    season: 0, episode: 0, episodeTitle: '', userThumb: '', transcodeProgress: 0,
    subtitle: { on: false, decision: '', codec: '', language: '', forced: false, outCodec: '' },
    transcode: { decision: 'direct play', speed: '', throttled: false, hwRequested: false, hwDecode: false, hwEncode: false, hwDecodeTitle: '', hwEncodeTitle: '' },
    ...o
  });
  return {
    count: 3, totalBandwidth: 112400,
    sessions: [
      base(mv, {
        user: 'Orestis', grandparent: '', type: 'movie', state: 'playing', sessionKey: '41',
        player: 'SHIELD Android TV', device: 'Android', resolution: '4k', is4k: true,
        videoCodec: 'HEVC', dynamicRange: 'HDR10', audioCodec: 'AAC', audioChannels: '5.1',
        videoDecision: 'transcode', audioDecision: 'transcode', transcode: 'transcode', container: 'MKV', bandwidth: 89600,
        detail: det({
          duration: 8760000, viewOffset: 3700000 + elapsed, transcodeProgress: 61,
          file: { name: 'Sandbox Movie (2010) {imdb-tt0000000} [Remux-2160p][HDR10][TrueHD Atmos 7.1].mkv', size: 64424509440, container: 'MKV', bitrate: 58800, streamContainer: 'MKV', streamBitrate: 40000, qualityProfile: '40 Mbps 4K', optimized: false, synced: false },
          video: { decision: 'transcode',
            src: { codec: 'HEVC', profile: 'main 10', level: '153', width: 3840, height: 2160, resolution: '4k', bitrate: 53000, bitDepth: 10, fps: '23.976', dynamicRange: 'HDR10', scan: 'progressive', aspect: '2.39', chroma: '4:2:0', primaries: 'bt2020', colorSpace: 'bt2020nc', trc: 'smpte2084' },
            out: { codec: 'HEVC', width: 3840, height: 2160, resolution: '4k', bitrate: 37200, bitDepth: 10, fps: '23.976', dynamicRange: 'HDR10' } },
          audio: { decision: 'transcode',
            src: { codec: 'TRUEHD', profile: 'atmos', channels: 8, layout: '7.1', bitrate: 5200, sampleRate: 48000, language: 'English' },
            out: { codec: 'AAC', channels: 6, layout: '5.1', bitrate: 640, language: 'English' } },
          subtitle: { on: true, decision: 'burn', codec: 'PGS', language: 'English', forced: true, outCodec: '' },
          transcode: { decision: 'transcode', speed: '1.8', throttled: false, hwRequested: true, hwDecode: true, hwEncode: true, hwDecodeTitle: 'NVDEC', hwEncodeTitle: 'NVENC' },
          player: { name: 'SHIELD Android TV', product: 'Plex for Android (TV)', productVersion: '10.18.0.1150', platform: 'Android', platformVersion: '11', device: 'SHIELD Android TV', ip: '192.168.1.40', location: 'lan', local: true, secure: true, relayed: false, bandwidth: 89600 }
        })
      }),
      base(ep, {
        user: 'Maria', grandparent: ep.title, title: 'The Long Night Before the Very Last Morning of the Kingdom', type: 'episode', state: 'playing', sessionKey: '42',
        player: 'Living Room', device: 'tvOS', resolution: '1080', is4k: false,
        videoCodec: 'H264', dynamicRange: 'SDR', audioCodec: 'EAC3', audioChannels: '5.1',
        videoDecision: 'direct play', audioDecision: 'direct play', transcode: 'direct play', container: 'MKV', bandwidth: 11200,
        detail: det({
          duration: 3420000, viewOffset: 600000 + elapsed, season: 2, episode: 5, episodeTitle: 'The Long Night Before the Very Last Morning of the Kingdom',
          file: { name: 'Sandbox Show - S02E05 - The Long Night [WEBDL-1080p].mkv', size: 3221225472, container: 'MKV', bitrate: 7400, streamContainer: 'MKV', streamBitrate: 7400, qualityProfile: 'Original', optimized: false, synced: false },
          video: { decision: 'direct play',
            src: { codec: 'H264', profile: 'high', level: '41', width: 1920, height: 1080, resolution: '1080p', bitrate: 6600, bitDepth: 8, fps: '24', dynamicRange: 'SDR', scan: 'progressive', aspect: '1.78', chroma: '4:2:0', primaries: 'bt709', colorSpace: 'bt709', trc: 'bt709' },
            out: { codec: 'H264', width: 1920, height: 1080, resolution: '1080p', bitrate: 6600, bitDepth: 8, fps: '24', dynamicRange: 'SDR' } },
          audio: { decision: 'direct play',
            src: { codec: 'EAC3', profile: '', channels: 6, layout: '5.1(side)', bitrate: 640, sampleRate: 48000, language: 'English' },
            out: { codec: 'EAC3', channels: 6, layout: '5.1(side)', bitrate: 640, language: 'English' } },
          player: { name: 'Living Room', product: 'Plex for Apple TV', productVersion: '8.40', platform: 'tvOS', platformVersion: '18.1', device: 'Apple TV', ip: '86.12.40.7', place: 'Thessaloniki, Central Macedonia, Greece', location: 'wan', local: false, secure: true, relayed: false, bandwidth: 11200 }
        })
      }),
      base(mv, {
        user: 'Guest', grandparent: '', type: 'movie', state: 'buffering', sessionKey: '43',
        player: 'iPhone', device: 'iOS', resolution: '720', is4k: false,
        videoCodec: 'H264', dynamicRange: 'SDR', audioCodec: 'AAC', audioChannels: 'stereo',
        videoDecision: 'transcode', audioDecision: 'copy', transcode: 'transcode', container: 'MPEGTS', bandwidth: 3600,
        detail: det({
          duration: 8760000, viewOffset: 120000, transcodeProgress: 3,
          file: { name: 'Sandbox Movie (2010) [Remux-2160p].mkv', size: 64424509440, container: 'MKV', bitrate: 58800, streamContainer: 'MPEGTS', streamBitrate: 3000, qualityProfile: '3 Mbps 720p', optimized: false, synced: false },
          video: { decision: 'transcode',
            src: { codec: 'HEVC', profile: 'main 10', level: '153', width: 3840, height: 2160, resolution: '4k', bitrate: 53000, bitDepth: 10, fps: '23.976', dynamicRange: 'HDR10', scan: 'progressive', aspect: '2.39', chroma: '4:2:0', primaries: 'bt2020', colorSpace: 'bt2020nc', trc: 'smpte2084' },
            out: { codec: 'H264', width: 1280, height: 536, resolution: '720p', bitrate: 2800, bitDepth: 8, fps: '23.976', dynamicRange: 'SDR' } },
          audio: { decision: 'copy',
            src: { codec: 'AAC', profile: 'lc', channels: 2, layout: 'stereo', bitrate: 192, sampleRate: 48000, language: 'English' },
            out: { codec: 'AAC', channels: 2, layout: 'stereo', bitrate: 192, language: 'English' } },
          transcode: { decision: 'transcode', speed: '0.9', throttled: false, hwRequested: true, hwDecode: false, hwEncode: true, hwDecodeTitle: '', hwEncodeTitle: 'NVENC' },
          player: { name: 'iPhone', product: 'Plex for iOS', productVersion: '2024.20', platform: 'iOS', platformVersion: '18.0', device: 'iPhone', ip: '10.8.0.6', location: 'wan', local: false, secure: true, relayed: true, bandwidth: 3600 }
        })
      })
    ]
  };
}


// Live › History / Stats drill-down fixtures, in RAW Tautulli shape and fed
// through the real mappers in server/services/tautulli.js (pure functions; the
// module only reads config when a Tautulli call is made, which never happens
// here). Covers every transcode cause the analysis sheet explains.
const TAUT = await import('../../server/services/tautulli.js');
const sbPic = (a, b) => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="${a}"/><circle cx="20" cy="16" r="7" fill="${b}"/><path d="M6 40a14 14 0 0 1 28 0" fill="${b}"/></svg>`);
// One without a picture and one whose picture does not load.
const H_FACE = (id) => ({ 11: sbPic('#2f6f62', '#e9d3b4'), 12: 'http://127.0.0.1:9/missing.png', 13: sbPic('#8a4b5e', '#f3d9c9') }[id] || '');
const H_USERS = [[11, 'alex'], [12, 'Orestis'], [13, 'Maria'], [14, 'Guest']];
const H_PLAYERS = [['webOS', 'LG OLED65C1', 'Plex for LG'], ['Tizen', 'Samsung TV', 'Plex for Samsung'], ['Android', 'Pixel 8', 'Plex for Android'], ['iOS', 'iPhone', 'Plex for iOS'], ['Chrome', 'Chrome', 'Plex Web'], ['tvOS', 'Apple TV', 'Plex for Apple TV'], ['Roku', 'Roku Ultra', 'Plex for Roku'], ['Xbox', 'Xbox Series X', 'Plex for Xbox'], ['Windows', 'PC', 'Plex for Windows'], ['Playstation', 'PS5', 'Plex for PlayStation']];
// [video_decision, audio_decision, transcode_decision, extra raw stream fields]
const H_PROFILES = [
  ['direct play', 'direct play', 'direct play', {}],
  ['copy', 'copy', 'copy', { stream_container: 'mpegts' }],
  ['transcode', 'copy', 'transcode', { subtitles: 1, subtitle_codec: 'pgs', stream_subtitle_decision: 'burn', stream_video_codec: 'h264', stream_video_full_resolution: '1080p', video_full_resolution: '1080p', video_codec: 'h264' }],
  ['transcode', 'direct play', 'transcode', { quality_profile: '4 Mbps 720p', stream_video_codec: 'h264', stream_video_full_resolution: '720p', stream_video_bitrate: 3600, transcode_hw_decoding: 1, transcode_hw_encoding: 1 }],
  ['transcode', 'transcode', 'transcode', { stream_video_codec: 'h264', stream_video_dynamic_range: 'SDR', stream_audio_codec: 'aac', stream_audio_channels: 2 }],
  ['direct play', 'transcode', 'transcode', { audio_codec: 'truehd', audio_channels: 8, stream_audio_codec: 'eac3', stream_audio_channels: 6 }]
];
const H_NOW = Math.floor(Date.now() / 1000);
const H_RAW = [];
const H_STREAM = new Map();
for (let i = 0; i < 140; i++) {
  const ep = i % 3 !== 0;
  const it = allItems.filter((x) => x.media === (ep ? 'tv' : 'movie'))[i % 7];
  const [uid, uname] = H_USERS[i % H_USERS.length];
  const [platform, player, product] = H_PLAYERS[(i * 7) % H_PLAYERS.length];
  const [vd, ad, td, extra] = H_PROFILES[(i * 5) % H_PROFILES.length];
  const date = H_NOW - i * 5 * 3600 - 1200;
  const dur = ep ? 2400 + (i % 5) * 120 : 6000 + (i % 4) * 600;
  const rowId = 9000 + i;
  H_RAW.push({
    row_id: rowId, date, started: date, stopped: date + dur + 300, duration: dur, play_duration: dur, paused_counter: i % 4 ? 300 : 0,
    user_id: uid, friendly_name: uname, platform, player, product, ip_address: i % 4 === 3 ? '86.12.40.7' : '192.168.1.' + (20 + (i % 9)),
    location: i % 4 === 3 ? 'wan' : 'lan', secure: 1, relayed: 0,
    media_type: ep ? 'episode' : 'movie', rating_key: 500 + i, grandparent_rating_key: ep ? 100 + (i % 7) : '',
    title: ep ? `Episode ${(i % 10) + 1}` : it.title, grandparent_title: ep ? it.title : '', full_title: it.title,
    year: it.year, media_index: (i % 10) + 1, parent_media_index: (i % 3) + 1,
    transcode_decision: td, percent_complete: 40 + ((i * 13) % 61), watched_status: i % 3 ? 1 : 0
  });
  H_STREAM.set(String(rowId), {
    container: 'mkv', bitrate: 24000, video_codec: 'hevc', video_full_resolution: '4k', video_width: 3840, video_height: 2160, video_bitrate: 22000,
    video_dynamic_range: 'HDR10', video_framerate: '24p', audio_codec: 'eac3', audio_channels: 6, audio_bitrate: 640,
    stream_container: 'mkv', stream_bitrate: td === 'transcode' ? 8000 : 24000, stream_video_decision: vd, stream_audio_decision: ad,
    stream_video_codec: 'hevc', stream_video_full_resolution: '4k', stream_video_bitrate: td === 'transcode' ? 7400 : 22000, stream_video_dynamic_range: 'HDR10',
    stream_audio_codec: 'eac3', stream_audio_channels: 6, quality_profile: 'Original', transcode_decision: td, ...extra
  });
}
function liveHistory(url) {
  const q = url.searchParams;
  const after = H_NOW - Number(q.get('days') || 30) * 86400;
  const rows = H_RAW.filter((r) => r.date >= after
    && (!q.get('user') || String(r.user_id) === q.get('user'))
    && (!q.get('ratingKey') || String(r.rating_key) === q.get('ratingKey'))
    && (!q.get('showKey') || String(r.grandparent_rating_key) === q.get('showKey'))
    && (!q.get('media') || r.media_type === q.get('media'))
    && (!q.get('decision') || r.transcode_decision === q.get('decision'))).map((r) => ({ ...TAUT.historyRow(r), thumb: H_FACE(r.user_id) }));
  const posterOf = (name) => allItems.find((x) => x.title === name);
  const decorate = (r) => { const m = posterOf(r.title || r.name); return { ...r, poster: m?.poster || null, tmdbId: m?.id || null, tmdbMedia: m?.media || null, backdrop: m?.backdrop || null }; };
  const start = Number(q.get('start') || 0), length = Number(q.get('length') || 50);
  const out = { total: rows.length, rows: rows.slice(start, start + length).map(decorate) };
  if (q.get('summary') === '1') {
    out.summary = TAUT.summarize(rows);
    out.summary.titleCount = out.summary.titles.length;
    out.summary.titles = out.summary.titles.slice(0, 12).map(decorate);
  }
  return out;
}
function liveStats() {
  const mv = allItems.filter((x) => x.media === 'movie').slice(0, 7);
  const tv = allItems.filter((x) => x.media === 'tv').slice(0, 7);
  return {
    days: 30,
    topMovies: mv.map((m, i) => ({ people: H_USERS.slice(0, 1 + i % 4).map(([id, name]) => ({ name, thumb: H_FACE(id), plays: 1 })), name: m.title, total: 7 - i, year: m.year, ratingKey: H_RAW.find((r) => r.media_type === 'movie' && r.title === m.title)?.rating_key || null, poster: m.poster, id: m.id, media: 'movie' })),
    topTv: tv.map((m, i) => ({ people: H_USERS.slice(i % 3).map(([id, name]) => ({ name, thumb: H_FACE(id), plays: 2 })), name: m.title, total: 30 - i * 3, year: m.year, ratingKey: 100 + i, poster: m.poster, id: m.id, media: 'tv' })),
    // One working avatar, one broken link (initial must take over), two without.
    topUsers: H_USERS.map(([id, name], i) => ({ name, total: 50 - i * 9, seconds: 172800 - i * 42000, userId: id, thumb: H_FACE(id) })),
    topPlatforms: H_PLAYERS.map(([p], i) => ({ name: p, total: 90 - i * 8 }))
  };
}


// Title modal › In Library fixtures, in RAW Plex /library/metadata shape and
// fed through the real mapItem/mapShow in server/services/plex.js (pure; the
// module only reads config when it actually calls Plex). Movie keys alternate
// between a single 4K DV remux (image + text + external subs, TrueHD) and a
// two-version title (4K HEVC + 1080p H.264). Episode keys are 8xxxxxx.
const PLEX = await import('../../server/services/plex.js');
const pStream = (type, o) => ({ streamType: type, ...o });
function plexMovie(key, title) {
  const remux = {
    id: 1, videoResolution: '4k', width: 3840, height: 1608, bitrate: 58200, container: 'mkv', duration: 7020000,
    videoCodec: 'hevc', audioCodec: 'truehd', audioChannels: 8, videoFrameRate: '24p', aspectRatio: 2.39,
    Part: [{ file: `/data/media/movies/${title} (2019)/${title} (2019) [Remux-2160p][DV HDR10][TrueHD Atmos 7.1].mkv`, size: 51539607552, container: 'mkv', duration: 7020000,
      Stream: [
        pStream(1, { codec: 'hevc', profile: 'main 10', width: 3840, height: 1608, bitrate: 52000, bitDepth: 10, frameRate: 23.976, DOVIPresent: true, DOVIProfile: 8, colorTrc: 'smpte2084', colorPrimaries: 'bt2020', chromaSubsampling: '4:2:0', scanType: 'progressive', displayTitle: '4K DoVi/HDR10 (HEVC Main 10)' }),
        pStream(2, { codec: 'truehd', profile: 'atmos', channels: 8, audioChannelLayout: '7.1', bitrate: 5100, samplingRate: 48000, language: 'English', languageCode: 'eng', default: true, title: 'Dolby TrueHD Atmos' }),
        pStream(2, { codec: 'ac3', channels: 6, audioChannelLayout: '5.1(side)', bitrate: 640, language: 'English', languageCode: 'eng', title: 'Compatibility' }),
        pStream(2, { codec: 'eac3', channels: 6, audioChannelLayout: '5.1(side)', bitrate: 768, language: 'Greek', languageCode: 'ell' }),
        pStream(3, { codec: 'pgs', language: 'English', languageCode: 'eng', default: true }),
        pStream(3, { codec: 'pgs', language: 'English', languageCode: 'eng', forced: true, title: 'Forced' }),
        pStream(3, { codec: 'srt', language: 'English', languageCode: 'eng', hearingImpaired: true, title: 'SDH' }),
        pStream(3, { codec: 'srt', language: 'Greek', languageCode: 'ell', key: '/library/streams/991' }),
        pStream(3, { codec: 'ass', language: 'Spanish', languageCode: 'spa' })
      ] }]
  };
  const hd = {
    id: 2, videoResolution: '1080', width: 1920, height: 800, bitrate: 9800, container: 'mp4', duration: 7020000,
    videoCodec: 'h264', audioCodec: 'aac', audioChannels: 2, videoFrameRate: '24p', aspectRatio: 2.39,
    Part: [{ file: `C:\\Media\\Movies\\${title} (2019)\\${title} (2019) [WEBDL-1080p].mp4`, size: 8589934592, container: 'mp4', duration: 7020000, optimizedForStreaming: 1,
      Stream: [
        pStream(1, { codec: 'h264', profile: 'high', width: 1920, height: 800, bitrate: 9400, bitDepth: 8, frameRate: 23.976, colorPrimaries: 'bt709' }),
        pStream(2, { codec: 'aac', profile: 'lc', channels: 2, audioChannelLayout: 'stereo', bitrate: 256, language: 'English', default: true }),
        pStream(3, { codec: 'mov_text', language: 'English' })
      ] }]
  };
  const two = Number(key) % 2 === 0;
  return { ratingKey: String(key), type: 'movie', title, year: 2019, librarySectionTitle: 'Movies', addedAt: 1730000000, viewCount: two ? 0 : 3, lastViewedAt: two ? 0 : 1761000000, Media: two ? [remux, hd] : [remux] };
}
function plexEpisode(key) {
  const s = Math.floor((key - 8000000) / 100), e = (key - 8000000) % 100;
  return {
    ratingKey: String(key), type: 'episode', title: `Episode ${e}`, grandparentTitle: 'Sandbox Show', parentIndex: s, index: e, parentTitle: `Season ${s}`,
    librarySectionTitle: 'TV Shows', addedAt: 1730000000 + key, viewCount: e < 4 ? 1 : 0, duration: 2700000,
    Media: [{ id: key, videoResolution: s === 1 ? '1080' : '4k', width: s === 1 ? 1920 : 3840, height: s === 1 ? 1080 : 2160, bitrate: s === 1 ? 6200 : 18400, container: 'mkv', duration: 2700000,
      videoCodec: s === 1 ? 'h264' : 'hevc', audioCodec: 'eac3', audioChannels: 6,
      Part: [{ file: `/data/tv/Sandbox Show/Season ${s}/Sandbox Show - S0${s}E${String(e).padStart(2, '0')}.mkv`, size: s === 1 ? 2147483648 : 6442450944, container: 'mkv',
        Stream: [
          pStream(1, { codec: s === 1 ? 'h264' : 'hevc', width: 1920, height: 1080, bitDepth: s === 1 ? 8 : 10, colorTrc: s === 1 ? 'bt709' : 'smpte2084' }),
          pStream(2, { codec: 'eac3', channels: 6, audioChannelLayout: '5.1(side)', language: 'English', default: true }),
          pStream(3, { codec: 'srt', language: 'English', key: '/library/streams/' + key }),
          pStream(3, { codec: 'srt', language: 'Greek' })
        ] }] }]
  };
}
function libItem(key) {
  const k = Number(key);
  if (k >= 8000000) return PLEX.mapItem(plexEpisode(k));
  const rec = byId.get(String(k - 7000000));
  return PLEX.mapItem(plexMovie(k, rec ? rec.title : 'Sandbox Movie'));
}
function libShow(key) {
  const rec = byId.get(String(Number(key) - 7000000));
  const leaves = [];
  for (const s of [1, 2]) for (let e = 1; e <= (s === 1 ? 8 : 6); e++) leaves.push(plexEpisode(8000000 + s * 100 + e));
  // allLeaves carries no Streams — strip them like Plex does.
  const bare = leaves.map((l) => ({ ...l, Media: l.Media.map((m) => ({ ...m, Part: m.Part.map(({ Stream, ...p }) => p) })) }));
  return PLEX.mapShow({ ratingKey: String(key), type: 'show', title: rec ? rec.title : 'Sandbox Show', year: 2020, librarySectionTitle: 'TV Shows', addedAt: 1730000000, viewedLeafCount: 6 }, bare);
}

function escapeXml(s) {
  return String(s).replace(/[<>&'"]/g, (c) => (
    { '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]
  ));
}

// ---------------------------------------------------------------------------
// Stubbed API
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Optional auth simulation (off by default, so every older test is unchanged).
//   GET /api/sandbox/auth?mode=on&plexAs=maria   turn login on; the fake Plex
//                                                approves as that account
//   GET /api/sandbox/auth?mode=off
// The fake Plex "authUrl" is just forwardUrl, i.e. it bounces straight back to
// the app exactly as app.plex.tv does after approval — which is the half of
// the phone flow the real sign-in loop lived in. Tokens are `sb:<username>`.
// ---------------------------------------------------------------------------
const SB_USERS = [
  { username: 'nick', role: 'admin', plex: true },
  { username: 'maria', role: 'user', plex: true },
  { username: 'kostas', role: 'user', plex: false }
];
const sbAuth = { on: false, plexAs: 'maria', pin: 4200, checks: 0 };
// "View as" tokens: sb:va:<user>:<admin>  (mirrors auth.makeActAsToken)
function sbViewer(req) {
  const va = /^Bearer\s+sb:va:([^:]+):(.+)$/i.exec(req?.headers?.authorization || '');
  if (va) { const u = SB_USERS.find((x) => x.username === va[1]); return u ? { ...u, actingAdmin: va[2] } : null; }
  const m = /^Bearer\s+sb:(.+)$/i.exec(req?.headers?.authorization || '');
  return m ? SB_USERS.find((u) => u.username === m[1]) || null : null;
}
const sbDeploy = { n: 0 };
const sbUsage = { on: true };
const sbSeen = { statusAuth: [], requestAuth: [] };
let sbPlexSyncs = 0;
const sbMoProbe = { on: false };
const MO_PROBE = String.raw`(function(){
  var Real = window.MutationObserver, stats = {};
  window.__mo = { stats: stats, reset: function(){ for (var k in stats) delete stats[k]; } };
  window.MutationObserver = function(cb){
    var st = (new Error().stack || '').split('\n').slice(1).map(function(l){ var m = l.match(/\/js\/([\w.-]+\.js)/); return m && m[1]; }).filter(Boolean)[0] || '?';
    return new Real(function(muts, o){
      var t = performance.now();
      try { return cb(muts, o); } finally {
        var s = stats[st] || (stats[st] = { calls: 0, ms: 0 });
        s.calls++; s.ms += performance.now() - t;
      }
    });
  };
  window.MutationObserver.prototype = Real.prototype;
})();`;
// Settings > Watchlist Requests, in the shape services/watchlist.js status() returns.
const sbWatch = { ok: true, enabled: false, everyMinutes: 5, last: null, error: null, people: [
  { id: 'u1', name: 'maria', account: 'maria', method: 'own', on: false, count: null, error: null, note: null },
  { id: 'u2', name: 'kostas.with.a.very.long.plex.username.that.never.ends', account: null, method: 'friend', on: false, count: null, error: null, note: null },
  { id: 'u3', name: 'Hidden ' + XSS, account: null, method: 'friend', on: false, count: null, error: null, note: null }
] };
// The real services/trakt.js, talking to a pretend Trakt. Nothing goes to trakt.tv.
const sbTrakt = { id: 'good-id', t: null, polls: 0 }; let sbWho = '';
function sbTraktOn() {
  if (sbTrakt.t) return sbTrakt.t;
  const p = homeRows()[0].items.slice(0, 3), many = (n, from) => Array.from({ length: n }, (_, i) => from + i);
  const t = sbTrakt.t = fakeTrakt({ watched: { movies: [...p.filter((c) => c.media === 'movie').map((c) => c.id), ...many(137, 9100000)], shows: [...p.filter((c) => c.media === 'tv').map((c) => c.id), ...many(41, 9200000)] } });
  t.sample = p.map((c) => c.title);
  return t;
}
Object.assign(traktNet, { clientId: () => sbTrakt.id, fetch: (u, o) => { const t = sbTraktOn(); if (String(u).endsWith('/device/token')) t.approve = ++sbTrakt.polls > (sbTrakt.hold || 2); return t.fetch(u, o); } });
async function sbTraktApi(pathname, body, req) {
  const me = sbViewer(req), name = me?.username || '', what = pathname.split('/')[4] || '', st = () => ({ signedIn: !!name, me: name, ...trakt.state(name) });
  if (me?.actingAdmin) return { __status: 403, error: 'Only ' + name + ' can use this.' };
  if (!what) return st();
  try {
    if (what === 'connect') { sbTrakt.polls = 0; return { ok: true, ...await trakt.begin(name) }; }
    if (what === 'check') return { ok: true, now: await trakt.check(name), ...trakt.state(name) };
    if (what === 'read') { await trakt.sync(name); return { ok: true, ...trakt.state(name) }; }
    if (what === 'disconnect') { await trakt.disconnect(name); return { ok: true, ...trakt.state(name) }; }
    return { ok: true, now: String(body.who || '').toLowerCase() === name.toLowerCase() ? await trakt.tell(name, body.media, body.id, body.on === true, body.all === true) : 'off' };
  } catch (e) { return { error: e.message }; }
}
function sbApi(pathname, url, body, req) {
  sbWho = sbAuth.on ? sbViewer(req)?.username || '' : '';
  if (pathname === '/api/sandbox/trakt') { const q = url.searchParams, t = sbTraktOn(); if (q.has('down')) t.down = q.get('down') === '1'; if (q.has('deny')) t.deny = q.get('deny') === '1'; if (q.has('hold')) sbTrakt.hold = Number(q.get('hold')); if (q.has('id')) sbTrakt.id = q.get('id'); if (q.has('lose')) { t.keys.clear(); t.renewals.clear(); } return { sample: t.sample, plays: t.history.length, last: t.history.slice(-3), log: t.log.slice(-12).map(({ path, body }) => ({ path, body: /oauth/.test(path) ? undefined : body })) }; }
  if (/^\/api\/mine\/trakt(\/|$)/.test(pathname)) return sbTraktApi(pathname, body || {}, req);
  if (pathname === '/api/sandbox/deploy') { sbDeploy.n++; return { deploy: sbDeploy.n }; }
  if (pathname === '/api/sandbox/moprobe') { sbMoProbe.on = url.searchParams.get('on') === '1'; return { on: sbMoProbe.on }; }
  if (pathname === '/api/sandbox/seen') return sbSeen;
  if (/^\/api\/(library|mine)\//.test(pathname)) return sbLibrary(pathname, url, body) || { error: 'not found' };
  // Audit S4: what the browser marks its own requests as (Sec-Fetch-Site).
  if (pathname === '/api/sandbox/echo') return { method: req?.method, site: req?.headers?.['sec-fetch-site'] || null };
  if (pathname === '/api/discover/media-status') sbSeen.statusAuth.push(req?.headers?.authorization || '');
  if (pathname === '/api/request') sbSeen.requestAuth.push(req?.headers?.authorization || '');
  if (pathname === '/api/sandbox/auth') {
    if (url.searchParams.has('mode')) sbAuth.on = url.searchParams.get('mode') === 'on';
    if (url.searchParams.get('plexAs')) sbAuth.plexAs = url.searchParams.get('plexAs');
    return { ...sbAuth };
  }
  if (!sbAuth.on) return undefined;
  const me = sbViewer(req);
  const pub = (u) => ({ username: u.username, name: u.username, role: u.role, ...(u.actingAdmin ? { actingAdmin: u.actingAdmin } : {}) });
  if (pathname === '/api/auth/act-as') {
    if (!me || me.role !== 'admin' || me.actingAdmin) return { __status: 403, ok: false, error: 'Admin only' };
    const t = SB_USERS.find((x) => x.username.toLowerCase() === String(body?.username || '').toLowerCase());
    if (!t) return { ok: false, error: 'No such account.' };
    if (t.role === 'admin') return { ok: false, error: 'That account is an admin.' };
    if (body?.stay === true) return { ok: true, token: `sb:${t.username}`, user: pub(t) };
    return { ok: true, token: `sb:va:${t.username}:${me.username}`, user: { ...pub(t), actingAdmin: me.username } };
  }
  if (pathname === '/api/public/bootstrap') {
    return { auth: { enabled: true, hasAdmin: true, plexLogin: true, approvals: false }, me: me ? { ok: true, user: pub(me) } : { ok: false }, health: { configured: true }, isAdmin: me?.role === 'admin', ui: { titlePage: sbTitlePage, homePage: sbHomePage } };
  }
  if (pathname === '/api/auth/status') return { enabled: true, hasAdmin: true, plexLogin: true, approvals: false };
  if (pathname === '/api/auth/me') return me ? { ok: true, user: pub(me) } : { ok: false };
  if (pathname === '/api/auth/profiles') {
    const vis = !me ? [] : me.role === 'admin' ? SB_USERS : [me];
    return { ok: true, profiles: vis.map((u) => ({ id: u.username, name: u.username, thumb: '', isAccount: true, plex: u.plex, role: u.role })) };
  }
  if (pathname === '/api/auth/plex/pin') {
    const id = ++sbAuth.pin, state = 'st' + id;
    const f = new URL(body?.forwardUrl || `http://127.0.0.1:${PORT}/`);
    f.searchParams.set('plexpin', String(id)); f.searchParams.set('plexstate', state);
    return { ok: true, id, code: 'sandbox', state, authUrl: f.toString() };
  }
  if (pathname.startsWith('/api/auth/plex/check/')) {
    sbAuth.checks++;
    const id = pathname.split('/').pop();
    if (url.searchParams.get('state') !== 'st' + id) return { __status: 403, ok: false, error: 'Sign-in link is not valid — start again.' };
    const u = SB_USERS.find((x) => x.username === sbAuth.plexAs) || SB_USERS[1];
    return { ok: true, pending: false, token: 'sb:' + u.username, user: { username: u.username, role: u.role } };
  }
  if (pathname === '/api/settings/users' && me?.role !== 'admin') return { error: 'admin access required' };
  // Settings → Users (audit S6): one Plex-imported account without a password,
  // and one whose Plex friendly name carries markup.
  if (pathname === '/api/auth/users') {
    if (me?.role !== 'admin') return { __status: 403, ok: false, error: 'Admin only' };
    return { ok: true, enabled: true, approvals: false, users: [
      { username: 'nick', role: 'admin', plex: true, thumb: '', rid: 1, password: true },
      { username: 'maria', role: 'user', plex: true, thumb: '', rid: 2, password: false },
      { username: 'kostas', role: 'user', plex: false, thumb: '', rid: 3, password: false },
      { username: XSS, role: 'user', plex: false, thumb: '', rid: 4, password: true }
    ] };
  }
  return undefined;
}

function sbCollection(col, parts) {
  const owned = parts.filter((p) => p.inLibrary).length, pending = parts.filter((p) => p.isPending).length;
  return { ...col, parts, total: parts.length, owned, pending, missing: parts.length - owned, unrequested: parts.length - owned - pending, totalRevenue: 2.39e9, formattedRevenue: '$2.39B' };
}
// Same shape as server/routes/discover.js GET /:media/:id, from real TMDB data.
// Nothing is asked of Plex, Radarr or Sonarr: odd ids are 'in the library'.
const SB_LOGOS = { netflix: '/gkBLKY6aHLKHmlyUlZW21l6hW4X.png', disney: '/iLCmLLMD70OxdD9URgc9pHUpwV.png' };
async function realDetail(media, id) {
  const d = await realTmdb.details(media, id, media === 'tv' ? 'aggregate_credits' : ''), img = realTmdb.img, own = Number(id) % 2 === 1;
  const mini = (c) => ({ id: c.id, media, title: c.title || c.name, year: (c.release_date || c.first_air_date || '').slice(0, 4), overview: c.overview, poster: img(c.poster_path), backdrop: img(c.backdrop_path, 'w1280'), rating: c.vote_average });
  const net = d.networks?.[0], prov = d['watch/providers']?.results?.US?.flatrate?.[0];
  const trailer = (d.videos?.results || []).find((v) => v.site === 'YouTube' && v.type === 'Trailer');
  return {
    id: d.id, media, title: d.title || d.name, tagline: d.tagline, year: (d.release_date || d.first_air_date || '').slice(0, 4), overview: d.overview,
    genres: d.genres.map((g) => g.name), runtime: d.runtime, rating: d.vote_average, imdbUrl: d.external_ids?.imdb_id ? `https://www.imdb.com/title/${d.external_ids.imdb_id}/` : null,
    poster: img(d.poster_path), backdrop: img(d.backdrop_path, 'original'), trailerKey: trailer?.key || null, inLibrary: own, isRequested: false,
    plexUrl: own ? 'https://app.plex.tv/desktop' : null, libraryKey: own ? '7000001' : null, arrUrl: own ? 'http://127.0.0.1:7878/x' : null, arrKind: own ? (media === 'tv' ? 'sonarr' : 'radarr') : null,
    status: d.status, releaseDate: d.release_date || d.first_air_date, revenue: d.revenue, revenueRank: media === 'movie' ? await allTimeRank(d.external_ids?.imdb_id, d.revenue) : null, weekendRank: media === 'movie' ? await sbWeekend().then((w) => { const hit = w.items.find((c) => String(c.id) === String(d.id)); return hit ? { rank: hit.rank, area: w.area } : null; }) : null, budget: d.budget, originalLanguage: d.original_language, spokenLanguages: d.spoken_languages,
    productionCountries: d.production_countries, productionCompanies: d.production_companies.map((c) => ({ id: c.id, name: c.name, logo: img(c.logo_path, 'w185') })),
    streamRanks: (await titleRanks(media, id)).map((r) => ({ ...r, logo: SB_LOGOS[r.key] ? img(SB_LOGOS[r.key], 'original') : null })),
    seriesStatus: media === 'tv' ? (/end|cancel/i.test(d.status) ? 'ended' : 'continuing') : null, episodesTotal: d.number_of_episodes || null, episodesOwned: own ? 9 : null, episodePercent: own ? 47 : null,
    streamingService: net ? { key: 'network', name: net.name, logo: img(net.logo_path, 'w185') } : prov ? { key: 'x', name: prov.provider_name, logo: img(prov.logo_path, 'w185') } : null,
    seasons: (d.seasons || []).map((s) => ({ season_number: s.season_number, name: s.name, episode_count: s.episode_count, air_date: s.air_date || '' })),
    collection: d.belongs_to_collection ? { id: d.belongs_to_collection.id, name: d.belongs_to_collection.name, backdrop: img(d.belongs_to_collection.backdrop_path, 'original') } : null,
    cast: d.credits.cast.slice(0, 16).map((c) => ({ id: c.id, name: c.name, character: c.character, photo: img(c.profile_path, 'w185') })),
    makers: pickMakers({ ...d, series_directors: seriesDirectors(d.aggregate_credits) }, media, { img }),
    recommendations: d.recommendations.results.map(mini), similar: []
  };
}
async function realCollection(id) {
  const c = await realTmdb.collection(id), img = realTmdb.img;
  const parts = [...c.parts].sort((a, b) => (a.release_date || '9999').localeCompare(b.release_date || '9999')).map((p, i) => ({ id: p.id, media: 'movie', title: p.title, year: (p.release_date || '').slice(0, 4), poster: img(p.poster_path), backdrop: img(p.backdrop_path, 'original'), rating: p.vote_average, inLibrary: i % 2 === 0, isPending: sbAsked.has(String(p.id)) }));
  return sbCollection({ id: c.id, name: c.name, overview: c.overview, poster: img(c.poster_path), backdrop: img(c.backdrop_path, 'original') }, parts);
}

// Home as blocks: length, reasons, today's ten.
const more = (i) => ({ ...i, minutes: i.media === 'movie' ? 88 + (Number(i.id) * 7) % 80 : undefined, seasons: i.media === 'tv' ? 1 + Number(i.id) % 4 : undefined, episodes: i.media === 'tv' ? 6 + (Number(i.id) % 4) * 9 : undefined, genre: i.media === 'tv' ? 'Drama' : 'Thriller' });
const dated = (c, i) => (i % 5 === 3 && sbSoon.length ? more(sbSoon[(i * 3 + (i % 10 === 8 ? 0 : 1)) % sbSoon.length]) : i % 5 === 3 ? { ...c, ...(i % 10 === 8 ? { rating: undefined, imdbRating: undefined } : {}), date: new Date(Date.now() + (i % 10 === 8 ? 75 : -20) * 86400000).toISOString().slice(0, 10) } : c);
const byName = new Map(), nameIt = (i) => byName.set(`${i.media}:${i.id}`, i);
allItems.forEach(nameIt);
let sbChart = null, sbDeck = null, sbSoon = [], sbBox = null;
// The real weekend chart, read once.
const sbWeekend = () => (sbBox ||= topWeekend().then((bo) => ({ source: bo.source, area: bo.area, asked: bo.asked, days: bo.days, items: weekendView(bo) })).catch((e) => { sbBox = null; console.log('[box]', e.message); return { error: e.message, items: [] }; }));
if (REAL_ART) {
  // Real new and coming titles, in turn.
  const on = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10), get = (a, b) => realTmdb.discover('movie', { sort_by: 'popularity.desc', with_original_language: 'en', 'primary_release_date.gte': on(a), 'primary_release_date.lte': on(b) }).then((x) => x.results.filter((c) => c.backdrop_path && c.poster_path).slice(4, 14)).catch(() => []);
  const [soon, fresh] = await Promise.all([get(5, 150), get(-55, -5)]);
  sbSoon = soon.flatMap((c, i) => [c, fresh[i]]).filter(Boolean).map((c) => { const it = makeItem(c.title, c.release_date.slice(0, 4), null, Math.round(c.vote_average * 10) / 10 || null, 'movie'); return Object.assign(it, { date: c.release_date, overview: c.overview, poster: realTmdb.img(c.poster_path, 'w500'), backdrop: realTmdb.img(c.backdrop_path, 'w1280') }, c.release_date > on(0) ? { rating: undefined } : {}); });
} const sbWant = new Map(), sbHide = (c) => sbNo.has(`${c.media}:${c.id}`) || sbSaw.has(`${c.media}:${c.id}`) || trakt.seenOn(sbWho).has(`${c.media}:${c.id}`);
function homeRows() {
  const turn = (a, b) => (a || []).flatMap((x, i) => [x, (b || [])[i]]).filter(Boolean);
  const pool = [...new Map((USE_FIXTURES ? rows.slice(2).flatMap((r) => r.items) : [...turn(rows[4]?.items, rows[5]?.items), ...turn(rows[2]?.items, rows[3]?.items)]).map((i) => [`${i.media}:${i.id}`, i])).values()].map(more), mixed = pool;
  const about = allItems.filter((i) => i.media === 'tv').slice(-3).concat(allItems.filter((i) => i.media === 'movie').slice(-2));
  const take = (a, b) => mixed.slice(a, b), now = Date.now() / 1000;
  return [
    { title: 'Picked for you', kind: 'picked', items: take(0, 20).map((c, i) => ({ ...dated(c, i), why: 'Because you watched ' + about[i % 5].title })) },
    { title: 'Ready to watch', kind: 'ready', items: take(20, 40), more: take(40, 52) },
    ...about.map((a, i) => ({ title: (i === 4 ? 'Because you requested ' : 'Because you watched ') + a.title, kind: 'because', items: take(52 + i * 9, 61 + i * 9).concat(take(i, i + 3)).map((c, n) => dated(c, n + 6)), about: { media: a.media, id: a.id, title: a.title, backdrop: a.backdrop, via: i === 4 ? 'request' : undefined, plays: a.media === 'tv' ? 10 : 1, last: now - (i + 2) * 86400 * 3 } }))
  ].map((r) => ({ ...r, items: r.items.filter((c) => !sbHide(c)), ...(r.more ? { more: r.more.filter((c) => !sbHide(c)) } : {}) }));
}

function api(pathname, url, body, req) {
  if (pathname === '/api/discover/deck') {
    if (sbHome === 'nobody') return { items: [], said: {}, wanted: [] };
    sbDeck ||= { items: allItems.filter((_, i) => i % 9 === 4).slice(0, 10).map(more), said: {} };
    if (req.method === 'POST') {
      const k = `${body.media}:${body.id}`, had = sbDeck.said[k];
      if (sbHome === 'broken') return { error: 'Could not save it' };
      if (had) ({ want: sbWant, seen: sbSaw, no: sbNo })[had].delete(k);
      delete sbDeck.said[k];
      if (body.say) { sbDeck.said[k] = body.say; body.say === 'want' ? sbWant.set(k, byName.get(k)) : (body.say === 'seen' ? sbSaw : sbNo).add(k); }
      return { ok: true, said: sbDeck.said, wanted: [...sbWant.values()].reverse() };
    }
    return { ...sbDeck, wanted: [...sbWant.values()].reverse() };
  }
  const sb = sbApi(pathname, url, body, req);
  if (sb !== undefined) return sb;
  // Auth is reported as disabled so ensureAuth() short-circuits and the app
  // paints the real home view instead of the login overlay.
  if (pathname === '/api/public/bootstrap') {
    return {
      auth: { enabled: false },
      me: { ok: true, user: { username: 'Sandbox', name: 'Sandbox', role: 'admin' } },
      health: { configured: true },
      isAdmin: true,
      ui: { titlePage: sbTitlePage, homePage: sbHomePage }
    };
  }
  // login-enhance.js's getMe() returns r.user and app.js reads .username off it.
  if (pathname === '/api/auth/me') return { ok: true, user: { username: 'Sandbox', name: 'Sandbox', role: 'admin' } };
  if (pathname === '/api/auth/profiles') return { profiles: [{ id: 'Sandbox', name: 'Sandbox', username: 'Sandbox', role: 'admin' }] };
  // System Info › host dashboard + "What's using CPU & RAM".
  //   ?usage=off on the page URL is not needed: GET /api/sandbox/usage?mode=off
  //   makes /usage answer "not connected" (no Docker access).
  if (pathname === '/api/sandbox/usage') { sbUsage.on = url.searchParams.get('mode') !== 'off'; return { ...sbUsage }; }
  if (pathname === '/api/health-detail/system') {
    return {
      device: { model: 'Sandbox NAS', hostname: 'sandbox', osName: 'DSM 7.2', kernel: '5.10', arch: 'x64', uptimeText: '3d 4h' },
      cpu: { temperature: 59, maxTemperature: 93, tempSource: 'sensor', usagePercent: 6.8, model: '12th Gen Intel(R) Core(TM) i7-12700', cores: 20, loadAvg: [1.71, 4.27, 3.9] },
      ram: { usedPercent: 41, availableText: '37.6 GB', usedText: '26.4 GB', totalText: '64 GB' },
      disks: [{ mount: '/', availableText: '578 GB', totalText: '905.25 GB', usedText: '327.25 GB', usedPercent: 36, filesystem: '/dev/mapper/cachedev_0' }, { mount: '/config (Storage Pool)', availableText: '578 GB', totalText: '905.25 GB', usedText: '327.25 GB', usedPercent: 36, filesystem: '/dev/mapper/cachedev_0' }, { mount: '/volume1', availableText: '4 TB', totalText: '16 TB', usedText: '12 TB', usedPercent: 75, filesystem: 'btrfs' }],
      process: { version: 'v24', uptimeText: '2h', memory: { rss: '120 MB', heapUsed: '40 MB', heapTotal: '60 MB' }, pid: 1 }
    };
  }
  if (pathname === '/api/health-detail') return { checks: [['TMDB', 'ok', 'Connected'], ['Plex', 'ok', 'Sandbox Plex'], ['Tautulli', 'ok', 'Connected'], ['Radarr', 'ok', 'v5.14'], ['Sonarr', 'bad', 'connect ECONNREFUSED ' + XSS], ['SABnzbd', 'ok', 'Idle'], ['Gluetun', 'off', 'Not configured'], ['AI', 'ok', 'llama']].map(([name, state, detail]) => ({ name, state, detail })), summary: { ok: 6, bad: 1, off: 1 } };
  if (pathname === '/api/health-detail/usage') {
    if (!sbUsage.on) return { ok: false, reason: 'not-connected' };
    const GB = 1024 ** 3, MB = 1024 ** 2;
    const mk = (name, image, cpuPercent, memBytes, extra = {}) => ({ name, image, cpuPercent, cpuCores: +(cpuPercent / 5).toFixed(2), memBytes, memText: memBytes >= GB ? (memBytes / GB).toFixed(2) + ' GB' : Math.round(memBytes / MB) + ' MB', ...extra });
    const items = [
      mk('llama', 'ghcr.io/ggml-org/llama.cpp:server', 20, 8 * GB),
      mk('plex', 'plexinc/pms-docker', 2.5, 800 * MB),
      mk('sonarr', 'lscr.io/linuxserver/sonarr', 0.4, 310 * MB),
      mk('radarr', 'lscr.io/linuxserver/radarr', 0.3, 420 * MB),
      mk('nickseer', 'nickseer-nickseer', 0.1, 120 * MB),
      mk('a-very-long-container-name-that-should-be-cut-off-with-dots', 'registry.example/some/very/long/image/path:latest', 1.2, 2.5 * GB),
      mk(XSS, XSS, 0, 5 * MB),
      mk('broken', 'x', 0, 0, { failed: true, memText: '—' })
    ];
    return { ok: true, at: Date.now(), count: items.length, items };
  }
  // Plex card on Info (S18): the first "Sync now" starts a scan, the next one
  // within the cooldown gets the server's "recently scanned" reply.
  if (pathname === '/api/status/plex') return { server: 'Sandbox Plex', scannedAt: Date.now() - 60000, sections: [{ title: 'Movies', type: 'movie', total: 120, matched: 118, percent: 98 }, { title: 'TV Shows', type: 'show', total: 40, episodes: 1650, matched: 39, percent: 97 }] };
  if (pathname === '/api/status/plex/sync') {
    sbPlexSyncs = (sbPlexSyncs || 0) + 1;
    return sbPlexSyncs === 1 ? { ok: true, triggered: ['Movies', 'TV Shows'], detail: null }
      : { ok: true, recent: true, retryInSec: 110, message: 'Plex was asked to scan moments ago — it is still working. You can start another in 2 min.' };
  }
  // Request counter, to prove prefetch + click share ONE detail request.
  if (pathname === '/api/sandbox/hits') return apiHits;
  // ?home=cold on /api/sandbox/home: a person who has not watched anything yet.
  if (pathname === '/api/sandbox/home') { sbHome = url.searchParams.get('mode') || ''; return { mode: sbHome }; }
  if (pathname === '/api/discover/home') {
    if (sbHome === 'cold' && !sbLikes.length) return { rows: [], cold: true, picks: 'ask' };
    if (sbHome && !['cold', 'broken'].includes(sbHome)) return { rows: [], cold: true, reason: sbHome === 'nobody' ? 'nobody' : undefined };
    return { cold: false, picks: sbLikes.length ? 'change' : undefined, rows: homeRows() };
  }
  if (pathname === '/api/discover/rows') return { rows: rows.slice(0, 2).map((r, i) => ({ ...r, title: ['Trending Movies', 'Trending Series'][i], ...(REAL_ART ? {} : { items: allItems.filter((x) => x.media === ['movie', 'tv'][i]).slice(0, 20) }) })) };
  if (pathname === '/api/discover/likes') {
    if (req.method !== 'POST') return { picked: sbLikes, titles: rows.slice(0, 4).flatMap((r) => r.items.slice(0, 10)).map((i) => ({ media: i.media, id: i.id, title: i.title, year: i.year, poster: i.poster })) };
    if (body.later) sbHome = ''; else sbLikes = body.titles;
    return { ok: true };
  }
  if (pathname === '/api/discover/not-interested') {
    if (req.method !== 'POST') return { titles: [...sbNo], seen: [...sbSaw] };
    (body.kind === 'seen' ? sbSaw : sbNo)[body.on === false ? 'delete' : 'add'](`${body.media}:${body.id}`);
    return { ok: true };
  }
  // renderCategory() reads trend.movies / trend.tv, and the IMDb rail is a
  // Top *250* — the Movies/TV tabs are far heavier than Home, which is where
  // Nick reports the page seizing up. Match that shape.
  if (pathname === '/api/discover/trending' && REAL_ART && realTmdb) {
    const G = [28, 35, 18, 27, 878, 53, 16, 10749];
    const film = allItems.slice(0, 40).map((x) => ({ genre_ids: [G[x.id % 8], G[(x.id >> 3) % 8]], ...x }));
    return (sbTvNow ||= realTmdb.trending('tv', 'week')).catch(() => ({ results: [] })).then((tv) => ({ movies: film, tv: tv.results.map((c) => ({ id: c.id, media: 'tv', title: c.name, year: String(c.first_air_date || '').slice(0, 4), overview: c.overview, poster: realTmdb.img(c.poster_path), backdrop: realTmdb.img(c.backdrop_path, 'w1280'), rating: c.vote_average, genre_ids: c.genre_ids })), items: film }));
  }
  if (pathname === '/api/discover/trending') {
    { const G = [28, 35, 18, 27, 878, 53, 16, 10749], w = (l) => l.map((x) => ({ genre_ids: [G[x.id % 8], G[(x.id >> 3) % 8]], ...x })); return { movies: w(allItems.slice(0, 40)), tv: w(allItems.slice(40, 80)), items: w(allItems.slice(0, 40)) }; }
  }
  // The Movies page, through the real browse.js with a made-up person.
  if (pathname.startsWith('/api/discover/movies/')) {
    const me = { mixed: false, owned: (c) => Number(c.id) % 3 === 0, seenIt: (c) => Number(c.id) % 4 === 0, finished: (c) => Number(c.id) % 4 === 0, entryOf: () => null, visible: () => true, map: Object.fromEntries(allItems.filter((x) => x.media === 'movie' && Number(x.id) % 3 === 0).map((x) => ['movie:' + x.id, { ratingKey: x.id, title: x.title, year: x.year, genres: ['Action'], score: 7 }])) };
    const what = pathname.split('/').pop(), films = allItems.filter((x) => x.media === 'movie'), fail = (e) => ({ error: e.message, items: [] });
    if (sbHome === 'fail') return { error: 'TMDB does not answer', items: [], tiles: [], all: [] };
    if (REAL_ART && realTmdb) return import('../../server/services/browse.js').then(async (b) => (what === 'genres' ? b.genres() : what === 'browse' ? b.movies('', Object.fromEntries(url.searchParams), me)
      : { source: 'imdb-list', ...(await b.top('', (await (sbChart ||= realTmdb.imdbTop('movie', 250))).items.map((c, i) => ({ rank: i + 1, id: c.id, media: 'movie', title: c.title, year: String(c.release_date || '').slice(0, 4), poster: realTmdb.img(c.poster_path), backdrop: realTmdb.img(c.backdrop_path, 'w1280'), overview: c.overview, rating: c.vote_average, imdbRating: Math.round((9.3 - i * 0.005) * 10) / 10 })), me)) })).catch(fail);
    if (what === 'genres') return { tiles: ['Action', 'Comedy', 'Thriller', 'Drama'].map((name, i) => ({ id: [28, 35, 53, 18][i], name, backdrop: films[i].backdrop })), all: [{ id: 28, name: 'Action' }, { id: 35, name: 'Comedy' }] };
    if (what === 'browse') { const at = (Number(url.searchParams.get('page')) || 1) - 1, own = url.searchParams.get('show') === 'own', l = films.map((x) => ({ ...x, inLibrary: Number(x.id) % 3 === 0 })).filter((x) => !own || x.inLibrary); return { items: l.slice(at * 36, at * 36 + 36), total: l.length, next: (at + 1) * 36 < l.length ? at + 2 : null }; }
    const l = films.slice(0, 250).map((x, i) => ({ ...x, rank: i + 1, inLibrary: me.owned(x), seen: me.finished(x), minutes: 100 + i })); return { source: 'imdb-list', items: l, have: l.filter((x) => x.inLibrary).length, seen: l.filter((x) => x.seen).length };
  }
  // The TV page: the real browse.js too, with made-up seasons on the shelf.
  if (pathname.startsWith('/api/discover/shows/')) {
    const mine = (c) => Number(c.id) % 3 === 0, me = { mixed: false, owned: mine, seenIt: (c) => Number(c.id) % 4 === 0, finished: (c) => Number(c.id) % 4 === 0, entryOf: () => null, visible: () => true, map: {} };
    const what = pathname.split('/').pop(), list = allItems.filter((x) => x.media === 'tv'), fail = (e) => ({ error: e.message });
    if (sbHome === 'fail') return { error: 'TMDB does not answer', ...(what === 'seasons' ? {} : { items: [], tiles: [], all: [] }) };
    const HELD = { 1399: '1234567', 1396: '1235', 66732: '123', 2316: '12456789', 1668: '3456', 82856: '12', 94997: '1', 60059: '123456', 87108: '1', 71446: '1245', 1402: '1234567', 100088: '1' };
    if (REAL_ART && realTmdb) return import('../../server/services/browse.js').then(async (b) => {
      if (what === 'genres') return b.genres(false, 'tv');
      if (what === 'browse') return b.shows('', Object.fromEntries(url.searchParams), { ...me, map: Object.fromEntries(Object.keys(HELD).map((id) => ['tv:' + id, { ratingKey: id, type: 'show', title: 'Show ' + id, genres: ['Drama'], score: 8 }])) });
      if (what === 'top') return { source: 'acclaimed-tv', ...(await b.top('', (await (sbTvChart ||= realTmdb.imdbTop('tv', 250))).items.map((c, i) => ({ rank: i + 1, id: c.id, media: 'tv', title: c.name, year: String(c.first_air_date || '').slice(0, 4), poster: realTmdb.img(c.poster_path), backdrop: realTmdb.img(c.backdrop_path, 'w1280'), overview: c.overview, rating: c.vote_average, imdbRating: Math.round((9.4 - i * 0.005) * 10) / 10 })), me, 'tv')) };
      if (what === 'ready') return sbReady(b, HELD, { ...me, user: url.searchParams.get('userId') || '' });
      const plex = (await import('../../server/services/plex.js')).default, arr = (await import('../../server/services/arr.js')).default;
      plex.allSeasons = async () => Object.fromEntries(Object.entries(HELD).map(([id, l]) => [id, Object.fromEntries([...l].map((n) => [n, 1]))])); plex.seasonCounts = async (id) => Object.fromEntries([...HELD[id]].map((n) => [n, 6])); arr.seasonCatalog = async () => null;
      return b.seasons('', { ...me, map: Object.fromEntries(Object.keys(HELD).map((id) => ['tv:' + id, { ratingKey: id, type: 'show', title: 'Show ' + id }])) });
    }).catch(fail);
    if (what === 'genres') return { tiles: ['Action and adventure', 'Comedy', 'Crime', 'Drama'].map((name, i) => ({ id: [10759, 35, 80, 18][i], name, backdrop: list[i].backdrop })), all: [] };
    if (what === 'browse') { const at = (Number(url.searchParams.get('page')) || 1) - 1, own = url.searchParams.get('show') === 'own', l = list.map((x) => ({ ...x, inLibrary: mine(x) })).filter((x) => !own || x.inLibrary); return { items: l.slice(at * 36, at * 36 + 36), total: l.length, next: (at + 1) * 36 < l.length ? at + 2 : null }; }
    if (what === 'top') { const l = list.slice(0, 250).map((x, i) => ({ ...x, rank: i + 1, inLibrary: mine(x), seen: me.finished(x), seasonCount: 1 + i % 9 })); return { source: 'imdb-list', items: l, have: l.filter((x) => x.inLibrary).length, seen: l.filter((x) => x.seen).length }; }
    const part = (states) => [...states].map((s, i) => ({ n: i + 1, poster: '', state: { o: 'own', m: 'miss', a: 'asked' }[s] }));
    if (what === 'ready') return sbHome === 'nobody' ? { nobody: true, items: [], done: 0 } : sbHome === 'empty' ? { items: [], done: 12 } : { done: 4, items: ['ssn', 'spn', 'nn', 'ssssssssspnn', 'p', 'n', 'sn'].map((s, i) => ({ ...list[i], inLibrary: true, started: /[sp]/.test(s), last: 9 - i, left: 8 * s.replace(/s/g, '').length, link: 'https://app.plex.tv/desktop/', next: { season: s.search(/[pn]/) + 1, episode: 1 }, seasons: [...s].map((x, j) => ({ n: j + 1, of: 8, seen: { s: 8, p: 3, n: 0 }[x], poster: '', link: 'https://app.plex.tv/desktop/', state: { s: 'seen', p: 'part', n: 'new' }[x] })) })) };
    if (sbHome === 'empty') return { items: [], asked: [], complete: 0, unread: 0 };
    return { items: ['oomo', 'oom', 'omm', 'oooooooommmmo', 'om', 'ommmm', 'ooma'].map((s, i) => ({ ...list[i], over: i % 2 === 0, mine: i < 3, seasons: part(s) })), asked: [{ ...list[8], over: false, mine: false, seasons: part('ooa') }], complete: 31, unread: 0 };
  }
  if (pathname === '/api/discover/imdb-top') {
    const pool = [];
    while (pool.length < 250) pool.push(...allItems);
    return { items: pool.slice(0, 250) };
  }
  // Every third film is missing, one of those already asked for.
  if (pathname === '/api/discover/boxoffice/alltime') return allTimeTop().then((t) => ({ ...t, films: t.films.map((f) => ({ ...f, inLibrary: Number(f.id) % 3 === 0, isRequested: Number(f.id) % 6 === 1 })) })).catch((e) => ({ error: e.message, films: [] }));
  if (pathname === '/api/discover/boxoffice') return sbWeekend();
  // The real route returns a bare array of mini items, filtered by the query.
  if (pathname === '/api/discover/search') {
    const q = (url.searchParams.get('q') || '').toLowerCase();
    const hits = allItems.filter((it) => (it.title || '').toLowerCase().includes(q)).slice(0, 20);
    // A title TMDB has no poster for, so the no-artwork card is visible.
    if (q.length >= 2 && 'gemini'.includes(q)) hits.splice(1, 0, { id: 990001, media: 'movie', title: 'Gemini', year: '2022', poster: null, backdrop: null, rating: 7.7 });
    if (url.searchParams.get('people') !== '1') return hits;
    const folk = [{ id: 501, name: 'Greta Sandbox', department: 'Directing', photo: null, knownFor: ['Dune'] }, { id: 502, name: 'Tom Sandbox', department: 'Acting', photo: null, knownFor: [] }, { id: 503, name: 'Sandbox ' + XSS, department: 'Acting', photo: null, knownFor: [] }];
    return { titles: hits, people: folk.filter((p) => p.name.toLowerCase().includes(q)) };
  }

  // Phone slideshow: real pictures with --real-art, else none (the normal poster).
  if (pathname === '/api/discover/hero-art') return (async () => {
    const art = {};
    const logos = url.searchParams.get('logos') === '1';
    if (realTmdb) await Promise.all(String(url.searchParams.get('ids') || '').split(',').map(async (k) => {
      const it = byId.get(k.split(':')[1]), hit = it && ((await realTmdb.search(it.title, k.split(':')[0]).catch(() => ({}))).results || [])[0];
      const d = hit && await realTmdb.images(k.split(':')[0], hit.id).catch(() => null), p = d?.posters?.find((x) => !x.iso_639_1 && x.vote_count >= 1), l = d?.logos?.find((x) => x.iso_639_1 === 'en' && x.file_path.endsWith('.png'));
      if (p || (logos && l)) art[k] = { poster: p ? realTmdb.img(p.file_path, 'original') : null, logo: l ? realTmdb.img(l.file_path) : null, ratio: l ? l.aspect_ratio : null };
    }));
    return { art };
  })();

  if (pathname === '/api/discover/media-status') {
    const statuses = {};
    for (const it of body?.items || []) {
      // Roughly a third in library, a sixth requested.
      const key = (it.media === 'tv' ? 'tv:' : 'movie:') + it.id;
      if (it.id % 3 === 0) statuses[key] = statuses[it.id] = { status: 'in_library', label: 'In library' };
      else if (it.id % 6 === 1) statuses[key] = statuses[it.id] = { status: 'requested', label: 'Requested' };
    }
    return { statuses, keyed: true };
  }

  if (pathname === '/api/discover/imdb-ratings') {
    const ratings = {}, urls = {};
    for (const it of body?.items || []) {
      const rec = byId.get(String(it.id));
      for (const k of [String(it.id), (it.media === 'tv' ? 'tv:' : 'movie:') + it.id]) {
        ratings[k] = rec ? rec.imdbRating : null;
        if (rec && rec.imdbRating != null) urls[k] = rec.imdbUrl;
      }
    }
    return { ratings, urls, keyed: true };
  }

  // Quick picks and "ask in your own words". "nothing", "broken" and "vague" in the
  // question show the other states.
  if (pathname === '/api/discover/pick' || pathname === '/api/discover/ask') {
    const q = String(body?.q || ''), kind = url.searchParams.get('kind');
    const reasons = ['Comedy · 1 h 42 min', 'Because you watched Severance · 1 h 54 min', 'Comedy, crime · 1 h 38 min', 'War, which you rarely watch · 2 h 4 min'];
    const items = allItems.slice(30, kind === 'surprise' ? 36 : 54).map((it) => ({ ...it, inLibrary: it.id % 3 === 0, why: it.media === 'tv' ? 'Drama, crime · 52 min an episode' : reasons[it.id % 4] }));
    if (kind) return { items, history: true };
    const later = (o) => new Promise((r) => setTimeout(r, Number(process.argv.find((a) => a.startsWith('--ask-delay='))?.split('=')[1] || 600), o));
    if (q.includes('broken')) return later({ items: [], filters: [], spec: {}, by: 'words', failed: true, understood: false });
    if (q.includes('vague')) return later({ items: [], filters: [], spec: {}, by: 'ai', ask: 'A movie or a series?', understood: false });
    const spec = body?.spec || { media: 'movie', genres: ['comedy'], without: [], people: [], like: [], titles: [], words: [], maxMin: 120, library: true };
    const filters = [spec.media && { id: 'media', label: 'Movies' }, ...spec.genres.map((g) => ({ id: 'genres:' + g, label: 'Comedy' })), spec.maxMin && { id: 'maxMin', label: 'Up to 2 h' }, spec.library && { id: 'library', label: 'In your library' }].filter(Boolean);
    return later({ items: q.includes('nothing') ? [] : items, filters, spec, by: 'ai', understood: true, hiddenSeen: 3 });
  }

  // Two-phase AI Suggestions: rule-based + pending for the first AI_PENDING_MS
  // after the first request, then the "AI-ranked" list (reversed, with reasons)
  // so the swap is visible. ?reset=1 restarts the clock.
  if (pathname === '/api/discover/ai-suggest') {
    if (url.searchParams.get('reset') === '1') aiFirstSeen = 0;
    if (!aiFirstSeen) aiFirstSeen = Date.now();
    const pending = Date.now() - aiFirstSeen < AI_PENDING_MS;
    const base = allItems.slice(0, 24);
    const items = pending ? base : base.slice().reverse().map((it) => ({ ...it, why: AI_REASONS[it.id % 4] }));
    return { source: pending ? 'rules' : 'ai', days: 60, basedOn: ['Dune', 'Severance'], items, pending, aiConfigured: true, aiName: process.argv.includes('--cloud-ai') ? 'Claude (Anthropic)' : '', tuning: { historyDays: 60 } };
  }

  const libm = pathname.match(/^\/api\/discover\/library\/(item|show)\/(\d+)$/);
  if (libm) return libm[1] === 'show' ? libShow(libm[2]) : libItem(libm[2]);

  const detail = pathname.match(/^\/api\/discover\/(movie|tv)\/(\d+)$/);
  if (detail) {
    const rec = byId.get(detail[2]);
    // --real-art: any real TMDB id, with ownership invented from the id.
    if (!rec && REAL_ART && realTmdb) return realDetail(detail[1], detail[2]).catch((e) => ({ error: e.message }));
    if (!rec) return { error: 'not found' };
    return {
      ...rec,
      runtime: 118,
      genres: ['Drama', 'Thriller', 'Crime'],
      // Opt-in (--trailers): embeds a real YouTube iframe, so it needs network.
      trailerKey: process.argv.includes('--trailers') ? 'aqz-KE-bpKQ' : null,
      inLibrary: Number(detail[2]) % 3 === 0,
      libraryKey: Number(detail[2]) % 3 === 0 ? String(7000000 + Number(detail[2])) : null,
      plexUrl: Number(detail[2]) % 3 === 0 ? 'https://app.plex.tv/desktop' : null,
      // Admin-only "Open in Radarr / Sonarr" (real server sends it to admins only).
      arrUrl: Number(detail[2]) % 3 === 0 ? `http://127.0.0.1:7878/${detail[1] === 'tv' ? 'series/sandbox-show' : 'movie/' + detail[2]}` : null,
      arrKind: Number(detail[2]) % 3 === 0 ? (detail[1] === 'tv' ? 'sonarr' : 'radarr') : null,
      streamingService: Number(detail[2]) % 3 === 0 ? { key: 'paramount', name: 'Paramount+' } : null,
      isRequested: false,
      seriesStatus: detail[1] === 'tv' ? 'ended' : null,
      // Real cast shape (name/photo/character). Every fourth has no headshot so
      // the initials placeholder is exercised alongside photos.
      cast: allItems.slice(0, 14).map((c, i) => ({ id: 9000 + i, name: c.title, photo: i % 4 === 3 ? null : c.poster, character: i === 2 ? 'Sergeant Davis Tubbs the Second' : `Role ${i}`, job: 'Actor' })),
      makers: detail[1] === 'tv' ? [{ id: 9101, name: 'Casey Creator', character: 'Creator, 5 episodes', photo: allItems[5].poster }, { id: 9102, name: 'Drew Director', character: '1 episode', photo: null }] : [{ id: 9103, name: 'Jane Director', character: 'Director', photo: null }],
      recommendations: allItems.slice(20, 50),
      similar: allItems.slice(50, 80),
      productionCountries: [{ iso_31661: 'US', name: 'United States' }],
      // Films get a collection (one with markup in its name), series get seasons.
      collection: detail[1] === 'movie' ? { id: 700, name: 'Sandbox Collection ' + XSS } : null,
      seasons: detail[1] === 'tv' ? Array.from({ length: 12 }, (_, i) => ({ season_number: i + 1, name: i === 1 ? XSS : `Season ${i + 1}`, episode_count: i === 11 ? 0 : 8 + i, air_date: i === 11 ? null : `${2010 + i}-02-01` })) : undefined
    };
  }
  if (pathname === '/api/status') return {
    gluetun: { vpn: 'running', ip: '203.0.113.9', city: 'Zurich', country: 'Switzerland' },
    sabnzbd: { count: 2, totalSpeed: '42.1 MB/s', slots: [{ name: 'Sandbox.Movie.2026.2160p', percent: 64, timeLeft: '0:04:12' }, { name: 'Sandbox.Show.S02E05.1080p', percent: 12, timeLeft: '0:11:40' }] }
  };
  if (pathname === '/api/discover/streaming' && REAL_ART && realTmdb) {
    const media = url.searchParams.get('media') === 'tv' ? 'tv' : 'movie';
    return serviceRows(media).then(({ rows }) => ({ rows: rows.map((r) => ({ title: `${r.label} · Top 10`, kind: media, brand: r.key, source: r.source, week: r.week, country: r.country,
      items: r.items.map((c) => ({ id: c.id, media, title: c.title || c.name, year: (c.release_date || c.first_air_date || '').slice(0, 4), poster: realTmdb.img(c.poster_path), backdrop: realTmdb.img(c.backdrop_path, 'w1280'), rating: c.vote_average, rank: c.rank })) })) })).catch((e) => ({ rows: [], error: e.message }));
  }
  if (pathname === '/api/discover/streaming') return { rows: [
    { title: 'Netflix · Top 10', brand: 'netflix', items: allItems.slice(0, 10) },
    { title: 'Disney+ · Top 10', brand: 'disney', items: allItems.slice(5, 15) }
  ] };
  if (pathname === '/api/discover/collections') {
    if (!REAL_ART || !realTmdb) return { incomplete: [], popular: [], completed: [], all: [] };
    return Promise.all([2344, 404609, 119, 263, 726871, 10].map((id) => realCollection(id))).then((all) => ({ incomplete: all.slice(0, 4), popular: all.slice(2), completed: [], all })).catch((e) => ({ error: e.message }));
  }
  const colm = pathname.match(/^\/api\/discover\/collection\/(\d+)$/);
  if (colm) {
    if (REAL_ART && realTmdb && colm[1] !== '700') return realCollection(colm[1]).catch((e) => ({ error: e.message }));
    const parts = allItems.filter((x) => x.media === 'movie').slice(0, 6).map((x) => ({ ...x, inLibrary: x.id % 3 === 0, isPending: sbAsked.has(String(x.id)) }));
    return sbCollection({ id: 700, name: 'Sandbox Collection ' + XSS, overview: '', poster: null, backdrop: null }, parts);
  }
  if (pathname === '/api/request/collection') {
    return Promise.resolve(api('/api/discover/collection/' + body.collectionId, url, null, req)).then((c) => {
      const miss = c.parts.filter((p) => !p.inLibrary && !p.isPending);
      miss.forEach((p) => sbAsked.add(String(p.id)));
      return { ok: true, requestedCount: miss.length, results: miss.map((p) => ({ id: p.id, status: 'pending' })) };
    });
  }

  if (pathname === '/api/discover/live/now') { const n = liveNow(); for (const s of n.sessions || []) s.userThumb = H_FACE((H_USERS.find((u) => u[1] === s.user) || [])[0]); return n; }
  if (pathname === '/api/discover/live/stats') return liveStats();
  if (pathname === '/api/discover/live/history') return liveHistory(url);
  if (pathname === '/api/discover/live/users') return { users: H_USERS.map(([id, name]) => ({ id, name, thumb: H_FACE(id) })) };
  if (pathname.startsWith('/api/discover/live/play/')) { const raw = H_STREAM.get(pathname.split('/').pop()); return raw ? { detail: TAUT.sessionDetail(raw) } : { error: 'no stream data for this play' }; }

  // Person sheet. Both branches go through the real buildPersonView(), so the
  // sandbox exercises the same ranking/grouping code the server uses.
  if (pathname.startsWith('/api/discover/person/')) {
    const pid = pathname.split('/').pop();
    const isOwned = (k) => Number(k.split(':')[1]) % 3 === 0;
    if (REAL_ART && realTmdb) return realTmdb.person(pid).then((p) => buildPersonView(p, { isOwned, img: realTmdb.img })).catch((e) => ({ error: e.message }));
    // Fixture person: real roles, a guest spot, talk shows, an unreleased title, crew jobs.
    const pick = allItems.slice(0, 26);
    const raw = (it, i, extra) => ({ id: it.id, media_type: it.media === 'tv' ? 'tv' : 'movie', title: it.title, name: it.title, poster_path: it.poster, backdrop_path: it.backdrop, vote_average: it.rating, vote_count: 400 + i * 173, popularity: 5 + i, release_date: `${2003 + (i % 22)}-05-1${i % 9}`, first_air_date: `${2003 + (i % 22)}-05-1${i % 9}`, genre_ids: [18], ...extra });
    const cast = pick.map((it, i) => raw(it, i, { character: `Character ${i + 1}`, order: i % 8, episode_count: it.media === 'tv' ? 3 + i : undefined }));
    cast.push(raw(allItems[30], 30, { media_type: 'tv', character: 'Self - Guest', genre_ids: [10767], popularity: 900, episode_count: 2 }));
    cast.push(raw(allItems[31], 31, { media_type: 'tv', character: 'Self', genre_ids: [10767], popularity: 800, episode_count: 1 }));
    cast.push(raw(allItems[32], 32, { character: 'A Very Long Character Name That Goes On / Another Persona', release_date: '2099-01-01' }));
    const crew = allItems.slice(40, 46).map((it, i) => raw(it, 40 + i, { job: i % 2 ? 'Director' : 'Executive Producer' }));
    return buildPersonView({
      id: Number(pid) || 1, name: 'Sandbox Person', known_for_department: 'Acting', profile_path: `/sandbox-poster/${allItems[3].id}.svg`,
      biography: 'Sandbox Person (born 18 June 1986) is a fixture actor. '.repeat(14), birthday: '1986-06-18', place_of_birth: 'Elderslie, Renfrewshire, Scotland, UK',
      external_ids: { imdb_id: 'nm0000001' }, combined_credits: { cast, crew }
    }, { isOwned });
  }
  // Request options. One of each list carries markup, as would a profile, folder
  // or tag named that way in Radarr/Sonarr: it must render as text, never run.
  if (pathname === '/api/request/options') {
    const kind = url.searchParams.get('media') === 'tv' ? 'sonarr' : 'radarr';
    // Non-admin (or the signed-out "Everyone" profile): the simple window —
    // no profiles, folders or tags; one storage total. Same shape as
    // server/routes/request.js, storage summed by the real sumStorage().
    const me = sbViewer(req);
    if (!me || me.role !== 'admin') {
      const TB = 1024 ** 4;
      const storage = sumStorage([
        { roots: [{ path: '/movies' }, { path: '/documentaries' }], disks: [{ path: '/', freeSpace: 0.2 * TB, totalSpace: 0.5 * TB }, { path: '/movies', freeSpace: 5.1 * TB, totalSpace: 18.2 * TB }, { path: '/documentaries', freeSpace: 2.7 * TB, totalSpace: 9.1 * TB }] },
        { roots: [{ path: '/tv' }], disks: [{ path: '/tv', freeSpace: 5.1 * TB, totalSpace: 18.2 * TB }] }
      ]);
      return { kind, media: url.searchParams.get('media') || 'movie', autoApprove: false, simple: true, defaultQuality: '1080', storage: { free: storage.free, total: storage.total }, servers: [], profiles: [], rootFolders: [], tags: [], requestAs: { name: me?.username || 'maria', email: '' } };
    }
    return {
      kind, media: url.searchParams.get('media') || 'movie', autoApprove: false,
      servers: [{ id: kind, name: kind === 'sonarr' ? 'Sonarr (Default)' : 'Radarr (Default)' }],
      profiles: [{ id: 4, name: '4K HDR MID' }, { id: 6, name: 'HD-1080p MID' }, { id: 9, name: XSS }],
      rootFolders: [{ path: '/movies', label: '/movies (529 GB)' }, { path: '/documentaries', label: '/documentaries (2.7 TB)' }, { path: '/movies-4k', label: XSS }],
      tags: [{ id: 1, label: 'kids' }, { id: 2, label: XSS }],
      defaultProfileId: 4, defaultRootFolder: '/movies',
      requestAs: { name: 'maria', email: '' }
    };
  }
  // Per-season status (UI/UX audit). tmdbId 9002 = everything already there or
  // asked for; any other id = one season of every kind.
  if (pathname === '/api/request/seasons') {
    const id = url.searchParams.get('tmdbId');
    if (id === '9002') return { ok: true, inSonarr: true, inPlex: true, seasons: {
      1: { state: 'available', requestable: false, have: 10, of: 10, monitored: true },
      2: { state: 'requested', requestable: false, have: 0, of: 8, monitored: true },
      3: { state: 'pending', requestable: false, have: 0, of: 8, monitored: false } } };
    return { ok: true, inSonarr: true, inPlex: true, seasons: {
      1: { state: 'available', requestable: false, have: 10, of: 10, monitored: true },
      2: { state: 'partial', requestable: false, have: 2, of: 8, monitored: true },
      3: { state: 'requested', requestable: false, have: 0, of: 8, monitored: true },
      4: { state: 'pending', requestable: false, have: 0, of: 8, monitored: false },
      5: { state: 'partial', requestable: true, have: 3, of: 8, monitored: false },
      6: { state: 'missing', requestable: true, have: 0, of: 8, monitored: false } } };
  }
  if (pathname.startsWith('/api/settings/watchlist')) {
    if (body && Array.isArray(body.people)) {
      sbWatch.enabled = body.enabled;
      for (const p of sbWatch.people) { p.on = body.people.includes(p.id); p.count = p.on ? 7 : null; p.error = p.on && p.id === 'u3' ? 'This watchlist is private.' : null; }
    }
    if (body && sbWatch.enabled) sbWatch.last = { at: Date.now(), requested: pathname.endsWith('/run') ? 2 : 0, error: null };
    return sbWatch;
  }
  if (pathname === '/api/settings/users') return { users: [] };

  // Decline (UI/UX audit): r1 plays "another admin already approved it", every
  // other id declines fine.
  const decl = /^\/api\/requests\/([^/]+)\/decline$/.exec(pathname);
  if (decl) return decl[1] === 'r1' ? { ok: false, error: 'It was already approved.', stale: true } : { ok: true };
  // Approve: r1 plays "another admin declined it meanwhile", r0 "being approved
  // right now" (second admin mid-way), others succeed after a short wait.
  const appr = /^\/api\/requests\/([^/]+)\/approve$/.exec(pathname);
  if (appr) {
    const answer = appr[1] === 'r1' ? { ok: false, error: 'It was already declined.', stale: true }
      : appr[1] === 'r0' ? { ok: false, error: 'It is being approved right now.', busy: true }
      : { ok: true, id: 1 };
    return new Promise((r) => setTimeout(() => r(answer), 600));
  }

  // Requests tab — one of every kind the audit log can now produce, including
  // the Discord-as-admin case behind the unexplained additions.
  if (pathname === '/api/requests') {
    const h = 3600e3, now = Date.now();
    return { ok: true, admin: true, requests: [
      { id: 'w1', status: 'pending', media: 'tv', tmdbId: 1399, title: 'Game of Thrones', by: 'maria', byRole: 'user', source: 'watchlist', at: now - 0.1 * h, qualityProfileId: null, rootFolder: '', tags: [], newTags: [], seasons: [] },
      // Simple (non-admin) requests: quality + type, and the suggested profile/folder.
      { id: 'q1', status: 'pending', media: 'movie', tmdbId: 693134, title: 'Dune: Part Two', by: 'maria', byRole: 'user', source: 'app', at: now - 0.2 * h, quality: '4k', type: 'main', suggested: true, qualityProfileId: 4, rootFolder: '/movies' },
      { id: 'q2', status: 'pending', media: 'tv', tmdbId: 137594, title: 'Planet Earth III', by: 'kostas', byRole: 'user', source: 'app', at: now - 0.4 * h, quality: '1080', type: 'docu', suggested: true, qualityProfileId: 6, rootFolder: '/documentaries', seasons: [1] },
      { id: 'q3', status: 'pending', media: 'movie', tmdbId: 515042, title: 'Free Solo', by: 'maria', byRole: 'user', source: 'app', at: now - 0.6 * h, quality: 'any', type: 'docu', suggested: true, qualityProfileId: null, rootFolder: '/documentaries' },
      { id: 'r1', status: 'pending', media: 'movie', tmdbId: 603, title: 'The Matrix', by: 'maria', byRole: 'user', source: 'app', at: now - 1 * h },
      // A row as it could have been stored BEFORE options were validated: every
      // free-text field a requester controlled holds markup.
      { id: 'r0', status: 'pending', media: 'movie', tmdbId: 604, title: 'Hostile Request', by: 'eve', byRole: 'user', source: 'app', at: now - 0.5 * h, qualityProfileId: XSS, rootFolder: XSS, tags: [XSS], newTags: [XSS, 'family-night'] },
      { id: 'r7', status: 'pending', media: 'movie', tmdbId: 605, title: 'Normal Request', by: 'maria', byRole: 'user', source: 'app', at: now - 0.7 * h, qualityProfileId: 4, rootFolder: '/movies-4k', tags: [1], newTags: ['family-night'] },
      { id: 'r2', status: 'approved', decidedBy: 'auto', result: 'added', media: 'movie', tmdbId: 550, title: 'Fight Club', by: 'nick', byRole: 'admin', source: 'discord', external: '1', at: now - 2 * h },
      { id: 'r3', status: 'approved', decidedBy: 'auto', result: 'added', media: 'movie', tmdbId: 11, title: 'Star Wars', by: 'nick', byRole: 'admin', source: 'collection', collection: 'Star Wars Collection', at: now - 3 * h },
      { id: 'r4', status: 'failed', decidedBy: 'auto', result: 'failed', media: 'tv', tmdbId: 1399, title: 'Game of Thrones', by: 'Requestrr Bot', byRole: 'external', source: 'discord', external: null, error: 'Sonarr: root folder missing', at: now - 4 * h },
      { id: 'r5', status: 'approved', decidedBy: 'nick', media: 'tv', tmdbId: 1396, title: '<img src=x onerror=alert(1)>', by: '<b>eve</b>', byRole: 'user', source: 'app', at: now - 5 * h },
      { id: 'r6', status: 'declined', decidedBy: 'nick', media: 'movie', tmdbId: 1, title: 'Declined Movie', by: 'maria', byRole: 'user', source: 'app', at: now - 6 * h }
    ]};
  }

  // Settings pane fixtures. Shape mirrors config.js DEFAULTS (post-redacted()),
  // enough for renderTab() to build every pane without throwing.
  if (pathname === '/api/settings') {
    if (body?.app) { sbTitlePage = body.app.titlePage || 'new'; sbHomePage = body.app.homePage || 'blocks'; return { ok: true, configured: true }; }
    return {
      configured: true,
      app: { name: 'NickSeer', theme: 'dark', titlePage: sbTitlePage, homePage: sbHomePage },
      services: {
        plex: { url: 'http://plex.local:32400', token: '••••••••abcd' },
        tautulli: { url: '', apikey: '' },
        radarr: { url: '', apikey: '', qualityProfileId: null, rootFolder: '' },
        sonarr: { url: '', apikey: '', qualityProfileId: null, rootFolder: '' },
        sabnzbd: { url: '', apikey: '' },
        gluetun: { url: '', apikey: '', username: '', password: '' },
        // Deliberately blank, so the pane exercises the "falls back to the
        // generated key" branch.
        overseerr: { apikey: '' }
      },
      tmdb: { apiKey: '••••••••1234', readToken: '', region: 'GR', language: 'en-US' },
      omdb: { apiKey: '' },
      imdb: { movieListId: '8647021', tvListId: '' },
      trakt: { clientId: '' },
      boxoffice: { source: 'bom', area: '' },
      ai: { provider: 'none', openaiApiKey: '', openaiModel: 'gpt-4o-mini', ollamaUrl: '', ollamaModel: 'llama3.1', ollamaEmbedModel: 'nomic-embed-text', claudeApiKey: '', claudeModel: '', geminiApiKey: '', geminiModel: '', openrouterApiKey: '', openrouterModel: '' },
      recommendation: { level: 1, historyMonths: 12 },
      cache: { ttlHours: 24 },
      auth: { enabled: false, secret: '', users: [], approvals: false },
      plexAuth: { enabled: false, clientId: '' },
      api: { key: '••••••••wxyz' },
      webhook: { secret: '••••••••6789' },
      users: [],
      telegram: { enabled: false, botToken: '', chatId: '', sendSilently: false, systemTempThreshold: 90, types: {} },
      discord: { enabled: false, webhookUrl: '', botUsername: 'NickSeer Bot', types: {} }
    };
  }

  // Stateful, so regenerating actually changes what the next GET returns and
  // the UI's reload-after-regenerate path is genuinely exercised.
  if (pathname === '/api/settings/integrations') {
    return {
      apiKey: secrets.apiKey,
      overseerrApiKey: '',
      effectiveApiKey: secrets.apiKey,
      effectiveApiKeySource: 'api.key',
      webhookSecret: secrets.webhookSecret,
      webhookUrl: `http://127.0.0.1:${PORT}/api/v1/webhook?token=${secrets.webhookSecret}`
    };
  }

  if (pathname === '/api/settings/integrations/regenerate') {
    const target = body?.target;
    if (!['api', 'webhook'].includes(target)) return { error: "target must be 'api' or 'webhook'" };
    const value = 'SANDBOX-' + target + '-' + Math.random().toString(36).slice(2, 12);
    if (target === 'api') secrets.apiKey = value; else secrets.webhookSecret = value;
    return { ok: true, target, value };
  }

  return { ok: true, sandbox: true, path: pathname };
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------
const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const pathname = decodeURIComponent(url.pathname);

  const send = (code, type, payload) => {
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(payload);
  };

  if (pathname.startsWith('/sandbox-poster/')) {
    return send(200, MIME['.svg'], poster(pathname.split('/').pop().replace('.svg', '')));
  }

  if (pathname.startsWith('/api/')) {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    return req.on('end', async () => {
      let body = null;
      try { body = raw ? JSON.parse(raw) : null; } catch { /* not json */ }
      const result = await api(pathname, url, body, req);
      const status = (result && result.__status) || 200;
      const payload = JSON.stringify(result);
      const slow = /^\/api\/discover\/(movie|tv)\/\d+$/.test(pathname) ? DETAIL_DELAY_MS
        : (pathname === '/api/discover/home' || pathname === '/api/discover/rows') ? HOME_DELAY_MS : 0;
      if (slow) apiHits.detail++;
      setTimeout(() => send(status, MIME['.json'], payload), slow);
    });
  }

  // Static, confined to public/.
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const file = path.join(PUBLIC, rel);
  if (!file.startsWith(PUBLIC)) return send(403, 'text/plain', 'forbidden');
  fs.readFile(file, (err, buf) => {
    if (err) return send(404, 'text/plain', 'not found');
    // Strong ETag like the real server (mini.js), so the service worker's
    // "newer code exists" check has something to compare.
    //   GET /api/sandbox/deploy   simulates a deploy: app.js and index.html
    //   get one extra comment line, i.e. new bytes and a new ETag, without
    //   touching the files on disk.
    const ext = path.extname(file).toLowerCase();
    // Watcher measuring (UI/UX audit): GET /api/sandbox/moprobe?on=1 makes
    // index.html load a classic script first that counts every
    // MutationObserver callback and the time it takes, per source file
    // (window.__mo). Off by default; sandbox only.
    if (sbMoProbe.on && rel === 'index.html') {
      buf = Buffer.from(String(buf).replace('<meta charset="UTF-8" />', '<meta charset="UTF-8" /><script>' + MO_PROBE + '</script>'));
    }
    if (sbDeploy.n && (rel === 'js/app.js' || rel === 'index.html')) {
      const mark = ext === '.html' ? `\n<!-- sandbox deploy ${sbDeploy.n} -->\n` : `\n// sandbox deploy ${sbDeploy.n}\n`;
      buf = Buffer.concat([buf, Buffer.from(mark)]);
    }
    const etag = '"' + crypto.createHash('sha1').update(buf).digest('base64url') + '"';
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache', ETag: etag });
    res.end(buf);
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[sandbox] http://127.0.0.1:${PORT}`);
  console.log(`[sandbox] ${ROWS} rows x ${PER_ROW} cards = ${ROWS * PER_ROW} cards`);
  console.log('[sandbox] stubs only — no config, no Plex/Arr, no notifications');
});

// IMDb rating prefetch/paint lives entirely in imdb-badge.js, which assigns
// `window.imdbObserver`. There used to be a second IntersectionObserver here
// that POSTed /api/discover/imdb-ratings for every card into `window.imdbCache`
// — a global nothing in the codebase ever read. That doubled the rating
// requests on every scroll and parsed the throwaway JSON on the main thread.
// The `window.imdbObserver.observe(card)` calls below now reach the real one.

// Universal Media Status Prefetcher (In Library & Requested)
window.mediaStatusCache = window.mediaStatusCache || {};
// TMDB numbers movies and series separately, so 1399 can be a film AND a show:
// everything remembered per title is keyed 'movie:1399' / 'tv:1399'.
const titleKey = (media, id) => (media === 'tv' || media === 'show' ? 'tv:' : 'movie:') + id;
const cardsOf = (media, id) => document.querySelectorAll(`.card[data-id="${id}"][data-media="${media === 'tv' || media === 'show' ? 'tv' : 'movie'}"]`);
// The answer for one title. A server from before this change (not `keyed`) sends plain numbers.
const statusFrom = (data, media, id) => data.statuses[data.keyed ? titleKey(media, id) : id];
const statusPrefetchQueue = new Map();
let statusPrefetchTimer = null;

export function applyCardStatus(cardEl, statusInfo) {
  if (!cardEl || !statusInfo) return;
  const existing = cardEl.querySelector('.card-status-badge');
  if (existing) existing.remove();

  if (statusInfo.status === 'in_library') {
    cardEl.classList.add('has-status');
    const b = el('div', { class: 'card-status-badge in-library' }, [
      el('span', { style: 'font-weight:900;' }, '✓'),
      'In library'
    ]);
    cardEl.appendChild(b);
  } else if (statusInfo.status === 'requested') {
    cardEl.classList.add('has-status');
    const b = el('div', { class: 'card-status-badge requested' }, [
      el('span', {}, ''),
      'Requested'
    ]);
    cardEl.appendChild(b);
  }
}

function statusHeaders() {
  const t = authToken();
  return { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) };
}
// Library / request status for items that are not poster cards (the slideshow).
// Resolves true when the cache gained at least one of them.
async function loadStatuses(items) {
  const need = (items || []).filter((it) => it && it.id && !window.mediaStatusCache[titleKey(it.media, it.id)]).map((it) => ({ id: it.id, media: it.media === 'show' ? 'tv' : (it.media || 'movie') }));
  if (!need.length) return false;
  try {
    const data = await fetch('/api/discover/media-status', { method: 'POST', headers: statusHeaders(), body: JSON.stringify({ items: need }) }).then((r) => r.json());
    if (!data || !data.statuses) return false;
    let got = false;
    for (const n of need) { const st = statusFrom(data, n.media, n.id); if (st) { window.mediaStatusCache[titleKey(n.media, n.id)] = st; got = true; } }
    return got;
  } catch { return false; }
}

window.statusObserver = new IntersectionObserver((entries) => {
  let needsFetch = false;
  entries.forEach((entry) => {
    if (entry.isIntersecting) {
      const cardEl = entry.target;
      const id = cardEl.dataset.id;
      const media = cardEl.dataset.media;
      if (id && media) {
        const key = titleKey(media, id);
        if (window.mediaStatusCache[key]) {
          applyCardStatus(cardEl, window.mediaStatusCache[key]);
          window.statusObserver.unobserve(cardEl);
        } else {
          statusPrefetchQueue.set(key, { id, media });
          needsFetch = true;
          window.statusObserver.unobserve(cardEl);
        }
      }
    }
  });

  if (needsFetch && !statusPrefetchTimer) {
    statusPrefetchTimer = setTimeout(() => {
      const all = Array.from(statusPrefetchQueue.values());
      statusPrefetchQueue.clear();
      statusPrefetchTimer = null;
      // In groups of 50; the rest used to be dropped and never asked again.
      for (let i = 0; i < all.length; i += 50) {
      const payload = all.slice(i, i + 50);
      fetch('/api/discover/media-status', {
        method: 'POST',
        // The token was missing here: with login enabled the server answered
        // 401, so no poster ever got its In Library / Requested badge until
        // the title had been opened (which fills the cache through api()).
        headers: statusHeaders(),
        body: JSON.stringify({ items: payload })
      })
      .then((r) => r.json())
      .then((data) => {
        if (data && data.statuses) {
          payload.forEach(({ id, media }) => {
            const st = statusFrom(data, media, id);
            if (!st) return;
            window.mediaStatusCache[titleKey(media, id)] = st;
            cardsOf(media, id).forEach((c) => applyCardStatus(c, st));   // every row that shows it
          });
        }
      })
      .catch(() => {});
      }
    }, 150);
  }
}, { rootMargin: '350px' });

document.addEventListener('click', (e) => {
  if (e.target.closest('button, .card, .nav-link, .bottom-nav-item, .drawer-item, .tag-chip, .appr-subtab, .appr-btn, .icon-btn')) {
    // 40ms reads as a buzz rather than a UI tick — native controls land around
    // 10-15ms. Taps that `bindCardActivate` rejects as scroll gestures call
    // stopPropagation(), so they no longer reach this listener and no longer
    // produce a phantom haptic while flinging a rail.
    if (navigator.vibrate) navigator.vibrate(12);
  }
});
// NickSeer main app — login, multi-user profiles, brand-logo row titles,
// detail ownership badges (in-library ✓, series status, episode-% ring),
// hero slideshow, all discovery views, box office (worldwide total),
// downloads, search, and the Overseerr-style Request modal.
//
// CHANGES IN THIS PATCH:
//  1) "Who's watching?" profiles are now REAL accounts. Switching to a
//     profile that isn't the currently-authenticated user triggers an actual
//     sign-in (password, or Plex OAuth for Plex-provisioned accounts) via
//     login-enhance.js's promptReauth(), so the Bearer token — and therefore
//     who a request/approval is attributed to — is genuinely correct.
//  2) Search no longer steals focus onto the first result while you're still
//     typing/paused (was causing an unwanted "jump" on desktop AND mobile).
//     Focus into results now only happens on an intentional ArrowDown/Enter.
import { toast, el, api, stars, authToken , escHTML, hasCache, clearApiCache, prefetch, castTileHTML } from './util.js';
import { openSettings, LOGOS } from './settings.js';
import { traktSeen } from './trakt.js';
import { setFocus } from './nav.js';
import { simpleRequestHtml, wireSimpleRequest } from './reqquality.js';
import { ICON, brandSvg } from './logos.js';
import { renderTitlePage } from './titlepage.js';
import { renderAllTime } from './alltime.js';
import { pickBanner, changePicks } from './tastepick.js';
import { homeBlocks } from './homeblocks.js';
import { boxOffice } from './boxoffice.js';
import { moviesPage } from './movies.js';
import { logoTone } from './titlelogo.js';
import { openSetup } from './setup.js';
import { showFirstVisit } from './firstvisit.js';
import { returnedFromPlex, pendingPlex, finishPlex } from './plexlink.js';
// Overlay lifecycle lives in its own module — see the note in overlay.js for
// why it must not be imported from app.js.
import { closeAllOverlays, applyScrollLock, releaseScrollLock, anyOverlayOpen, enableSheetDrag, clearSheetDrag } from './overlay.js';
export { closeAllOverlays, applyScrollLock, releaseScrollLock, anyOverlayOpen };
const app = document.getElementById('app');
const ambient = document.getElementById('ambient');
let currentView = 'home';
let rowsCache = null;
let slideTimer = null;
let currentViewSeq = 0;
const mediaToggle = { streaming: 'movie', new: 'movie', coming: 'movie' };

// Automatically suppress intrusive third-party browser extension widgets (e.g. Adobe Acrobat floating toolbar)
try {
  const cleanExtensionWidgets = () => {
    document.querySelectorAll('adobe-acrobat-pdf-viewer, [id*="adobe-acrobat"], [class*="adobe-acrobat"], [id*="adobe_dc_"], [class*="adobe_dc_"]').forEach((el) => el.remove());
    document.querySelectorAll('body > div, body > aside, body > section').forEach((el) => {
      if (el.id !== 'app' && el.id !== 'ambient' && el.id !== 'modal' && !el.classList?.contains('topbar')) {
        const txt = el.textContent || '';
        if (txt.includes('Adobe Acrobat') || txt.includes('Summarize with AI') || txt.includes('Convert to PDF') || txt.includes('Ask AI about page')) {
          el.remove();
        }
      }
    });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', cleanExtensionWidgets);
  else cleanExtensionWidgets();
  const extObserver = new MutationObserver(() => cleanExtensionWidgets());
  extObserver.observe(document.body, { childList: true });
} catch (_) {}

// Poster <img> with a load state that cannot strand the image invisible.
// The old inline version defaulted to opacity:0 in CSS and only revealed on
// `onload` — so a cached image (load fired before the listener attached) or a
// decode error left a blank card over correctly-reserved space.
// ---------------------------------------------------------------------------
// TMDB image sizing.
//
// Every poster URL the API hands back is `w500`, and a w500 poster decodes to
// 500 x 750 x 4 = ~1.5MB of RGBA held in memory for as long as the <img> lives.
// The Movies and TV tabs render an "IMDb Top 250" rail — 250 cards in ONE
// horizontal row, 37,020px wide — so flicking through it loads and RETAINS
// every one of them.
//
// Measured on the live server after scrolling that rail to the end:
//   270 posters loaded, all naturalWidth 500  ->  386 MB of decoded image RAM
//
// A phone tab's budget is a fraction of that, so the browser starts evicting
// and re-decoding continuously (which reads as "laggy, I can't scroll up or
// swipe the posters") or drops the tab entirely. Reported by Nick 2026-09-16.
//
// Cards are 136-168px wide, so w342 is still 2.0-2.5x on a phone — visually
// indistinguishable at that size — and cuts the per-poster cost to
// 342 x 513 x 4 = ~0.70MB, a 53% reduction.
//
window.applyCardStatus = applyCardStatus;
// Applied HERE rather than at the dozen server-side URL builders on purpose:
// this is the single point every card poster passes through, so hero
// backdrops, modal artwork and the posters attached to Discord/Telegram
// notifications are all left at full size.
const CARD_POSTER_SIZE = 'w342';
// 0 disables the cap. Evaluated once: the layout does not reflow rails on
// rotation, so re-reading it per row would only risk a mixed-length page.
const MOBILE_RAIL_CAP = (() => {
  try { return matchMedia('(max-width: 768px)').matches ? 100 : 0; } catch { return 0; }
})();
const HERO_BACKDROP_SIZE_MOBILE = 'w780';

function tmdbSized(url, size) {
  if (!url || typeof url !== 'string') return url;
  return url.replace(/\/t\/p\/(w\d+|original)\//, `/t/p/${size}/`);
}
window.tmdbSized = tmdbSized;

function posterImg(src, title) {
  const img = el('img', {
    class: 'card-poster is-loading',
    src: tmdbSized(src, CARD_POSTER_SIZE),
    loading: 'lazy',
    decoding: 'async',
    alt: title || '',
    onload: (e) => e.target.classList.remove('is-loading'),
    onerror: (e) => e.target.classList.remove('is-loading')
  });
  // Covers the already-complete case the event can never report.
  if (img.complete && img.naturalWidth > 0) img.classList.remove('is-loading');
  return img;
}

// "Open in …" pills on the title sheet. Same marks as the Settings page
// (settings.js LOGOS): the Plex chevron, Radarr and Sonarr.
const PLEX_LOGO = '<svg class="plex-wordmark" viewBox="0 0 60 22" height="16" aria-hidden="true"><text x="0" y="17.5" textLength="35" lengthAdjust="spacingAndGlyphs" font-family="Inter,system-ui,-apple-system,Segoe UI,Arial,sans-serif" font-weight="800" font-size="21" fill="#ffffff">ple</text><polygon fill="#ffffff" points="53,3 59,3 51,11 59,19 53,19 45,11"/><polygon fill="#e5a00d" points="38,3 44,3 52,11 44,19 38,19 46,11"/></svg>';
const RADARR_LOGO = '<svg viewBox="0 0 1024 1024" width="18" height="18" aria-hidden="true"><g transform="translate(70, 21)"><path d="M105.302 154.943L112.824 869.492C52.651 877.014 7.52158 846.927 7.52158 786.755L0 192.55C0 4.51106 172.996 -40.6184 278.298 34.5974L812.33 342.982C887.546 395.633 902.589 493.413 864.981 561.107C857.46 508.456 834.895 478.37 789.765 448.284L188.039 109.813C142.91 79.7268 105.302 87.2484 105.302 154.943Z" fill="#ffc230"/><path d="M0 376.079C45.1295 391.122 90.259 383.6 127.867 361.036L744.636 0C782.244 52.651 774.723 105.302 729.593 135.388L210.604 436.251C135.388 473.859 37.6079 436.251 0 376.079Z" transform="translate(60.17 531.02)" fill="#ffc230"/><path d="M0 413.687L368.557 203.083L7.52157 0L0 413.687Z" transform="translate(240.69 282.81)" fill="#ffffff"/></g></svg>';
const SONARR_LOGO = '<svg viewBox="0 0 216.7 216.9" width="18" height="18" aria-hidden="true"><path d="M216.7 108.45c0 29.833-10.533 55.4-31.6 76.7-.7.833-1.483 1.6-2.35 2.3-3.466 3.4-7.133 6.484-11 9.25-18.267 13.467-39.367 20.2-63.3 20.2-23.967 0-45.033-6.733-63.2-20.2-4.8-3.4-9.3-7.25-13.5-11.55-16.367-16.266-26.417-35.167-30.15-56.7-.733-4.2-1.217-8.467-1.45-12.8-.1-2.4-.15-4.8-.15-7.2 0-2.533.05-4.95.15-7.25 0-.233.066-.467.2-.7 1.567-26.6 12.033-49.583 31.4-68.95C53.05 10.517 78.617 0 108.45 0c29.933 0 55.484 10.517 76.65 31.55 21.067 21.433 31.6 47.067 31.6 76.9z" fill="#00C8F8"/><path d="M194.65 42.5l-22.4 22.4C159.152 77.998 158 89.4 158 109.5c0 17.934 2.852 34.352 16.2 47.7 9.746 9.746 19 18.95 19 18.95-2.5 3.067-5.2 6.067-8.1 9-.7.833-1.483 1.6-2.35 2.3-2.533 2.5-5.167 4.817-7.9 6.95l-17.55-17.55c-15.598-15.6-27.996-17.1-48.6-17.1-19.77 0-33.223 1.822-47.7 16.3-8.647 8.647-18.55 18.6-18.55 18.6-3.767-2.867-7.333-6.034-10.7-9.5-2.8-2.8-5.417-5.667-7.85-8.6 0 0 9.798-9.848 19.15-19.2 13.852-13.853 16.1-29.916 16.1-47.85 0-17.5-2.874-33.823-15.6-46.55-8.835-8.836-21.05-21-21.05-21 2.833-3.6 5.917-7.067 9.25-10.4 2.934-2.867 5.934-5.55 9-8.05L61.1 43.85C74.102 56.852 90.767 60.2 108.7 60.2c18.467 0 35.077-3.577 48.6-17.1 8.32-8.32 19.3-19.25 19.3-19.25 2.9 2.367 5.733 4.933 8.5 7.7 3.467 3.533 6.65 7.183 9.55 10.95z" fill="#182433"/><circle cx="108.4" cy="108.4" r="28" fill="#00C8F8"/></svg>';

// ---------- brand logos ----------
const BRANDS = {
  netflix: { cls: 'bg-netflix', mark: 'N' },
  disney: { cls: 'bg-disney', mark: 'D+' },
  amazon: { cls: 'bg-amazon', mark: 'a' },
  max: { cls: 'bg-max', mark: 'M' },
  apple: { cls: 'bg-apple', mark: '' },   // Apple logo glyph
  paramount: { cls: 'bg-paramount', mark: 'P+' }
};
function brandBadge(key) {
  const b = BRANDS[key];
  if (!b) return null;
  return el('span', { class: 'brand-badge ' + b.cls, title: key }, b.mark);
}

// ---------- login & auth gating ----------
import { renderAegeanLogin, promptReauth, getMe, resumePlexSignIn } from './login-enhance.js';
// Consolidated boot payload. Replaces the four SERIALIZED requests the app
// used to make before it could paint anything:
//   /api/auth/status -> /api/auth/me -> /api/health -> /api/auth/me (again,
//   from updateRoleVisibility). Each was a full Cloudflare Tunnel round trip.
// Cleared on login / logout / profile switch so role changes take effect.
let bootstrapData = null;

async function fetchBootstrap() {
  const t = authToken();
  try {
    bootstrapData = await fetch('/api/public/bootstrap', {
      headers: t ? { Authorization: 'Bearer ' + t } : {}
    }).then((r) => r.json());
  } catch {
    bootstrapData = null;
  }
  applyLook();
  return bootstrapData;
}
// Settings › General › Design: look.css only applies under html.ns-look. Kept in
// localStorage too, so index.html can set it before the first paint.
function applyLook() {
  const v = bootstrapData?.ui?.titlePage;
  if (!v) return;
  document.documentElement.classList.toggle('ns-look', v !== 'classic');
  try { localStorage.setItem('ns_look', v); } catch { /* private mode */ }
}

export function invalidateBootstrap() { bootstrapData = null; }

async function ensureAuth() {
  const b = bootstrapData || await fetchBootstrap();
  // Endpoint unreachable — fall through and let the individual views report.
  if (!b) return true;
  if (!b.auth?.enabled) return true;
  if (b.me?.ok) return true;
  await showLogin();
  return false;
}

function showLogin() {
  return new Promise((resolve) => {
    // Hide all overlays that might be open
    document.getElementById('profileOverlay')?.classList.add('hidden');
    document.getElementById('modal')?.classList.add('hidden');
    document.getElementById('requestModal')?.classList.add('hidden');
    document.getElementById('settings')?.classList.add('hidden');
    renderAegeanLogin(async (user) => {
      resolve(true);
      // The token changed, so the cached boot payload (and its isAdmin flag)
      // is stale — force a fresh one before painting the app.
      bootstrapData = null;
      await fetchBootstrap();
      await afterAuth();
    });
  });
}
document.addEventListener('auth:required', () => {
  bootstrapData = null;
  // A "view as" session that expired: go back to the admin instead of the
  // login screen. Removed first, so a dead admin token cannot loop.
  const adminTok = localStorage.getItem('nickseer_admin_token');
  localStorage.removeItem('nickseer_admin_token');
  if (adminTok) {
    localStorage.setItem('nickseer_token', adminTok);
    localStorage.removeItem('nickseer_profile');
    location.reload();
    return;
  }
  localStorage.removeItem('nickseer_token');
  localStorage.removeItem('nickseer_profile');
  showLogin();
});
document.addEventListener('auth:logout', () => {
  bootstrapData = null;
  localStorage.removeItem('nickseer_admin_token');
  localStorage.removeItem('nickseer_token');
  localStorage.removeItem('nickseer_profile');
  showLogin();
});
document.addEventListener('auth:choose-profile', () => {
  chooseProfile(true);
});

// ---------- profiles (multi-user, now backed by REAL accounts) ----------
const PROFILE_KEY = 'nickseer_profile';
// The admin's own token while they are "viewing as" a normal user.
const ADMIN_TOKEN_KEY = 'nickseer_admin_token';
function getProfile() { try { return JSON.parse(localStorage.getItem(PROFILE_KEY) || 'null'); } catch { return null; } }
function setProfile(p) { if (p) localStorage.setItem(PROFILE_KEY, JSON.stringify(p)); else localStorage.removeItem(PROFILE_KEY); paintProfileBadge(); updateRoleVisibility(); }
function paintProfileBadge() {
  const p = getProfile();
  const ini = document.getElementById('profileInitial');
  if (ini) ini.textContent = p ? (p.name || '?')[0].toUpperCase() : 'N';
}
function userQuery(extra = '') {
  const p = getProfile(); const parts = [];
  if (p && p.id) parts.push('userId=' + encodeURIComponent(p.id));
  if (extra) parts.push(extra.replace(/^[?&]/, ''));
  return parts.length ? '?' + parts.join('&') : '';
}
// A normal (non-admin) account is locked to its own profile: it never sees
// the picker and cannot browse as anyone else. Returns that user, or null when
// the picker is allowed (admin, or login switched off entirely).
async function lockedProfileUser() {
  const b = bootstrapData || await fetchBootstrap();
  if (!b || !b.auth?.enabled || !b.me?.ok || !b.me.user) return null;
  return b.me.user.role === 'admin' ? null : b.me.user;
}
function isOwnProfile(p, user) {
  return !!p && String(p.name || '').toLowerCase() === String(user.username).toLowerCase();
}

// An admin picked a normal account. On the admin's own device that is a look
// around; on that person's device the admin must not stay behind.
function askHow(host, name, admin) {
  return new Promise((done) => {
    const say = (v) => () => { box.querySelectorAll('button').forEach((b) => { b.disabled = true; }); done(v); };
    const opt = (v, title, text) => el('button', { class: 'sw-o', type: 'button', 'data-nav': '', onclick: say(v) }, [el('b', {}, title), el('span', {}, text)]);
    const box = el('div', { class: 'sw' }, [
      el('h1', {}, `Open NickSeer as ${name}`),
      opt('look', 'Just look around', `You stay signed in as ${admin}, with a button to go back.`),
      opt('stay', `This device belongs to ${name}`, `Signs in ${name} here and signs ${admin} out. There is no way back without signing in again.`),
      el('button', { class: 'sw-c', type: 'button', 'data-nav': '', onclick: say('') }, 'Cancel')
    ]);
    host.querySelector('.profile-inner').replaceChildren(box);
    host.scrollTop = 0;
    setFocus(box.querySelector('.sw-o'));
  });
}

async function chooseProfile(force = false) {
  const locked = await lockedProfileUser();
  if (locked) {
    if (!isOwnProfile(getProfile(), locked)) setProfile({ id: locked.username, name: locked.username });
    document.getElementById('profileOverlay')?.classList.add('hidden');
    releaseScrollLock('profile');
    if (force) toast(`Signed in as ${locked.username}`, 'ok');
    else showView(getInitialView());
    return;
  }
  let list = [];
  try {
    const t = authToken();
    const [pRes, tUsers] = await Promise.all([
      fetch('/api/auth/profiles', { headers: t ? { Authorization: 'Bearer ' + t } : {} }).then(async (r) => {
        const txt = await r.text();
        try { return JSON.parse(txt); } catch { return { profiles: [] }; }
      }).catch(() => ({ profiles: [] })),
      api('/api/settings/users').catch(() => [])
    ]);

    const set = new Map();
    if (pRes && Array.isArray(pRes.profiles)) {
      pRes.profiles.forEach((u) => {
        if (!u.name && !u.id) return;
        set.set(String(u.name || u.id).toLowerCase(), {
          id: u.id || u.name,
          name: u.name || u.id,
          thumb: u.thumb || '',
          isAccount: true,
          role: u.role || 'user',
          plex: !!u.plex
        });
      });
    }
    if (Array.isArray(tUsers)) {
      tUsers.forEach((u) => {
        if (!u.id && !u.name) return;
        const key = String(u.name || u.id).toLowerCase();
        const existing = set.get(key);
        if (existing) { if (u.thumb && !existing.thumb) existing.thumb = u.thumb; }
        else set.set(key, { id: u.id || '', name: u.name || 'User', thumb: u.thumb || '', isAccount: false, role: 'user', plex: false });
      });
    }
    list = [...set.values()];
  } catch {
    list = [];
  }
  let host = document.getElementById('profileOverlay');
  if (!host) { host = document.createElement('div'); host.id = 'profileOverlay'; host.className = 'profile-overlay'; document.body.appendChild(host); }
  host.classList.remove('hidden');
  applyScrollLock('profile');
  const avatar = (u) => {
    const initials = (u.name || '?').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();
    const style = u.thumb ? `background-image:url('${u.thumb}');background-size:cover;` : '';
    const badge = (u.isAccount && u.role === 'admin') ? '<span class="profile-badge">Admin</span>' : '';
    return `<button class="profile-tile" data-nav data-id="${u.id}" data-name="${encodeURIComponent(u.name || 'User')}" data-account="${u.isAccount ? '1' : '0'}" data-role="${u.role === 'admin' ? 'admin' : 'user'}" data-plex="${u.plex ? '1' : '0'}" data-thumb="${encodeURIComponent(u.thumb || '')}"><span class="profile-face" style="${style}">${u.thumb ? '' : initials}${badge}</span><span class="profile-name">${u.name || 'User'}</span></button>`;
  };
  host.innerHTML = `
    <div class="profile-inner">
      <div class="profile-logo-mark"><span class="brand-mark" style="margin:0 auto 12px;width:48px;height:48px;"></span></div>
      <h1 class="profile-h1">Who's watching?</h1>
      <div class="profile-grid">
        ${list.map(avatar).join('')}
        <button class="profile-tile" data-nav data-id="" data-name="Everyone">
          <span class="profile-face" style="background:linear-gradient(135deg,#1E88C7,#0f5687);border-color:rgba(58,166,224,0.4)">${ICON.users}</span>
          <span class="profile-name">Everyone</span>
        </button>
      </div>
      ${force ? '<button class="btn btn-ghost" id="profileClose" data-nav style="margin-top:20px;padding:10px 24px;">Close</button>' : ''}
    </div>`;
  host.querySelectorAll('.profile-tile').forEach((t) => t.addEventListener('click', async () => {
    const id = t.dataset.id;
    const name = decodeURIComponent(t.dataset.name || 'User');
    const isAccount = t.dataset.account === '1';
    const isPlex = t.dataset.plex === '1';
    const thumb = decodeURIComponent(t.dataset.thumb || '');

    if (!id) {
      // "Everyone" — cosmetic only; no auth change. Requests made while this
      // is selected are attributed to whoever is actually signed in.
      setProfile({ id: '', name: 'Everyone' });
      host.classList.add('hidden'); rowsCache = null;
      // Token may have changed (profile switch re-authenticates) — drop the
      // cached boot payload so role-gated nav is recomputed.
      bootstrapData = null;
      await updateRoleVisibility(true);
      showView('home');
      toast('Browsing as Everyone', 'ok');
      return;
    }

    if (!isAccount) {
      // Media-only profile (no NickSeer login account yet) — cosmetic switch.
      setProfile({ id, name });
      host.classList.add('hidden'); rowsCache = null;
      // Token may have changed (profile switch re-authenticates) — drop the
      // cached boot payload so role-gated nav is recomputed.
      bootstrapData = null;
      await updateRoleVisibility(true);
      showView('home');
      toast(`Browsing as ${name} — requests use your signed-in account`, 'ok');
      return;
    }

    // Real NickSeer account: only re-authenticate if we aren't already them.
    const me = await getMe();
    if (me && me.username.toLowerCase() === name.toLowerCase()) {
      setProfile({ id, name });
      host.classList.add('hidden'); rowsCache = null;
      // Token may have changed (profile switch re-authenticates) — drop the
      // cached boot payload so role-gated nav is recomputed.
      bootstrapData = null;
      await updateRoleVisibility(true);
      showView('home');
      toast(`Welcome, ${name}`, 'ok');
      return;
    }

    // Admin picking a normal account: become that user for real (Nick,
    // 2026-11-14) — same Home, same request window, requests go in under them
    // and wait for approval. The admin's own token is kept aside so
    // "Back to <admin>" returns without signing in again.
    if (me && me.role === 'admin' && !me.actingAdmin && t.dataset.role !== 'admin') {
      const how = await askHow(host, name, me.username);
      if (!how) { chooseProfile(force); return; }
      const stay = how === 'stay';
      const r = await fetch('/api/auth/act-as', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + authToken() },
        body: JSON.stringify({ username: name, stay })
      }).then((x) => x.json()).catch(() => ({ ok: false, error: 'Could not reach the server' }));
      // A server from before this choice always answers with a view-as session.
      if (stay && r?.ok && r.user?.actingAdmin) { toast('Restart NickSeer first, then try again', 'bad'); chooseProfile(force); return; }
      if (r && r.ok && r.token) {
        if (stay) {
          // The device is theirs from here: nothing of the admin stays on it.
          await import('./push-client.js').then((m) => m.disablePush()).catch(() => {});
          localStorage.removeItem(ADMIN_TOKEN_KEY);
          localStorage.setItem('nickseer_last_user', r.user.username);
        } else localStorage.setItem(ADMIN_TOKEN_KEY, authToken());
        localStorage.setItem('nickseer_token', r.token);
        localStorage.setItem(PROFILE_KEY, JSON.stringify({ id: r.user.username, name: r.user.username }));
        location.reload();
      } else { toast((r && r.error) || 'Could not switch to that account', 'bad'); chooseProfile(force); }
      return;
    }

    // Admin picking another admin account: browse as them without their
    // password (Nick, 2026-11-12). The admin's own session is kept — Home is
    // personalised for the chosen profile (the server honours ?userId= for
    // admins only), while requests and approvals stay under the admin.
    if (me && me.role === 'admin') {
      setProfile({ id, name });
      host.classList.add('hidden'); releaseScrollLock('profile'); rowsCache = null;
      bootstrapData = null;
      await updateRoleVisibility(true);
      showView('home');
      toast(`Browsing as ${name}`, 'ok');
      return;
    }

    const result = await promptReauth(name, { isPlex, thumb });
    if (result && result.ok) {
      setProfile({ id: result.user.username, name: result.user.username });
      toast(`Signed in as ${result.user.username}`, 'ok');
      // A full reload guarantees every module re-reads the fresh Bearer token
      // (matches the same proven pattern used by the top-bar profile menu).
      location.reload();
    } else if (result && !result.cancelled) {
      toast(result.error || 'Sign-in failed', 'bad');
    }
  }));
  const close = host.querySelector('#profileClose');
  if (close) close.addEventListener('click', () => { host.classList.add('hidden'); releaseScrollLock('profile'); });
  setTimeout(() => { const f = host.querySelector('.profile-tile'); if (f) setFocus(f); }, 80);
  injectStyles();
}
function injectStyles() {
  if (document.getElementById('profile-styles')) return;
  const css = `
  .profile-overlay{position:fixed;inset:0;z-index:110;display:block;overflow-y:auto;padding:8vh 0 40px;background:radial-gradient(ellipse at 50% 25%, rgba(30,136,199,0.25) 0%, rgba(6,18,32,0.95) 50%, #030a14 100%);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);}
  .profile-overlay.hidden{display:none;}
  .profile-inner{text-align:center;padding:20px;max-width:92vw;margin:0 auto;min-height:min-content;}
  .profile-h1{font-size:38px;font-weight:900;margin:0 0 32px;color:#f0f7ff;letter-spacing:-.02em;text-shadow:0 2px 10px rgba(0,0,0,.5);}
  .profile-grid{display:flex;gap:24px;flex-wrap:wrap;justify-content:center;max-width:880px;margin:0 auto;}
  .profile-tile{background:transparent;border:0;display:flex;flex-direction:column;align-items:center;gap:12px;cursor:pointer;outline:none;}
  .profile-face{position:relative;width:115px;height:115px;border-radius:18px;display:grid;place-items:center;font-size:38px;font-weight:800;color:#fff;background:linear-gradient(135deg,#2E9BD6,#0f5687);border:3px solid transparent;box-shadow:0 10px 25px rgba(0,0,0,.45);transition:transform .2s,border-color .2s,box-shadow .2s;}
  .profile-tile:hover .profile-face,.profile-tile.nav-focus .profile-face{border-color:#3AA6E0;transform:scale(1.08);box-shadow:0 14px 35px rgba(30,136,199,.55);}
  .profile-name{color:#a2c4e2;font-size:16px;font-weight:700;transition:color .2s;}
  .profile-tile:hover .profile-name,.profile-tile.nav-focus .profile-name{color:#ffffff;}
  .profile-badge{position:absolute;bottom:-6px;left:50%;transform:translateX(-50%);background:linear-gradient(135deg,#f5c518,#e5a00d);color:#1b1b1b;font-size:9px;font-weight:900;padding:2px 8px;border-radius:999px;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,.4);letter-spacing:.02em;}
  .req-result{padding:54px 32px;text-align:center;}
  .req-check{width:84px;height:84px;border-radius:50%;margin:0 auto 20px;display:grid;place-items:center;font-size:44px;background:radial-gradient(circle at 50% 40%,#3AA6E0,#0f5687);color:#fff;box-shadow:0 10px 30px rgba(30,136,199,.45);animation:pop .35s cubic-bezier(.2,.8,.2,1.4);}
  .req-check.exists{background:radial-gradient(circle at 50% 40%,#1E88C7,#08385f);}
  @keyframes pop{0%{transform:scale(.4);opacity:0;}100%{transform:scale(1);opacity:1;}}
  .req-result h3{font-size:24px;font-weight:900;margin:0 0 6px;color:#fff;} .req-result p{color:#9aa0ad;margin:0 0 22px;}
  @media(max-width:640px){.profile-face{width:90px;height:90px;font-size:28px;}.profile-h1{font-size:28px;}}`;
  const st = document.createElement('style'); st.id = 'profile-styles'; st.textContent = css; document.head.appendChild(st);
}

// ---------- boot ----------
let plexLink = null;   // came back from Plex while connecting the server
async function boot() {
  injectStyles();
  plexLink = returnedFromPlex() || pendingPlex();
  if (plexLink?.popup) return; // the small Plex window; the page behind it goes on
  // Coming back from Plex (or a sign-in another copy of the app started):
  // collect the token BEFORE deciding whether to show the login screen.
  let resumed = null;
  try { resumed = await resumePlexSignIn(); } catch { /* fall through to normal boot */ }
  if (resumed) bootstrapData = null;
  if (resumed && !resumed.ok && resumed.error) toast(resumed.error, 'bad');
  const ok = await ensureAuth();
  if (!ok) return; // login shown; resolves then calls afterAuth
  await afterAuth();
}
async function afterAuth() {
  // Health now arrives inside the bootstrap payload — no extra round trip.
  const b = bootstrapData || await fetchBootstrap();
  const health = b?.health || { configured: true };

  const runsIt = !b?.auth?.enabled || b.isAdmin;
  if (health.configured === false && runsIt) {
    openSetup(plexLink);
    return;
  }

  paintProfileBadge();
  try {
    await updateRoleVisibility();
  } catch { /* ignore */ }

  // A profile left over from another account on this device must not carry
  // over to a normal user.
  const locked = await lockedProfileUser();
  if (locked && !isOwnProfile(getProfile(), locked)) setProfile({ id: locked.username, name: locked.username });

  // Once, for someone who was never here before.
  if (b?.firstVisit && b.me?.user) await showFirstVisit({ name: b.me.user.username, approvals: b.auth?.approvals && !b.isAdmin });
  if (plexLink && runsIt) {
    const link = plexLink; plexLink = null;
    // `at` = found on this device, not brought back by Plex: only if it was approved.
    if (!link.at || (await finishPlex(link, 1)).ok) openSettings('plex', link);
  }

  if (!getProfile()) {
    await chooseProfile(false);
  } else {
    const initialView = getInitialView();
    showView(initialView);
    openFromMessage();
  }
}

// A phone message about one title ends in ?open=tv:123: its page opens over Home.
function openFromMessage() {
  const q = new URLSearchParams(location.search), m = /^(movie|tv):(\d{1,10})$/.exec(q.get('open') || '');
  if (!q.has('open')) return;
  q.delete('open');
  try { history.replaceState(null, '', location.pathname + (q.size ? '?' + q : '') + location.hash); } catch { /* the address stays */ }
  if (m) openDetail({ media: m[1], id: Number(m[2]) });
}

function getInitialView() {
  const hash = (location.hash || '').replace(/^#\/?/, '').toLowerCase().trim();
  const validViews = ['home', 'movies', 'shows', 'ai', 'streaming', 'new', 'boxoffice', 'coming', 'status', 'info', 'live', 'library', 'requests', 'year'];
  if (hash && validViews.includes(hash)) return hash;
  
  try {
    const saved = sessionStorage.getItem('ns_active_view') || localStorage.getItem('ns_active_view');
    if (saved && validViews.includes(saved.toLowerCase())) return saved.toLowerCase();
  } catch {}
  
  return 'home';
}

document.addEventListener('settings:saved', async () => { await fetchBootstrap(); rowsCache = null; showView(currentView); });
document.getElementById('profileBtn')?.addEventListener('click', () => chooseProfile(true));
document.getElementById('bottomProfileBtn')?.addEventListener('click', () => chooseProfile(true));
document.getElementById('refreshBtn')?.addEventListener('click', async () => {
  // First setup, sign-in or the welcome is open: nothing to refresh yet.
  if (document.querySelector('#settings .su, #login:not(.hidden) .lg, .fv')) return;
  const btn = document.getElementById('refreshBtn'); btn.classList.add('spinning');
  try { await api('/api/settings/refresh', { method: 'POST' }); } catch { /* ignore */ }
  rowsCache = null;
  // Searching: refresh the search, never replace it with the page behind it.
  if (search.value.trim()) await runSearch(search.value.trim()); else await showView(currentView, true);
  toast('Refreshed from source', 'ok');
  setTimeout(() => btn.classList.remove('spinning'), 600);
});

const search = document.getElementById('search');
let searchTimer;
// Query whose results are currently painted in #app (null = some other view).
let shownQuery = null;
search.addEventListener('input', () => { clearTimeout(searchTimer); const q = search.value.trim(); if (!q) { shownQuery = null; showView(currentView); return; } searchTimer = setTimeout(() => runSearch(q), 350); });
// Intentional "jump into results" — ONLY on ArrowDown/Enter, so typing (and
// the debounce-triggered re-render after a pause) never steals focus away
// from the input on its own. This is what was causing the "auto-scrolls to a
// movie while I'm still typing/paused" bug on both desktop and mobile.
//
// Only ever targets a card in THIS query's results. It used to grab the first
// .card anywhere in #app, so Enter right after a paste (inside the debounce)
// focused a Home card — and nav.js's document-level Enter handler then
// clicked it, opening an unrelated title.
search.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowDown' && e.key !== 'Enter') return;
  const q = search.value.trim();
  if (!q) return;
  e.preventDefault();
  e.stopPropagation();
  const focusResult = () => { const first = app.querySelector('.search-results-wrap .cast, .search-results-wrap .card'); if (first) setFocus(first); };
  if (shownQuery === q) { focusResult(); return; }
  if (e.key === 'Enter') { clearTimeout(searchTimer); runSearch(q).then((ok) => { if (ok) focusResult(); }); }
});
// Topbar, Bottom nav, and Mobile Drawer sync
// Pre-highlight initial active tab immediately from URL hash or localStorage
try {
  const earlyHash = (location.hash || '').replace(/^#\/?/, '').toLowerCase().trim();
  const earlySaved = sessionStorage.getItem('ns_active_view') || localStorage.getItem('ns_active_view') || '';
  const earlyView = earlyHash || earlySaved;
  const validViews = ['home', 'movies', 'shows', 'ai', 'streaming', 'new', 'boxoffice', 'coming', 'status', 'info', 'live', 'library', 'requests', 'year'];
  if (earlyView && validViews.includes(earlyView) && earlyView !== 'home') {
    document.querySelectorAll('.nav-link, .bottom-nav-item, .drawer-item').forEach((n) => {
      if (n.dataset.view === earlyView) n.classList.add('active');
      else if (n.dataset.view) n.classList.remove('active');
    });
  }
} catch {}

function setupNavigation() {
  const drawer = document.getElementById('drawerOverlay');
  // The drawer never pinned the page. Its menu is shorter than the screen, so
  // it has nothing to scroll itself — iOS hands the whole drag to the document
  // and the page slid up and down behind the open menu (Nick's 2026-10-02
  // recording, 0:59-1:11). Same body pin the modals use, under its own key.
  const openDrawer = () => { if (!drawer) return; drawer.classList.remove('hidden'); applyScrollLock('drawer'); };
  const closeDrawer = () => { if (!drawer) return; drawer.classList.add('hidden'); releaseScrollLock('drawer'); };

  document.getElementById('mobileMenuBtn')?.addEventListener('click', openDrawer);
  document.getElementById('bottomMenuBtn')?.addEventListener('click', openDrawer);
  document.getElementById('drawerCloseBtn')?.addEventListener('click', closeDrawer);
  document.getElementById('drawerBackdrop')?.addEventListener('click', closeDrawer);

  document.getElementById('drawerSettingsBtn')?.addEventListener('click', () => {
    closeDrawer();
    document.getElementById('settingsBtn')?.click();
  });
  document.getElementById('drawerProfileBtn')?.addEventListener('click', () => {
    closeDrawer();
    chooseProfile(true);
  });
  // Phones hide the top-bar ⟳ and ⚙ (see enhance.css) — both live in the drawer.
  document.getElementById('drawerRefreshBtn')?.addEventListener('click', () => {
    closeDrawer();
    document.getElementById('refreshBtn')?.click();
  });
  try {
    if (matchMedia('(max-width: 768px)').matches) document.getElementById('search')?.setAttribute('placeholder', 'Search titles, actors…');
    else {
      // The box takes the room the menu leaves: show the longest hint that fits.
      const box = document.getElementById('search'), hints = [box.placeholder, 'Search titles, actors…', 'Titles, actors…'];
      const ctx = document.createElement('canvas').getContext('2d');
      const pick = () => {
        const c = getComputedStyle(box); ctx.font = `${c.fontWeight} ${c.fontSize} ${c.fontFamily}`;
        const room = box.offsetWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight) - 4;
        box.placeholder = hints.find((h) => ctx.measureText(h).width <= room) || hints[2];
      };
      new ResizeObserver(pick).observe(box);
      document.fonts?.ready.then(pick);
    }
  } catch { /* old browser */ }

  document.querySelectorAll('.nav-link[data-view], .bottom-nav-item[data-view], .drawer-item[data-view]').forEach((b) => {
    b.addEventListener('click', () => {
      const view = b.dataset.view;
      if (view) {
        closeDrawer();
        document.querySelectorAll('.nav-link, .bottom-nav-item, .drawer-item').forEach((n) => {
          if (n.dataset.view === view) n.classList.add('active');
          else if (n.dataset.view) n.classList.remove('active');
        });
        showView(view);
      }
    });
  });
}
setupNavigation();
export async function updateRoleVisibility(force = false) {
  const t = authToken();
  let isAdmin = false;
  // Reuse the boot payload rather than issuing a second /api/auth/me. Pass
  // force:true after anything that can change the caller's role.
  if (!force && bootstrapData) {
    isAdmin = !!bootstrapData.isAdmin;
  } else if (t) {
    try {
      const me = await fetch('/api/auth/me', { headers: { Authorization: 'Bearer ' + t } }).then((r) => r.json());
      isAdmin = me?.user?.role === 'admin';
      if (bootstrapData) bootstrapData.isAdmin = isAdmin;
    } catch { isAdmin = false; }
  }

  // Admin-only navigation views
  const adminViews = ['info', 'live', 'library'];
  document.querySelectorAll('.nav-link, .drawer-item, .bottom-nav-item').forEach((el) => {
    const v = el.dataset.view;
    if (adminViews.includes(v)) {
      el.style.display = isAdmin ? '' : 'none';
    }
  });

  const drawerSettings = document.getElementById('drawerSettingsBtn');
  if (drawerSettings) drawerSettings.style.display = isAdmin ? '' : 'none';
  const topSettings = document.getElementById('settingsBtn');
  if (topSettings) topSettings.style.display = isAdmin ? '' : 'none';

  return isAdmin;
}
const viewScroll = new Map();
// Views paint progressively (rows are staggered in), so the page may not be
// tall enough yet when the render promise resolves. Keep trying for ~1.5s,
// and give up the moment the user scrolls on their own.
function restoreScroll(y, seq) {
  if (!y) return;
  const t0 = Date.now(); let last = -1;
  const tick = () => {
    if (seq !== currentViewSeq) return;
    if (last >= 0 && Math.abs((window.scrollY || 0) - last) > 4) return;   // user took over
    const max = document.documentElement.scrollHeight - window.innerHeight;
    window.scrollTo(0, Math.min(y, Math.max(0, max)));
    last = window.scrollY || 0;
    if (last < y - 2 && Date.now() - t0 < 1500) setTimeout(tick, 80);
  };
  tick();
}
async function showView(view, force = false) {
  const seq = ++currentViewSeq;
  // Navigating away ALWAYS tears down whatever is covering the app. This is
  // the fix for "tapping the nav bar behind an open modal does nothing".
  closeAllOverlays();
  if (['info', 'live', 'library'].includes(view)) {
    const isAdmin = await updateRoleVisibility();
    if (seq !== currentViewSeq) return;
    if (!isAdmin) {
      toast('Admin only', 'bad');
      showView('home');
      return;
    }
  }
  // A different tab starts at its top. Without this the new view inherited
  // the previous one's scroll offset. Refreshing the SAME view keeps its place.
  //
  // Each tab also remembers where it was left (native tab-bar behaviour):
  // the offset is saved on the way out and restored once the view has painted.
  const changed = view !== currentView;
  let restoreY = 0;
  if (changed) {
    viewScroll.set(currentView, window.scrollY || 0);
    restoreY = force ? 0 : (viewScroll.get(view) || 0);
    window.scrollTo(0, 0);
    // Short cross-fade so a tab change is not a hard cut. Opacity only: a
    // transform here would re-anchor every position:fixed child of #app.
    app.classList.remove('view-enter'); void app.offsetWidth; app.classList.add('view-enter');
  }
  currentView = view;
  // Another tab was opened: the old search text no longer describes the page.
  if (search.value) { search.value = ''; shownQuery = null; search.parentElement.querySelector('.search-clear')?.style.setProperty('display', 'none'); }
  stopSlideshow();
  let route = '';
  if (view === 'home') route = '/api/discover/library';
  else if (view === 'movies') route = '/api/discover/movies';
  else if (view === 'tv') route = '/api/discover/tv';
  else if (view === 'new') route = '/api/discover/new';
  else if (view === 'boxoffice') route = '/api/discover/boxoffice';
  else if (view === 'coming') route = '/api/discover/coming';
  else if (view === 'requests') route = '/api/requests';
  
  if (!force && route && hasCache(route)) {
    // SWR: Don't show skeleton, let it render instantly from cache
  } else {
    if (['library', 'year'].includes(view)) { if (changed) app.innerHTML = ''; }   // these draw their own waiting text
    else if (!['info', 'live', 'status'].includes(view)) {
      app.innerHTML = skeleton(view);
    }
  }

  // Remember active view across refreshes & update URL hash seamlessly
  try {
    sessionStorage.setItem('ns_active_view', view);
    localStorage.setItem('ns_active_view', view);
    if (location.hash.replace(/^#\/?/, '').toLowerCase() !== view) {
      history.replaceState(null, '', '#' + view);
    }
  } catch {}

  // Sync active states on top, drawer, and bottom navigation bars
  document.querySelectorAll('.nav-link, .bottom-nav-item, .drawer-item').forEach((n) => {
    if (n.dataset.view === view) n.classList.add('active');
    else if (n.dataset.view) n.classList.remove('active');
  });

  try {
    if (view === 'home') await renderHome(force, seq);
    else if (view === 'movies') await renderCategory('movie', force, seq);
    else if (view === 'shows') await renderCategory('tv', force, seq);
    else if (view === 'streaming') await renderStreaming(force, seq);
    else if (view === 'new') await renderNew(force, seq);
    else if (view === 'boxoffice') await renderBoxOffice(force, seq);
    else if (view === 'coming') await renderComing(force, seq);
    else if (view === 'status') await renderStatus();
  } catch (e) {
    if (seq !== currentViewSeq) return;
    app.innerHTML = '';
    app.appendChild(emptyState('Something went wrong', e.message));
  }

  if (restoreY && seq === currentViewSeq) restoreScroll(restoreY, seq);

  // Announce the settled view. info.js and live.js used to render straight off
  // their own nav click, which fires BEFORE showView finishes its async admin
  // check — so a non-admin got the admin-only panel painted while showView was
  // still on its way to bouncing them back to Home. Listening for this event
  // means they only render once the gate has actually passed.
  if (seq === currentViewSeq) {
    document.dispatchEvent(new CustomEvent('view:changed', { detail: { view } }));
  }
}

window.addEventListener('hashchange', () => {
  const currentHash = (location.hash || '').replace(/^#\/?/, '').toLowerCase().trim();
  const validViews = ['home', 'movies', 'shows', 'ai', 'streaming', 'new', 'boxoffice', 'coming', 'status', 'info', 'live', 'library', 'requests', 'year'];
  if (currentHash && validViews.includes(currentHash) && currentHash !== currentView) {
    showView(currentHash, false);
  }
});
async function getRows(force) { if (rowsCache && !force) return rowsCache; rowsCache = await api('/api/discover/rows' + (force ? '?refresh=1' : '')); return rowsCache; }
async function renderHome(force, seq) {
  // Home pulls from two independent sources: the personalised recommendation
  // engine (/api/discover/home) and the curated TMDB rows (/api/discover/rows).
  // These used to be awaited together, so the slower one gated the entire
  // paint — a cold recommendation build left the user staring at a skeleton
  // for several seconds even though the curated rows were already cached.
  // Now each source paints into its own slot the moment it lands.
  const alive = () => !(seq && seq !== currentViewSeq) && currentView === 'home';
  if (!alive()) return;

  const heroHost = el('div', { id: 'homeHero' });
  const askHost = el('div', { id: 'homeAsk' });
  const persoHost = el('div', { id: 'homePerso' });
  const curatedHost = el('div', { id: 'homeCurated' });
  // Settings › General › Home page. The previous design always has the rows.
  const blocks = !classicTitlePage() && bootstrapData?.ui?.homePage !== 'rows' ? homeBlocks({ ...blockHelpers, query: userQuery() }) : null;
  blocks?.start(alive);
  // The skeleton showView() painted stays up until the first source lands, so
  // the page never flashes empty between the skeleton and real content.
  let hostsMounted = false;
  const mountHosts = () => {
    if (hostsMounted) return;
    hostsMounted = true;
    app.innerHTML = '';
    // Curated BEFORE personalised: "Trending Movies" and "Trending Series" lead
    // the home screen, then the "Because you watched ..." rows.
    //
    // The client filters curated rows with `!isTop(title) && !r.brand`, which
    // drops every provider "· Top 10" row, so buildCuratedRows() effectively
    // contributes exactly those two trending rows here.
    //
    // Order is fixed by the DOM, not by which request resolves first — each
    // source still paints into its own host the moment it lands, so a slow
    // recommendation build cannot delay trending, and a slow TMDB call cannot
    // push the personalised rows to the top.
    app.append(heroHost, askHost, ...(blocks ? [blocks.node, persoHost] : [curatedHost, persoHost]));
  };

  let heroPainted = false;
  let painted = false;
  // Track upstream failures so an outage is not reported as an empty library.
  let upstreamErr = null;
  const paintHero = (items) => {
    if (heroPainted || !items || !items.length) return;
    heroPainted = true;
    heroHost.appendChild(heroSlideshow(items.slice(0, 7)));
  };
  // Render rows a few at a time so a long list never blocks the main thread.
  const stagger = (host, fns, size = 3) => {
    const chunk = (startAt) => {
      const part = fns.slice(startAt, startAt + size);
      if (!part.length) return;
      for (const fn of part) host.appendChild(fn());
      if (startAt + size < fns.length) {
        requestAnimationFrame(() => setTimeout(() => chunk(startAt + size), 20));
      }
    };
    chunk(0);
  };
  const firstPaint = () => {
    if (painted) return;
    painted = true;
    focusFirstCard();
  };

  const homeReq = api('/api/discover/home' + userQuery(force ? 'refresh=1' : ''))
    .catch(() => ({ rows: [] }))
    .then((home) => {
      if (!alive()) return null;
      if (home?.error) upstreamErr = home.error;
      // from: 'mine' = a personal suggestion, see the buttons in titlepage.js.
      const persoRows = (home?.rows || []).filter((r) => r && r.items && r.items.length).map((r) => ({ ...r, items: r.items.map((c) => ({ ...c, from: 'mine' })) }));
      if (persoRows.length || home?.cold) mountHosts();
      paintHero(persoRows[0]?.items);
      const picker = { query: userQuery(), done: () => showView('home', true) };
      if (home?.picks === 'ask') askHost.appendChild(pickBanner(picker));
      if (home?.cold && !persoRows.length && !home.picks) {
        persoHost.appendChild(rowSub(home.reason === 'nobody'
          ? 'Choose who is watching to see suggestions made for them.'
          : 'Nothing watched yet. Watch something in Plex and suggestions made just for you appear here.'));
      }
      if (blocks) blocks.personal(persoRows);
      else stagger(persoHost, persoRows.map((row) => () => rowEl(row.title, row.items, ROW_NOTES[row.kind])));
      if (home?.picks === 'change') askHost.appendChild(changePicks(picker));
      if (persoRows.length) firstPaint();
      return persoRows;
    });

  const curatedReq = getRows(force)
    .catch(() => ({ rows: [] }))
    .then((curated) => {
      if (!alive()) return null;
      if (curated?.error) upstreamErr = curated.error;
      const curatedRows = (curated?.rows || []).filter((r) => r && r.items && r.items.length && !isTop(r.title) && !r.brand);
      if (curatedRows.length) mountHosts();
      // The big pictures on top are personal too: the shared trending titles
      // are only used when this person has no rows of their own.
      homeReq.then((own) => { if (alive() && !own?.length) paintHero(curatedRows[0]?.items); });
      if (blocks) blocks.trending(curatedRows);
      else stagger(curatedHost, curatedRows.map((row) => () => rowEl(row.title, row.items, false, false, row.brand)));
      if (curatedRows.length) firstPaint();
      return curatedRows;
    });

  try {
    const [persoRows, curatedRows] = await Promise.all([homeReq, curatedReq]);
    if (!alive()) return;
    if (!persoRows?.length && !curatedRows?.length) {
      hostsMounted = true;
      app.innerHTML = '';
      app.appendChild(upstreamErr
        ? errorState("Couldn't load your rows", upstreamErr + " — this is usually TMDB or Plex being unreachable, not a problem with your library.", () => showView("home", true))
        : emptyState("Nothing to show yet", "No rows came back. Check that TMDB and Plex are configured in Settings.", true));
    }
  } catch (err) {
    console.error('[home] renderHome error:', err);
    if (!alive() || painted) return;
    hostsMounted = true;
    app.innerHTML = '';
    app.appendChild(emptyState('Something went wrong', err.message || 'Error loading home screen. Tap below to reload.', true));
  }
}

let movieSubTab = 'discover', showSubTab = 'discover';

function renderMovieTabsHeader(activeTab, onSwitch) {
  const head = el('div', { class: 'movies-subtab-header' }, [
    el('div', { class: 'movies-title-wrap' }, [
      el('h2', { class: 'movies-main-title' }, 'Movies'),
      el('div', { class: 'seg movies-seg', role: 'tablist' }, [
        el('button', {
          class: 'seg-btn ' + (activeTab === 'discover' ? 'on' : ''),
          'data-nav': '',
          onclick: () => onSwitch('discover')
        }, 'Discover & Charts'),
        el('button', {
          class: 'seg-btn ' + (activeTab === 'collections' ? 'on' : ''),
          'data-nav': '',
          onclick: () => onSwitch('collections')
        }, 'Collections')
      ])
    ])
  ]);
  return head;
}

async function renderCategory(media, force, seq) {
  if (!classicTitlePage()) {
    const view = media === 'tv' ? 'shows' : 'movies';
    if ((seq && seq !== currentViewSeq) || currentView !== view) return;
    const page = moviesPage(blockHelpers, { media, tab: media === 'tv' ? showSubTab : movieSubTab, force, query: userQuery(), onTab: (t) => { if (media === 'tv') showSubTab = t; else movieSubTab = t; } });
    app.innerHTML = '';
    app.appendChild(page.node);
    await page.start();
    if (seq === currentViewSeq && currentView === view) focusFirstCard();
    return;
  }
  if (media === 'movie') {
    if (movieSubTab === 'collections') {
      if (seq && seq !== currentViewSeq) return;
      if (currentView !== 'movies') return;
      app.innerHTML = '';
      const header = renderMovieTabsHeader(movieSubTab, (tab) => {
        movieSubTab = tab;
        renderCategory('movie', false, currentViewSeq);
      });
      app.appendChild(header);
      const colDiv = el('div', { id: 'moviesColSubView' });
      app.appendChild(colDiv);
      if (window.renderCollectionsView) {
        await renderCollectionsContent(colDiv, force);
      }
      return;
    }

    const [trend, imdb] = await Promise.all([
      api('/api/discover/trending' + (force ? '?refresh=1' : '')),
      api('/api/discover/imdb-top?media=movie' + (force ? '&refresh=1' : ''))
    ]);

    if (seq && seq !== currentViewSeq) return;
    if (currentView !== 'movies') return;

    app.innerHTML = '';
    const header = renderMovieTabsHeader(movieSubTab, (tab) => {
      movieSubTab = tab;
      renderCategory('movie', false, currentViewSeq);
    });
    app.appendChild(header);

    const trlist = trend.movies || [];
    const trItems = trlist.map((c) => normalize(c, 'movie'));
    // Posters first; the banner stays on Home.
    app.appendChild(rowEl('Trending Movies', trItems));
    app.appendChild(rowEl('IMDb Top 250 · Movies', (imdb.items || []).map((c) => ({ ...normalize(c, 'movie'), from: 'imdb' })), false, true));
    focusFirstCard();
    return;
  }

  const [trend, imdb] = await Promise.all([
    api('/api/discover/trending' + (force ? '?refresh=1' : '')),
    api(`/api/discover/imdb-top?media=${media}` + (force ? '&refresh=1' : ''))
  ]);

  if (seq && seq !== currentViewSeq) return;
  if (currentView !== 'shows') return;

  app.innerHTML = '';
  const trlist = trend.tv || [];
  const trItems = trlist.map((c) => normalize(c, media));
  app.appendChild(rowEl('Trending Series', trItems));
  app.appendChild(rowEl('IMDb Top 250 · Series', (imdb.items || []).map((c) => ({ ...normalize(c, media), from: 'imdb' })), false, true));
  focusFirstCard();
}

async function renderCollectionsContent(container, force) {
  container.innerHTML = `
    <div class="collections-view">
      <div class="collections-header">
        <div class="col-head-left">
          <h2 class="col-main-title">Movie Collections & Franchises</h2>
          <p class="col-main-sub">Complete your movie sagas — suggestions based on movies in your Plex library with missing sequels & prequels.</p>
        </div>
      </div>
      <div id="colContent" class="collections-content">
        <div class="col-loading"><span class="sp">⟳</span> Discovering movie collections from your library…</div>
      </div>
    </div>
  `;

  const colBox = container.querySelector('#colContent');
  const data = await api(`/api/discover/collections${force ? '?refresh=1' : ''}`);

  if (data.error || !data.all || !data.all.length) {
    colBox.innerHTML = `<div class="empty-state"><h3>No collections found</h3><p>${escHTML(data.error || 'Ensure TMDB API key is configured.')}</p></div>`;
    return;
  }

  colBox.innerHTML = '';

  if (data.incomplete && data.incomplete.length) {
    const row = createCollectionRowEl('Incomplete in Your Library', 'You own parts of these franchises — one click to complete the entire saga!', data.incomplete);
    if (row) colBox.appendChild(row);
  }

  if (data.popular && data.popular.length) {
    const row = createCollectionRowEl('Popular Franchises & Sagas', 'Acclaimed movie collections and complete universes to binge.', data.popular);
    if (row) colBox.appendChild(row);
  }

  if (data.completed && data.completed.length) {
    const row = createCollectionRowEl('✓ Completed in Your Library', 'Franchises where you already own every single movie!', data.completed);
    if (row) colBox.appendChild(row);
  }
}

function createCollectionRowEl(title, subtitle, collections) {
  if (!collections || !collections.length) return null;
  const section = document.createElement('section');
  section.className = 'col-section';
  section.innerHTML = `
    <div class="col-section-head">
      <h3 class="col-section-title">${title}</h3>
      ${subtitle ? `<span class="col-section-sub">${subtitle}</span>` : ''}
    </div>
    <div class="col-row-scroller"></div>
  `;
  const scroller = section.querySelector('.col-row-scroller');
  collections.forEach(col => {
    const card = createCollectionCardEl(col);
    if (card) scroller.appendChild(card);
  });
  return section;
}

function createCollectionCardEl(col) {
  const card = document.createElement('div');
  card.className = 'collection-card';
  card.setAttribute('data-nav', '');
  card.tabIndex = 0;

  // Aggregate status from individual child movies when direct parent mapping is absent
  const parts = Array.isArray(col.parts) ? col.parts : [];
  const total = typeof col.total === 'number' ? col.total : parts.length;
  const owned = typeof col.owned === 'number' ? col.owned : parts.filter(p => p.inLibrary).length;
  const pending = typeof col.pending === 'number' ? col.pending : parts.filter(p => p.isPending).length;
  const missing = typeof col.missing === 'number' ? col.missing : Math.max(0, total - owned);
  const unrequested = typeof col.unrequested === 'number' ? col.unrequested : Math.max(0, total - owned - pending);
  const pct = total > 0 ? Math.round((owned / total) * 100) : (col.completionPercent || 0);

  const isComplete = total > 0 && owned === total;
  const isPartial = owned > 0 && owned < total;
  const isUnowned = owned === 0;

  let badgeHtml = '';
  if (isComplete) {
    badgeHtml = `<span class="col-badge complete">✓ In Library (${total}/${total})</span>`;
  } else if (isPartial) {
    if (unrequested === 0 && pending > 0) {
      badgeHtml = `<span class="col-badge complete" style="background:rgba(245,197,24,0.88);color:#1a1500;box-shadow:0 2px 8px rgba(245,197,24,0.4);">${owned}/${total} in Library · ${pending} Requested</span>`;
    } else {
      badgeHtml = `<span class="col-badge incomplete">${owned}/${total} in Library · ${unrequested} Missing</span>`;
    }
  } else {
    badgeHtml = `<span class="col-badge unowned">${total} Movies</span>`;
  }

  let statusText = '';
  if (isUnowned) {
    statusText = 'Not in library';
  } else if (isComplete) {
    statusText = `In library (${total}/${total})`;
  } else if (unrequested === 0 && pending > 0) {
    statusText = `${owned} / ${total} in library · ${pending} Requested`;
  } else {
    statusText = `${owned} / ${total} in library`;
  }

  const posterImg = col.poster || col.backdrop || '/favicon.svg';

  card.innerHTML = `
    <div class="col-poster-wrap">
      <img class="col-poster" src="${posterImg}" alt="${col.name}" loading="lazy" />
      <div class="col-gradient-overlay"></div>
      ${badgeHtml}
      <div class="col-progress-wrap">
        <div class="col-progress-bar">
          <i style="width:${pct}%;background:${isComplete ? '#35d07f' : 'linear-gradient(90deg, #2E9BD6, #f5c518)'}"></i>
        </div>
      </div>
    </div>
    <div class="col-info">
      <div class="col-title" title="${col.name}">${col.name}</div>
      <div class="col-meta">${total} Parts · ${statusText}${col.formattedRevenue ? ` · <span style="color:#7ef0b0;font-weight:700;">${col.formattedRevenue}</span>` : ''}</div>
    </div>
  `;

  card.onclick = () => { if (window.openCollectionModal) window.openCollectionModal(col.id); };
  card.onkeydown = (e) => { if (e.key === 'Enter' && window.openCollectionModal) window.openCollectionModal(col.id); };
  return card;
}
async function renderStreaming(force, seq) {
  const media = mediaToggle.streaming || 'movie';
  let data = await api(`/api/discover/streaming?media=${media}` + (force ? '&refresh=1' : '')).catch(() => null);
  if (!data || !data.rows || !data.rows.length) {
    data = await api(`/api/discover/rows?media=${media}` + (force ? '&refresh=1' : '')).catch(() => ({ rows: [] }));
  }
  if (seq && seq !== currentViewSeq) return;
  if (currentView !== 'streaming') return;
  app.innerHTML = '';
  app.appendChild(tabHeader('Top 10 on Streaming', media, (m) => {
    mediaToggle.streaming = m;
    renderStreaming(false, currentViewSeq);
  }));
  const rawRows = (data.rows || []).filter((r) => isTop(r.title));
  // Ensure provider rows are distinct by provider ID / key / brand
  const streamRows = Array.from(
    new Map(rawRows.map((r) => [r.brand || r.title.replace(/ · Top 10$/i, '').trim().toLowerCase(), r])).values()
  );
  if (!streamRows.length) {
    app.appendChild(emptyState(`No ${media === 'tv' ? 'TV series' : 'movie'} streaming charts yet`, data.error || 'Add your TMDB key and region in Settings.', true));
    return;
  }
  if ((streamRows[0]?.items || []).slice(0, 7).length) app.appendChild(heroSlideshow(streamRows[0].items.slice(0, 7)));
  const fns = [];
  for (const row of streamRows) fns.push(() => {
    const node = rowEl(row.title, row.items, false, true, row.brand);
    node.dataset.brand = row.brand || '';
    // Say what each list is: Netflix's is its own chart, the rest are not.
    const note = row.source === 'netflix' ? `Netflix's own chart for ${row.country}, week to ${chartDay(row.week)}` : row.source === 'tmdb' ? 'By popularity on TMDB' : '';
    if (note) node.querySelector('.row-head').appendChild(el('div', { class: 'row-sub' }, note));
    return node;
  });
  const target = streamTarget; streamTarget = null;
  const renderChunk = (start, count) => {
    if (seq && seq !== currentViewSeq) return;
    const chunk = fns.slice(start, start + count);
    for (const fn of chunk) app.appendChild(fn());
    if (start + count < fns.length) requestAnimationFrame(() => setTimeout(() => renderChunk(start + count, count), 20));
    else if (target) requestAnimationFrame(() => {
      const row = app.querySelector(`.row[data-brand="${target}"]`);
      if (row) row.scrollIntoView({ block: 'start' });
    });
  };
  renderChunk(0, 3);
  if (!target) focusFirstCard();
}
const chartDay = (iso) => { try { return new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'long' }); } catch { return iso; } };
// From a title's Top 10 badge: the Streaming tab, at that service's row.
let streamTarget = null;
function openStreaming(media, key) {
  mediaToggle.streaming = media === 'tv' ? 'tv' : 'movie';
  streamTarget = key;
  viewScroll.delete('streaming');
  showView('streaming');
}
async function renderNew(force, seq) {
  const media = mediaToggle.new;
  const data = await api(`/api/discover/new?media=${media}` + (force ? '&refresh=1' : ''));
  if (seq && seq !== currentViewSeq) return;
  if (currentView !== 'new') return;
  app.innerHTML = '';
  app.appendChild(tabHeader('Newly Added', media, (m) => { mediaToggle.new = m; renderNew(false, currentViewSeq); }));
  const rows = data.rows || [];
  if (!rows.length) { app.appendChild(emptyState('Nothing new found', data.error || 'Add your TMDB key and region in Settings.', true)); return; }
  if ((rows[0]?.items || []).slice(0, 7).length) app.appendChild(heroSlideshow(rows[0].items.slice(0, 7)));
      const fns = [];
    for (const row of rows) fns.push(() => rowEl(row.title, row.items, false, false, row.brand));
    const renderChunk = (start, count) => {
      if (seq && seq !== currentViewSeq) return;
      const chunk = fns.slice(start, start + count);
      for (const fn of chunk) app.appendChild(fn());
      if (start + count < fns.length) requestAnimationFrame(() => setTimeout(() => renderChunk(start + count, count), 20));
    };
    renderChunk(0, 3);
  focusFirstCard();
}
// The Box Office tab. From a title's page: `list` ('weekend' | 'alltime') with that film marked.
let boxTab = 'weekend', boxFind = null;
function openBoxOffice(list, id) {
  // The previous design has no "All time" there: it keeps the window.
  if (classicTitlePage() && list === 'alltime') { openAllTime({ id }); return; }
  boxTab = list; boxFind = id;
  viewScroll.delete('boxoffice');
  showView('boxoffice');
}
async function renderBoxOffice(force, seq) {
  if (!classicTitlePage()) {
    const find = boxFind; boxFind = null;
    app.innerHTML = '';
    const page = boxOffice(blockHelpers, { tab: boxTab, find, force, onTab: (t) => { boxTab = t; } });
    app.appendChild(page.node);
    if (!await page.start() && currentView === 'boxoffice' && (!seq || seq === currentViewSeq)) focusFirstCard();
    return;
  }
  const data = await api('/api/discover/boxoffice' + (force ? '?refresh=1' : ''));
  if (seq && seq !== currentViewSeq) return;
  if (currentView !== 'boxoffice') return;
  app.innerHTML = '';
  const realBom = data.source === 'box-office-mojo';
  app.appendChild(el('div', { class: 'row-head' }, [
    el('div', { class: 'row-title' }, 'Box Office · Top 10'),
    el('div', { class: 'row-sub' }, (data.weekOf ? `${data.weekOf}` : '') + (data.region ? ` · ${data.region}` : '') + ' · updates weekly')
  ]));
  if (data.error || !(data.items || []).length) { app.appendChild(emptyState('No box office data', data.error || 'Add your TMDB key in Settings.', true)); return; }
  const items = data.items.map((c) => ({ ...normalize(c, 'movie'), weekend: c.weekend, total: c.total, totalKind: c.totalKind, weeks: c.weeks }));
  if (items.length) app.appendChild(heroSlideshow(items.slice(0, 5)));
  const scroll = el('div', { class: 'row-scroll' });
  items.forEach((it, i) => scroll.appendChild(boxOfficeCard(it, i + 1)));
  app.appendChild(scroll);
  app.appendChild(rowSub((realBom ? '' : '') + (data.note || '')));
  focusFirstCard();
}
function boxOfficeCard(it, rank) {
      const c = el('div', { class: 'card', tabindex: '0', 'data-nav': '', role: 'button', 'aria-label': [it.title, it.year].filter(Boolean).join(', ') });
    if (it.id) {
      c.dataset.id = it.id;
      c.dataset.media = 'movie';
      if (window.imdbObserver) window.imdbObserver.observe(c);
      if (window.mediaStatusCache && window.mediaStatusCache[titleKey('movie', it.id)]) {
        applyCardStatus(c, window.mediaStatusCache[titleKey('movie', it.id)]);
      } else if (window.statusObserver) {
        window.statusObserver.observe(c);
      }
    }
    c.addEventListener('click', () => openDetail(it));
  if (it.poster) c.appendChild(posterImg(it.poster, it.title));
  else c.appendChild(el('div', { class: 'card-fallback' }, it.title || 'No image'));
  c.appendChild(el('div', { class: 'card-rank' }, String(rank)));
  if (it.weekend) c.appendChild(el('div', { class: 'card-badge', style: 'left:8px;right:auto;top:8px;background:rgba(53,208,127,.92);color:#03150b;font-size:12px' }, it.weekend));
  if (it.rating) c.appendChild(el('div', { class: 'card-badge' }, stars(it.rating)));
  const totalLine = it.total ? `${it.total} ${it.totalKind === 'worldwide' ? 'worldwide' : 'total'}` : (it.year || '');
  c.appendChild(el('div', { class: 'card-info' }, [el('div', { class: 'card-name' }, it.title), el('div', { class: 'card-year' }, [it.weeks ? `wk ${it.weeks} · ` : '', totalLine].join(''))]));
  return c;
}
async function renderComing(force, seq) {
  const media = mediaToggle.coming;
  const data = await api(`/api/discover/anticipated?media=${media}` + (force ? '&refresh=1' : ''));
  if (seq && seq !== currentViewSeq) return;
  if (currentView !== 'coming') return;
  app.innerHTML = '';
  app.appendChild(tabHeader('Highly Anticipated', media, (m) => { mediaToggle.coming = m; renderComing(false, currentViewSeq); }));
  const rows = data.rows || [];
  if (!rows.length) { app.appendChild(emptyState('Nothing upcoming yet', data.error || 'Add your TMDB key and region in Settings.', true)); return; }
  if ((rows[0]?.items || []).slice(0, 7).length) app.appendChild(heroSlideshow(rows[0].items.slice(0, 7)));
      const fns = [];
    for (const row of rows) fns.push(() => rowEl(row.title, row.items, false, false, row.brand));
    const renderChunk = (start, count) => {
      if (seq && seq !== currentViewSeq) return;
      const chunk = fns.slice(start, start + count);
      for (const fn of chunk) app.appendChild(fn());
      if (start + count < fns.length) requestAnimationFrame(() => setTimeout(() => renderChunk(start + count, count), 20));
    };
    renderChunk(0, 3);
  focusFirstCard();
}
async function runSearch(q) {
  // Take ownership of #app: bumping the view seq makes any view still loading
  // behind the search (Home's rows, a hero, chunked rows) stop painting and
  // stop calling focusFirstCard() — which yanked focus out of the search box
  // (closing the keyboard on phones) and painted other titles over results.
  const seq = ++currentViewSeq;
  shownQuery = null;
  stopSlideshow(); app.innerHTML = skeleton();
  const found = await api('/api/discover/search?people=1&q=' + encodeURIComponent(q)).catch((e) => ({ error: e.message }));
  // A newer search (or the box being cleared) superseded this one.
  if (seq !== currentViewSeq || search.value.trim() !== q) return false;
  app.innerHTML = '';
  shownQuery = q;
  // A server not restarted since the update still answers with a plain list.
  const results = Array.isArray(found) ? found : (found?.titles || []), people = found?.people || [];
  if (found?.error && !results.length) { app.appendChild(errorState('Search is not available right now', found.error, () => runSearch(q))); return false; }
  if (!results.length && !people.length) { app.appendChild(emptyState('No results for "' + q + '"', 'Try another title, actor or director.')); return false; }
  const wrap = el('div', { class: 'search-results-wrap' });
  wrap.appendChild(el('div', { class: 'search-results-head' }, [
    el('div', { class: 'row-title' }, `Results for "${q}"`),
    el('div', { class: 'row-sub' }, [results.length ? `${results.length} title${results.length === 1 ? '' : 's'}` : '', people.length ? `${people.length} ${people.length === 1 ? 'person' : 'people'}` : ''].filter(Boolean).join(' · ') + ' found')
  ]));
  if (people.length) {
    // Same tiles as the cast rail; a tap opens the person sheet, which lists
    // everything they acted in or directed.
    const rail = el('div', { class: 'cast-row' });
    people.forEach((p) => {
      const job = PS_DEPT[p.department] || p.department;
      const tile = el('div', { class: 'cast', tabindex: '0', 'data-nav': '', role: 'button', 'aria-label': [p.name, job].filter(Boolean).join(', '), title: (p.knownFor || []).join(', ') });
      tile.innerHTML = castTileHTML({ name: p.name, photo: p.photo, character: job });
      tile.addEventListener('click', () => openPerson(p));
      rail.appendChild(tile);
    });
    wrap.appendChild(el('div', { class: 'search-people' }, [el('div', { class: 'search-sub' }, 'People'), railWithArrows(rail)]));
    if (results.length) wrap.appendChild(el('div', { class: 'search-sub search-sub-titles' }, 'Movies & TV'));
  }
  const grid = el('div', { class: 'search-results-grid' });
  results.forEach((it) => grid.appendChild(card(it)));
  // Search cards are larger than rail cards, so give them a srcset: the
  // browser picks w500/w780 on high-DPI screens instead of upscaling w342.
  grid.querySelectorAll('img.card-poster').forEach((im) => {
    const src = im.getAttribute('src');
    if (!src || !/\/t\/p\//.test(src)) return;
    im.srcset = [['w342', 342], ['w500', 500], ['w780', 780]].map(([s, w]) => `${tmdbSized(src, s)} ${w}w`).join(', ');
    im.sizes = '(max-width: 768px) 32vw, 210px';
  });
  wrap.appendChild(grid);
  app.appendChild(wrap);
  return true;
}
async function renderStatus() {
  const s = await api('/api/status');
  app.innerHTML = '';
  app.appendChild(el('div', { class: 'row-head' }, [el('div', { class: 'row-title' }, 'Downloads')]));
  const grid = el('div', { class: 'status-grid' });
  if (s.gluetun) {
    const g = s.gluetun; const ok = !g.error && (g.vpn === 'running' || g.ip);
    const c = el('div', { class: 'status-card', 'data-nav': '', tabindex: '0' });
    c.appendChild(el('div', { class: 'status-head' }, [el('span', { class: 'status-dot ' + (ok ? 'ok' : 'bad') }), el('span', { class: 'status-logo', html: LOGOS.gluetun || '' }), el('span', { class: 'status-name' }, 'Gluetun VPN'), el('span', { class: 'status-sub' }, g.ip || '')]));
    if (g.error) c.appendChild(el('div', { class: 'row-sub' }, g.error));
    else { c.appendChild(el('div', { class: 'vpn-line' }, [el('span', { class: 'vpn-pill' }, ok ? '✓ Protected' : '? Unknown'), el('span', {}, g.country ? `${g.city ? g.city + ', ' : ''}${g.country}` : 'VPN tunnel active')])); c.appendChild(el('div', { class: 'row-sub', style: 'margin-top:8px' }, 'All download traffic is routed through the VPN.')); }
    grid.appendChild(c);
  }
  if (s.sabnzbd) {
    const q = s.sabnzbd; const c = el('div', { class: 'status-card', 'data-nav': '', tabindex: '0' });
    c.appendChild(el('div', { class: 'status-head' }, [el('span', { class: 'status-dot ' + (q.error ? 'bad' : 'ok') }), el('span', { class: 'status-logo', html: LOGOS.sabnzbd || '' }), el('span', { class: 'status-name' }, 'SABnzbd'), el('span', { class: 'status-sub' }, q.error ? '' : `${q.count || 0} in queue`)]));
    if (q.error) c.appendChild(el('div', { class: 'row-sub' }, q.error));
    else { c.appendChild(el('div', { class: 'speed-big' }, [document.createTextNode(q.totalSpeed || (q.speed ? q.speed + 'B/s' : '0 KB/s')), el('small', {}, 'total download speed')])); (q.slots || []).slice(0, 12).forEach((sl) => c.appendChild(downloadRow(sl.name, sl.percent, sl.timeLeft))); if (!(q.slots || []).length) c.appendChild(el('div', { class: 'row-sub' }, 'Idle — queue empty.')); }
    grid.appendChild(c);
  }
  if (!grid.children.length) { app.appendChild(emptyState('No download services connected', 'Configure SABnzbd or Gluetun in Settings.', true)); return; }
  app.appendChild(grid); focusFirstCard();
}
function tabHeader(title, media, onSwitch) {
  const head = el('div', { class: 'row-head', style: 'align-items:center' });
  head.appendChild(el('div', { class: 'row-title' }, title));
  const seg = el('div', { class: 'seg', style: 'margin-left:12px' });
  const mk = (label, val) => el('button', { class: media === val ? 'active' : '', 'data-nav': '', onclick: () => onSwitch(val) }, label);
  seg.appendChild(mk('Movies', 'movie')); seg.appendChild(mk('TV', 'tv'));
  head.appendChild(seg); return head;
}
function heroSlideshow(items) {
  stopSlideshow();
  const node = el('section', { class: 'hero' });
  // w1280 backdrops are ~3.7MB decoded each and there are up to 7 slides.
  // w780 is still 2x on a 375px screen for ~1.4MB.
  const narrow = (() => { try { return matchMedia('(max-width: 768px)').matches; } catch { return false; } })();
  // Pick the TMDB size from the pixels the slide really covers. A 16:9
  // backdrop `cover`-ed into the hero needs (width, or height × 16/9) × DPR
  // pixels across. w1280 on a 2000px desktop hero, or w780 in a tall phone
  // hero at 3× DPR, was being upscaled 1.6–3× — the soft look Nick reported.
  const heroSize = (() => {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const w = window.innerWidth || 1280;
    // Desktop no longer stretches the backdrop across the full width (which
    // cropped a 16:9 picture to its top half on a wide window). The slide is a
    // 16:9 box as tall as the hero, anchored right — see enhance.css — so the
    // pixels needed follow the hero HEIGHT, mirroring that CSS clamp().
    const h = narrow ? Math.max(420, window.innerHeight * 0.56) : Math.max(480, Math.min(window.innerHeight * 0.72, w * 0.46));
    const need = (narrow ? Math.max(w, h * 16 / 9) : Math.min(w, h * 16 / 9)) * dpr;
    return need <= 800 ? 'w780' : need <= 1300 ? 'w1280' : 'original';
  })();
  // Full-size backdrops are ~8–30MB each once decoded, so only the visible
  // slide and the next one hold an image; the rest are filled just before
  // they're shown (and the one after that is warmed in the background).
  const slides = items.map((it, i) => el('div', { class: 'hero-slide' + (i === 0 ? ' on' : '') }));
  // Phones: the hero box is portrait (428x519 on Nick's iPhone = 1284x1557
  // device px). A 16:9 backdrop `cover`-ed into it shows under half its width
  // and even a 1920px original is enlarged ~1.4x — soft. The 2:3 poster
  // (2000x3000 original) fills the same box by DOWNscaling instead. w780 would
  // be enlarged 1.65x at 3x DPR, so above 2x the original is used.
  const portrait = narrow && items.some((it) => it && it.poster);
  if (portrait) node.classList.add('hero-portrait');
  const posterSize = (window.devicePixelRatio || 1) * (window.innerWidth || 400) <= 800 ? 'w780' : 'original';
  const srcOf = (i) => {
    const it = items[i]; if (!it) return null;
    if (portrait && it.poster) return tmdbSized(art[titleKey(it.media, it.id)]?.poster || it.poster, posterSize);
    return it.backdrop ? tmdbSized(it.backdrop, heroSize) : null;
  };
  const loadSlide = (i) => { const sl = slides[i]; const src = srcOf(i); if (sl && src && !sl.dataset.src) { sl.dataset.src = src; sl.style.backgroundImage = `url(${src})`; } };
  const unloadFar = (cur) => slides.forEach((sl, i) => { const d = (i - cur + items.length) % items.length; if (d > 1 && d < items.length - 1 && sl.dataset.src) { sl.style.backgroundImage = ''; delete sl.dataset.src; } });
  slides.forEach((s) => node.appendChild(s));
  // Phones, new design: no buttons, a tap anywhere opens the title. The poster has
  // no writing on it and the title is its own logo, so the name is there once.
  const tap = portrait && document.documentElement.classList.contains('ns-look') && matchMedia('(max-width: 600px)').matches;
  let art = {}, artKnown = !tap, swiped = 0;
  if (tap) { node.classList.add('hero-tap'); node.dataset.bgFixed = '1'; }
  const content = el('div', { class: 'hero-content' });
  const dots = el('div', { class: 'hero-dots' });
  const dotEls = items.map((_, i) => { const d = el('span', { class: 'hero-dot' + (i === 0 ? ' on' : ''), 'data-nav': '', tabindex: '0' }); d.addEventListener('click', () => go(i)); return d; });
  dotEls.forEach((d) => dots.appendChild(d));
  let idx = 0;
  const paint = () => {
    const it = items[idx]; setAmbient(it.backdrop); content.innerHTML = '';
    content.appendChild(tap ? heroName(it, artKnown ? art[titleKey(it.media, it.id)] : null, artKnown) : el('h1', { class: 'hero-title' }, it.title));
    const known = tap && window.mediaStatusCache?.[titleKey(it.media, it.id)];
    content.appendChild(el('div', { class: 'hero-meta' }, [
      it.year ? el('span', {}, it.year) : null,
      it.rating ? el('span', { class: 'tmdb-star-val', style: 'color:var(--gold)' }, stars(it.rating)) : null,
      window.renderImdbInlineBadge ? window.renderImdbInlineBadge(it.imdbRating, it.imdbUrl, it.imdbVotes, it.id, it.media || 'movie', it.title, it.year) : null,
      it.weekend ? el('span', { class: 'vpn-pill' }, it.weekend + ' weekend') : null,
      it.total ? el('span', { class: 'chip' }, `${it.total} ${it.totalKind === 'worldwide' ? 'worldwide' : ''}`) : null,
      el('span', { class: 'chip' }, it.media === 'tv' ? 'TV' : 'Movie'),
      known?.status === 'in_library' ? el('span', { class: 'hero-have' }, 'In library') : known?.status === 'requested' ? el('span', { class: 'hero-asked' }, 'Requested') : null
    ]));
    if (it.overview) content.appendChild(el('p', { class: 'hero-overview' }, it.overview));
    let heroReqBtn = el('button', { class: 'btn btn-accent', 'data-nav': '', onclick: () => openRequestModal(it) }, 'Request');
    if (window.mediaStatusCache && window.mediaStatusCache[titleKey(it.media, it.id)]) {
      const st = window.mediaStatusCache[titleKey(it.media, it.id)];
      if (st.status === 'in_library') {
        heroReqBtn = el('button', { class: 'btn btn-owned', 'data-nav': '', disabled: true, style: 'opacity:0.8;cursor:default;background:rgba(53,208,127,.18);color:#35d07f;border:1px solid rgba(53,208,127,.4)' }, '✔  In Library');
      } else if (st.status === 'requested') {
        heroReqBtn = el('button', { class: 'btn btn-requested', 'data-nav': '', disabled: true, style: 'opacity:0.8;cursor:default;background:rgba(245,197,24,.18);color:#f5c518;border:1px solid rgba(245,197,24,.4)' }, 'Requested');
      }
    }
    // Dots live IN THE FLOW between the overview and the buttons.
    // They used to be a sibling of .hero-content pinned at `bottom: 74px`, a
    // magic number that assumed one specific button height — so they landed on
    // top of the gap between the description and the CTAs and the whole block
    // read as cramped. In-flow, the spacing is deterministic however the
    // overview wraps. `paint()` clears content, so they are re-appended here.
    // Phones: dots in the flow above the buttons (see above). Desktop: they
    // join the arrows bottom-right as one control (‹ • • • ›) — see below.
    if (narrow) content.appendChild(dots);
    if (!tap) content.appendChild(el('div', { class: 'hero-actions' }, [el('button', { class: 'btn btn-primary', 'data-nav': '', onclick: () => openDetail(it), onpointerdown: () => prefetchDetail(it) }, 'Trailer & Details'), heroReqBtn]));
    if (artKnown) { loadSlide(idx); loadSlide((idx + 1) % items.length); unloadFar(idx); }
    // fixes.js pins an inline `opacity: 1` on whichever slide it first sees.
    // That slide then stayed visible underneath every other one whenever its
    // image was loaded, showing through the faded edges of the slide on top.
    slides.forEach((s, i) => { s.classList.toggle('on', i === idx); s.style.opacity = ''; });
    dotEls.forEach((d, i) => d.classList.toggle('on', i === idx));
  };
  const go = (i) => { idx = (i + items.length) % items.length; paint(); restart(); };
  const next = () => go(idx + 1); const prev = () => go(idx - 1);
  const restart = () => { stopSlideshow(); slideTimer = setInterval(next, 6000); };
  node.appendChild(content);
  node.appendChild(el('div', { class: 'hero-arrows' }, [el('button', { class: 'hero-arrow', 'data-nav': '', title: 'Previous', onclick: prev }, '‹'), narrow ? null : dots, el('button', { class: 'hero-arrow', 'data-nav': '', title: 'Next', onclick: next }, '›')]));
  // Swipe left/right to change slide. On phones this replaces the arrows
  // (hidden there): a mostly-horizontal drag of 45px+ moves one slide.
  // Vertical drags fall through to the page scroll untouched.
  let sx = 0, sy = 0, st = 0;
  node.addEventListener('touchstart', (e) => { if (e.touches.length !== 1) return; sx = e.touches[0].clientX; sy = e.touches[0].clientY; st = Date.now(); }, { passive: true });
  node.addEventListener('touchend', (e) => {
    const t = e.changedTouches[0]; if (!t || !st) return;
    const dx = t.clientX - sx, dy = t.clientY - sy; st = 0;
    if (Math.abs(dx) >= 45 && Math.abs(dx) > Math.abs(dy) * 1.4) { swiped = Date.now(); (dx < 0 ? next : prev)(); }
  }, { passive: true });
  if (tap) {
    const other = (e) => e.target.closest('.hero-dots, a');
    node.addEventListener('pointerdown', (e) => { if (!other(e)) prefetchDetail(items[idx]); }, { passive: true });
    node.addEventListener('click', (e) => { if (!other(e) && Date.now() - swiped > 400) openDetail(items[idx]); });
    // Usually known already on the server. Never wait long for it: after that the
    // normal poster shows, and what comes later is for the next slides.
    const show = (got) => { if (artKnown) { if (got) for (const k of Object.keys(got)) if (titleKey(items[idx].media, items[idx].id) !== k) art[k] = got[k]; return; } if (got) art = got; artKnown = true; paint(); };
    api('/api/discover/hero-art?ids=' + items.map((it) => titleKey(it.media, it.id)).join(',')).then((d) => show(d?.art || {})).catch(() => show(null));
    setTimeout(() => show(null), 1200);
  }
  paint(); restart();
  // The slide's Request button used to show "+ Request" for a title that was
  // already requested or in the library until its sheet had been opened. Ask
  // for all slides up front and repaint the one on screen when it is known.
  loadStatuses(items).then((got) => { if (got && node.isConnected) paint(); });
  return node;
}
// The title on a phone slide: its logo when there is one, else its name.
function heroName(it, a, known) {
  const b = el('button', { class: 'hero-open', type: 'button' }, it.title), h = el('h1', { class: 'hero-title' }, [b]);
  if (!known) { h.style.visibility = 'hidden'; return h; }
  if (!a?.logo) return h;
  const img = new Image(); img.crossOrigin = 'anonymous'; img.alt = '';
  const w = Math.round(Math.min(290, 96 * a.ratio)); img.width = w; img.height = Math.round(w / a.ratio);
  img.onload = () => { const tone = logoTone(img); if (!tone) { h.classList.remove('hero-logo'); img.remove(); } else if (tone === 'dark') img.classList.add('to-white'); img.classList.add('in'); };
  img.onerror = () => { h.classList.remove('hero-logo'); img.remove(); };
  h.classList.add('hero-logo'); b.prepend(img); img.src = a.logo;
  return h;
}
function stopSlideshow() { if (slideTimer) { clearInterval(slideTimer); slideTimer = null; } }
// Row with optional streaming brand logo before the title.
const ROW_NOTES = { picked: 'from what you have watched', ready: 'on your Plex, not seen yet' };
function rowEl(title, items, note, ranked, brand) {
  const wrap = el('section', { class: 'row' });
  const titleNode = el('div', { class: 'row-title' });
  const inner = el('div', { class: 'row-title-wrap' });
  const bb = brand ? brandBadge(brand) : null;
  if (bb) inner.appendChild(bb);
  inner.appendChild(el('span', {}, title));
  titleNode.appendChild(inner);
  wrap.appendChild(el('div', { class: 'row-head' }, [titleNode, note ? el('div', { class: 'row-sub' }, note) : null]));
  const scroll = el('div', { class: 'row-scroll' });
  // Cap rail length on phones.
  //
  // The Movies/TV tabs render "IMDb Top 250" as 250 cards in ONE row, 37,020px
  // wide. Every poster stays resident once scrolled past, and even at the new
  // w342 size that rail alone is ~175MB of decoded image RAM — enough to make a
  // phone browser thrash. Nobody flicks 250 posters sideways on a phone anyway;
  // the tail of that rail is cost with no use.
  //
  // Applied in rowEl() so it covers every rail, present and future. Rails that
  // are already short (Home's are ~20) are unaffected.
  const all = items || [];
  const shown = (MOBILE_RAIL_CAP && all.length > MOBILE_RAIL_CAP) ? all.slice(0, MOBILE_RAIL_CAP) : all;
  shown.forEach((it, i) => scroll.appendChild(card(it, ranked ? it.rank || i + 1 : null)));
  if (!all.length) scroll.appendChild(el('div', { class: 'row-sub', style: 'padding:20px' }, 'Nothing here yet.'));
  // Same scroll affordance as the modal rails: arrows for mouse users, edge
  // fade for everyone. Poster rows had neither and no visible scrollbar.
  wrap.appendChild(railWithArrows(scroll));
  return wrap;
}
// Distinguishes a real tap from the tap that stops a momentum fling, and from a
// drag that merely ends on top of a card. Without this, flicking a poster rail
// and putting your finger down to stop it opens whatever card you landed on —
// the "wrong movie opens" complaint. Keyboard/remote activation goes through
// `element.click()`, which is untrusted and has `detail === 0`, so it bypasses
// the gesture guard entirely.
function bindCardActivate(cardEl, onActivate, onPress) {
  let sx = 0, sy = 0, startLeft = 0, rail = null, moved = false;

  cardEl.addEventListener('pointerdown', (e) => {
    sx = e.clientX; sy = e.clientY; moved = false;
    rail = cardEl.closest('.row-scroll, .cast-row');
    startLeft = rail ? rail.scrollLeft : 0;
    if (onPress) onPress();
  }, { passive: true });

  cardEl.addEventListener('pointermove', (e) => {
    if (Math.abs(e.clientX - sx) > 10 || Math.abs(e.clientY - sy) > 10) moved = true;
  }, { passive: true });

  // The browser fires pointercancel when it takes the gesture over to scroll.
  // That is by definition a pan, never a tap, so latch it.
  cardEl.addEventListener('pointercancel', () => { moved = true; }, { passive: true });

  cardEl.addEventListener('click', (e) => {
    if (!e.isTrusted || e.detail === 0) { onActivate(); return; }
    // The rail is still gliding, or the finger travelled: that was a scroll.
    if (moved || (rail && Math.abs(rail.scrollLeft - startLeft) > 4)) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    onActivate();
  });
}

function rowSub(text) { return el('div', { class: 'row-sub', style: 'padding:0 40px 4px' }, text); }
function card(item, rank) {
      const c = el('div', { class: 'card', tabindex: '0', 'data-nav': '', role: 'button', 'aria-label': [item.title, item.year].filter(Boolean).join(', ') });
    if (item.id) {
      const media = item.media === 'tv' || item.media === 'show' || item.first_air_date ? 'tv' : 'movie';
      c.dataset.id = item.id;
      c.dataset.media = media;
      if (window.imdbObserver) window.imdbObserver.observe(c);
      if (window.mediaStatusCache && window.mediaStatusCache[titleKey(media, item.id)]) {
        applyCardStatus(c, window.mediaStatusCache[titleKey(media, item.id)]);
      } else if (window.statusObserver) {
        window.statusObserver.observe(c);
      }
    }
    bindCardActivate(c, () => openDetail(item), () => prefetchDetail(item));
  if (item.poster) c.appendChild(posterImg(item.poster, item.title));
  else {
    // No artwork: a tinted card (hue hashed from the title, so it is stable)
    // with an icon, the title and the year, instead of a flat grey box.
    let h = 0; for (const ch of String(item.title || '')) h = (h * 31 + ch.charCodeAt(0)) % 360;
    const tv = item.media === 'tv' || item.media === 'show';
    c.appendChild(el('div', { class: 'card-fallback card-fallback-art', style: `--fh:${h}` }, [
      el('span', { class: 'cf-ico' }, tv ? '' : ''),
      el('span', { class: 'cf-title' }, item.title || 'Untitled'),
      item.year ? el('span', { class: 'cf-year' }, String(item.year)) : null
    ]));
  }
  if (item.rating) c.appendChild(el('div', { class: 'card-badge' }, stars(item.rating)));
  if (rank) c.appendChild(el('div', { class: 'card-rank' }, String(rank)));
  // Why it is suggested is on the title page; on the poster it covered the rating.
  c.appendChild(el('div', { class: 'card-info' }, [el('div', { class: 'card-name' }, item.title), el('div', { class: 'card-year' }, item.year || '')]));
  if (item.id && window.imdbPaintNow) window.imdbPaintNow(c, item);
  return c;
}
function downloadRow(name, percent, timeLeft) {
  return el('div', { class: 'dl-item' }, [el('div', { class: 'dl-row' }, [el('span', { class: 'dl-name' }, name || 'item'), el('span', { class: 'dl-meta' }, (percent != null ? percent + '%' : '') + (timeLeft ? ' · ' + timeLeft : ''))]), el('div', { class: 'bar' }, [el('i', { style: `width:${percent || 0}%` })])]);
}
// ---------- sheet history ----------
// A title sheet and a person sheet share one modal, and opening one from the
// other simply replaced it — so closing a film opened from an actor's
// filmography dropped you back on the page behind, not on the actor
// (Nick, 2026-11-13). The modal now remembers the chain:
//   Back pill, system Back / Esc, drag-down  -> previous sheet, at the scroll
//                                               position it was left at
//   X or a tap outside                       -> close everything
const modalTrail = [];            // sheets to return to, oldest first
let modalNow = null;              // { kind: 'detail' | 'person', arg }
let modalReturning = false;
let modalRestoreY = 0;
function modalEnter(kind, arg) {
  const modal = document.getElementById('modal'); const cardEl = document.getElementById('modalCard');
  const open = modal && !modal.classList.contains('hidden');
  if (!open) { modalTrail.length = 0; modalNow = null; }
  const same = modalNow && modalNow.kind === kind && modalNow.arg && arg && modalNow.arg.id === arg.id;
  if (open && modalNow && !modalReturning && !same) {
    modalTrail.push({ kind: modalNow.kind, arg: modalNow.arg, y: cardEl ? cardEl.scrollTop : 0 });
    if (modalTrail.length > 12) modalTrail.shift();
  }
  if (!modalReturning) modalRestoreY = 0;
  modalReturning = false;
  modalNow = { kind, arg };
}
function modalBack() {
  const prev = modalTrail.pop();
  if (!prev) { closeModal(); return; }
  modalReturning = true; modalRestoreY = prev.y || 0;
  if (prev.kind === 'alltime') { openAllTime(prev.arg); return; }
  if (prev.kind === 'collection') { window.openCollectionModal(prev.arg.id, prev.arg.name); return; }
  (prev.kind === 'person' ? openPerson : openDetail)(prev.arg);
}
// Called wherever a sheet (re)builds its chrome.
function modalBackBtn(cardEl) {
  if (!modalTrail.length || cardEl.querySelector('.modal-back')) return;
  const prev = modalTrail[modalTrail.length - 1];
  const name = prev && prev.arg ? (prev.arg.label || prev.arg.name || prev.arg.title || '') : '';
  cardEl.appendChild(el('button', { class: 'modal-back', 'data-nav': '', 'aria-label': name ? `Back to ${name}` : 'Back', onclick: modalBack }, [el('span', { 'aria-hidden': 'true' }, '‹'), name ? ` ${name}` : ' Back']));
}
// Final scroll position once a sheet has its real content.
function modalSettle(cardEl) { cardEl.scrollTop = modalRestoreY || 0; modalRestoreY = 0; }

// ---------- detail modal (with ownership badges) ----------
let detailSeq = 0;
function detailPath(item) {
  const media = item.media === 'show' ? 'tv' : item.media || 'movie';
  return `/api/discover/${media}/${item.id}`;
}
// Start the detail request the moment a finger lands on a card, not ~100ms+
// later when the click is finally dispatched. api() de-duplicates, so the
// openDetail() that follows awaits this same request. A touch that turns into
// a scroll costs one request, which then sits in the 5-minute client cache.
function prefetchDetail(item) { if (item && item.id) prefetch(detailPath(item)); }
// Sheet artwork: a phone never needs the `original` backdrop behind a 16:9 box.
function sheetArt(o) {
  const narrow = (() => { try { return matchMedia('(max-width: 768px)').matches; } catch { return false; } })();
  const src = o.backdrop || o.poster;
  return src ? tmdbSized(src, narrow ? HERO_BACKDROP_SIZE_MOBILE : 'w1280') : null;
}
// Everything the card already carries, laid out exactly like the final sheet
// (same hero box, same title/meta/overview classes) so hydration swaps content
// in place instead of resizing the sheet.
// Which movie / series page to draw: Settings › General (app.titlePage). The
// new one lives in titlepage.js; 'classic' is the page below, kept complete so
// the change can be undone with one switch.
const classicTitlePage = () => bootstrapData?.ui?.titlePage === 'classic';
// "Not interested" and "Seen it", per profile: asked once, then kept up to date here.
let notWanted = null;
const notInterested = {
  async load() {
    const who = userQuery();
    if (!notWanted || notWanted.who !== who) {
      const r = await api('/api/discover/not-interested' + who);
      if (!Array.isArray(r?.titles)) throw new Error(r?.error || 'no answer');
      notWanted = { who, no: new Set(r.titles), seen: new Set(r.seen || []) };
    }
    return notWanted;
  },
  async set(media, id, on, kind = 'no', title = '') {
    const mine = await this.load();
    const r = await api('/api/discover/not-interested' + userQuery(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ media, id, on, kind }) });
    if (!r?.ok) throw new Error(r?.error || 'not saved');
    mine[kind][on ? 'add' : 'delete'](`${media}:${id}`);
    if (kind === 'seen') traktSeen({ media, id, title }, on);
    const hide = mine.no.has(`${media}:${id}`) || mine.seen.has(`${media}:${id}`);
    // The browser's own copy of Home still has it.
    clearApiCache('/api/discover/home'); clearApiCache('/api/discover/not-interested');
    document.dispatchEvent(new CustomEvent('taste:changed', { detail: { media, id, hide } }));
    // Hidden, not removed, so pressing it again brings the poster back.
    document.querySelectorAll(`#homePerso .card[data-media="${media}"][data-id="${id}"]`).forEach((c) => { c.hidden = hide; c.style.display = hide ? 'none' : ''; });
  }
};
document.addEventListener('trakt:changed', () => clearApiCache('/api/discover/'));
// What the blocks on Home (homeblocks.js) need from here.
const blockHelpers = {
  normalize: (c, m) => normalize(c, m), openCollection: (id, name) => window.openCollectionModal?.(id, name),
  openDetail: (i) => openDetail(i), prefetchDetail: (i) => prefetchDetail(i), request: (i) => openRequestModal(i),
  activate: (...a) => bindCardActivate(...a), rail: (n) => railWithArrows(n), sized: (u, s) => tmdbSized(u, s), logoTone: (i) => logoTone(i),
  status: (media, id) => window.mediaStatusCache?.[titleKey(media, id)], loadStatuses: (l) => loadStatuses(l),
  mark: (c, on, kind) => notInterested.set(c.media, c.id, on, kind, c.title), traktSeen,
  forgetMarks: () => { notWanted = null; clearApiCache('/api/discover/home'); clearApiCache('/api/discover/not-interested'); },
  calm: () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } }
};
const titleHelpers = {
  notInterested,
  openRequestModal: (i) => openRequestModal(i),
  openPerson: (p) => openPerson(p),
  makersTitle: (d) => makersTitle(d),
  openDetail: (i) => openDetail(i),
  openAllTime: (from) => openAllTime(from),
  openStreaming: (media, key) => openStreaming(media, key),
  openBoxOffice: (list, id) => openBoxOffice(list, id),
  tile: (m) => personTile(m),
  isAdmin: () => !!(bootstrapData && (bootstrapData.isAdmin || !bootstrapData.auth?.enabled)),
  normalize: (c, m) => normalize(c, m),
  railWithArrows: (n) => railWithArrows(n),
  sheetArt: (o) => sheetArt(o),
  SONARR_LOGO
};
// The collection window is a sheet like the others: Back returns to the film it
// was opened from (collections.js calls this).
window.nsSheet = { classic: () => classicTitlePage(), isAdmin: () => titleHelpers.isAdmin(), enter: modalEnter, back: modalBackBtn, close: () => closeModal(), settle: modalSettle, isTop: (kind, id) => !!modalNow && modalNow.kind === kind && String(modalNow.arg?.id) === String(id) };
function renderDetailShell(cardEl, item, media) {
  cardEl.innerHTML = '';
  if (!classicTitlePage()) {
    cardEl.appendChild(el('button', { class: 'modal-close', 'data-nav': '', 'aria-label': 'Close', onclick: closeModal }, '✕'));
    modalBackBtn(cardEl);
    renderTitlePage(cardEl, { id: item.id, media, title: item.title, year: item.year, rating: item.rating, overview: item.overview, poster: item.poster, backdrop: item.backdrop }, item, titleHelpers, { loading: true });
    cardEl.scrollTop = 0;
    return;
  }
  cardEl.appendChild(el('button', { class: 'modal-close', 'data-nav': '', onclick: closeModal }, '✕'));
  modalBackBtn(cardEl);
  const hero = el('div', { class: 'modal-video modal-shell-hero' });
  const art = sheetArt(item);
  if (art) hero.style.backgroundImage = `url(${art})`;
  cardEl.appendChild(hero);
  cardEl.appendChild(el('div', { class: 'modal-body modal-shell' }, [
    el('div', { class: 'title-row' }, [el('h2', { class: 'modal-title', style: 'margin:0' }, item.title || '')]),
    el('div', { class: 'modal-meta' }, [
      item.year ? el('span', {}, String(item.year)) : null,
      item.rating ? el('span', { class: 'tmdb-star-val', style: 'color:var(--gold)' }, stars(item.rating)) : null,
      el('span', { class: 'chip' }, media === 'tv' ? 'TV' : 'Movie'),
      el('span', { class: 'shell-bar', style: 'width:64px' }),
      el('span', { class: 'shell-bar', style: 'width:52px' })
    ]),
    item.why ? el('div', { class: 'why-chip', style: 'position:static;display:inline-block;margin-bottom:12px' }, '' + item.why) : null,
    item.overview
      ? el('p', { class: 'modal-overview' }, item.overview)
      : el('div', { class: 'modal-overview' }, [el('span', { class: 'shell-bar shell-line' }), el('span', { class: 'shell-bar shell-line' }), el('span', { class: 'shell-bar shell-line', style: 'width:62%' })]),
    el('div', { class: 'modal-actions' }, [el('span', { class: 'shell-bar shell-btn' }), el('span', { class: 'shell-bar shell-btn' })])
  ]));
  cardEl.scrollTop = 0;
}
window.openDetail = openDetail;
// Top 20 of all time, from the rank beside a movie's revenue (alltime.js).
async function openAllTime(from = {}) {
  const modal = document.getElementById('modal'); const cardEl = document.getElementById('modalCard');
  modalEnter('alltime', { id: 'top20', label: 'Top 20', from: from.from || from });
  modal.classList.remove('hidden');
  applyScrollLock();
  clearSheetDrag(cardEl);
  enableSheetDrag(cardEl, modalBack);
  document.getElementById('modalBackdrop').onclick = closeModal;
  const seq = ++detailSeq;
  cardEl.innerHTML = '';
  cardEl.scrollTop = 0;
  cardEl.appendChild(el('button', { class: 'modal-close', 'data-nav': '', 'aria-label': 'Close', onclick: closeModal }, '✕'));
  modalBackBtn(cardEl);
  if (await renderAllTime(cardEl, from.from || from, titleHelpers) && seq === detailSeq) modalSettle(cardEl);
}
// live.js draws its cast with the same tiles and needs the same rail + person modal.
window.openPerson = (p) => openPerson(p);
window.railWithArrows = (scrollEl) => railWithArrows(scrollEl);
export async function openDetail(item) {
  const modal = document.getElementById('modal');
  const cardEl = document.getElementById('modalCard');
  modalEnter('detail', item);
  modal.classList.remove('hidden');
  applyScrollLock();
  // The CSS grab bar on mobile now actually does something.
  clearSheetDrag(cardEl);
  enableSheetDrag(cardEl, modalBack);
  document.getElementById('modalBackdrop').onclick = closeModal;
  const media = item.media === 'show' ? 'tv' : item.media || 'movie';
  if (!item.id) { cardEl.innerHTML = `<div style="padding:40px">No TMDB match for "${escHTML(item.title)}".</div>`; return; }
  // Paint the sheet from what the card already knows, THEN fetch. This used to
  // be a bare "Loading…" stub until the detail request returned (0.3-0.9s in
  // Nick's 2026-10-02 recording), after which the sheet jumped to full height.
  // A second open that overtakes this one must win, hence the sequence check.
  const seq = ++detailSeq;
  renderDetailShell(cardEl, item, media);
  const d = await api(detailPath(item));
  if (seq !== detailSeq || modal.classList.contains('hidden')) return;
  if (d.error) { cardEl.innerHTML = `<div style="padding:40px">${escHTML(d.error)}</div>`; return; }

  // Sync status with client cache and existing cards
  if (window.mediaStatusCache) {
    if (d.inLibrary) {
      window.mediaStatusCache[titleKey(media, d.id)] = { status: 'in_library', label: 'In library' };
      cardsOf(media, d.id).forEach((c) => applyCardStatus(c, { status: 'in_library', label: 'In library' }));
    } else if (d.isRequested) {
      window.mediaStatusCache[titleKey(media, d.id)] = { status: 'requested', label: 'Requested' };
      cardsOf(media, d.id).forEach((c) => applyCardStatus(c, { status: 'requested', label: 'Requested' }));
    }
  }

  setAmbient(d.backdrop);
  if (!classicTitlePage()) {
    cardEl.innerHTML = '';
    cardEl.appendChild(el('button', { class: 'modal-close', 'data-nav': '', 'aria-label': 'Close', onclick: closeModal }, '✕'));
    modalBackBtn(cardEl);
    renderTitlePage(cardEl, { ...d, media }, item, { ...titleHelpers, resolveCountries, resolveLanguage });
    modalSettle(cardEl);
    return;
  }
  const media_label = media === 'tv' ? 'TV' : 'Movie';
  cardEl.innerHTML = '';
  cardEl.appendChild(el('button', { class: 'modal-close', 'data-nav': '', onclick: closeModal }, '✕'));
  modalBackBtn(cardEl);
  if (d.trailerKey) {
    // The backdrop stays behind the player and the iframe fades in on load.
    // A cross-origin iframe paints opaque WHITE until its document arrives,
    // which showed as a white flash at the top of every sheet.
    const mv = el('div', { class: 'modal-video', html: `<iframe class="is-loading" src="https://www.youtube.com/embed/${d.trailerKey}?autoplay=0&rel=0&modestbranding=1&playsinline=1" allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>` });
    const art = sheetArt(d);
    if (art) mv.style.backgroundImage = `url(${art})`;
    const frame = mv.querySelector('iframe');
    const reveal = () => frame.classList.remove('is-loading');
    frame.addEventListener('load', reveal, { once: true });
    setTimeout(reveal, 4000);   // never leave the player hidden if `load` is missed
    cardEl.appendChild(mv);
  }
  else { const mh = el('div', { class: 'modal-hero' }); if (d.backdrop) mh.style.backgroundImage = `url(${d.backdrop})`; cardEl.appendChild(mh); }
  // Title row + ownership badges (✓ in library, series status, streaming brand logo).
  const ownBadges = el('div', { class: 'own-badges' });
  if (d.inLibrary) {
    if (d.plexUrl) {
      const libLink = el('a', {
        class: 'own-pill in-lib interactive-lib-pill',
        title: 'Open in Plex Web',
        href: d.plexUrl,
        target: '_blank',
        rel: 'noopener noreferrer'
      }, [
        el('span', { class: 'own-tick' }, ''),
        'Open in',
        el('span', { class: 'open-logo', 'aria-label': 'Plex', html: PLEX_LOGO }),
        el('span', { class: 'lib-ext-icon', style: 'font-size:11px;opacity:0.85;margin-left:3px;' }, '↗')
      ]);
      libLink.setAttribute('aria-label', 'Open in Plex');
      ownBadges.appendChild(libLink);
    } else if (!d.libraryKey) {
      // Only when the In Library button below can't open the details sheet;
      // otherwise this badge just repeated the button.
      ownBadges.appendChild(el('span', { class: 'own-pill in-lib', title: 'In your Plex library' }, [el('span', { class: 'own-tick' }, '✓'), 'In library']));
    }
  }
  // Admin only (the server sends arrUrl to admins only; checked here too in
  // case an admin's cached copy of this sheet is shown to someone else).
  const arrIsAdmin = !!(bootstrapData && (bootstrapData.isAdmin || !bootstrapData.auth?.enabled));
  if (d.arrUrl && arrIsAdmin && /^https?:\/\//i.test(d.arrUrl)) {
    const arrName = d.arrKind === 'sonarr' ? 'Sonarr' : 'Radarr';
    ownBadges.appendChild(el('a', {
      class: 'own-pill arr-pill arr-' + (d.arrKind === 'sonarr' ? 'sonarr' : 'radarr'),
      title: `Open in ${arrName}`,
      href: d.arrUrl,
      target: '_blank',
      rel: 'noopener noreferrer'
    }, [
      'Open in',
      el('span', { class: 'open-logo', html: d.arrKind === 'sonarr' ? SONARR_LOGO : RADARR_LOGO }),
      arrName,
      el('span', { style: 'font-size:11px;opacity:0.85;margin-left:3px;' }, '↗')
    ]));
  }
  if (media === 'tv' && d.seriesStatus) ownBadges.appendChild(el('span', { class: 'own-pill ' + (d.seriesStatus === 'ended' ? 'ended' : 'cont') }, d.seriesStatus === 'ended' ? '■ Ended' : '● Continuing'));
  let streamPill = null;
  if (d.streamingService && window.renderStreamPill) {
    streamPill = window.renderStreamPill(d.streamingService);
  }
  // The studio / service logo sits right next to the title itself, not in the
  // badge row with the "Open in …" buttons (which wraps under the title on a
  // phone) (Nick, 2026-11-14).
  const titleHead = el('div', { class: 'title-head' }, [el('h2', { class: 'modal-title', style: 'margin:0' }, d.title), streamPill]);
  const titleRow = el('div', { class: 'title-row' }, [titleHead, ownBadges]);
  const meta = el('div', { class: 'modal-meta' }, [
    d.year ? el('span', {}, d.year) : null,
    d.runtime ? el('span', {}, d.runtime + ' min') : null,
    d.rating ? el('span', { class: 'tmdb-star-val', style: 'color:var(--gold)' }, stars(d.rating)) : null,
    window.renderImdbInlineBadge ? window.renderImdbInlineBadge(d.imdbRating, d.imdbUrl, d.imdbVotes, d.id, media, d.title, d.year) : null,
    el('span', { class: 'chip' }, media_label),
    ...(d.genres || []).slice(0, 3).map((g) => el('span', { class: 'chip' }, g))
  ]);
  // Episode-% ring right after the IMDb badge (TV only, when owned).
  if (media === 'tv' && d.episodePercent != null) {
    const full = d.episodePercent >= 100;
    const ring = el('span', { class: 'ep-ring' + (full ? ' full' : '') }, [
      el('span', { class: 'ring', style: `--p:${d.episodePercent}` }, [el('i', {}, full ? '✓' : d.episodePercent + '%')]),
      el('span', { class: 'lbl' }, full ? `All ${d.episodesTotal} eps` : `${d.episodesOwned}/${d.episodesTotal} eps`)
    ]);
    meta.appendChild(ring);
  }
      let reqBtn;
    if (d.inLibrary) {
      // Opens the library sheet (files, tracks, subtitles) when Plex gave us the item's key.
      const libKey = d.libraryKey;
      reqBtn = libKey
        ? el('button', { class: 'btn btn-owned', 'data-nav': '', title: 'Show files, audio tracks and subtitles', style: 'cursor:pointer;background:rgba(53,208,127,.18);color:#35d07f;border:1px solid rgba(53,208,127,.4)', onclick: () => window.openLibraryInfo && window.openLibraryInfo({ key: libKey, media, title: d.title, year: d.year, poster: d.poster, backdrop: d.backdrop }) }, [el('span',{},'✔'), '  In Library', el('span', { style: 'margin-left:8px;font-size:12px;opacity:.85' }, 'ⓘ')])
        : el('button', { class: 'btn btn-owned', 'data-nav': '', disabled: true, style: 'opacity:0.8;cursor:default;background:rgba(53,208,127,.18);color:#35d07f;border:1px solid rgba(53,208,127,.4)' }, [el('span',{},'✔'), '  In Library']);
    } else if (d.isRequested) {
      reqBtn = el('button', { class: 'btn btn-requested', 'data-nav': '', disabled: true, style: 'opacity:0.85;cursor:default;background:rgba(245,197,24,.18);color:#f5c518;border:1px solid rgba(245,197,24,.45)' }, [el('span',{},''), '  Requested']);
    } else {
      reqBtn = el('button', { class: 'btn btn-accent', 'data-nav': '', onclick: () => openRequestModal({ ...item, media, title: d.title, backdrop: d.backdrop }) }, 'Request');
    }
    const actions = el('div', { class: 'modal-actions' }, [
      reqBtn,
    d.trailerKey ? el('a', { class: 'btn btn-ghost', 'data-nav': '', href: `https://www.youtube.com/watch?v=${d.trailerKey}`, target: '_blank' }, 'YouTube') : null,
    d.imdbUrl ? el('a', { class: 'btn btn-imdb', 'data-nav': '', href: d.imdbUrl, target: '_blank', rel: 'noopener' }, 'IMDb ↗') : null,
    shareBtn({ title: d.title || item.title, year: d.year || item.year, url: d.imdbUrl || `https://www.themoviedb.org/${media === 'tv' ? 'tv' : 'movie'}/${item.id}` })
  ]);
  let colChip = null;
  if (d.collection) {
    colChip = el('div', {
      class: 'modal-collection-chip',
      'data-nav': '',
      onclick: () => {
        if (window.openCollectionModal) window.openCollectionModal(d.collection.id);
      }
    }, [
      el('span', { class: 'mcol-icon' }, ''),
      el('span', { class: 'mcol-text' }, ['Part of ', el('b', {}, d.collection.name)]),
      el('span', { class: 'mcol-arrow' }, 'View Franchise →')
    ]);
  }

// Native share sheet (iOS/Android); copies the link where there is none.
function shareBtn({ title, year, url }) {
  const canShare = typeof navigator.share === 'function';
  if (!canShare && !navigator.clipboard) return null;
  return el('button', { class: 'btn btn-ghost btn-share', 'data-nav': '', title: 'Share', 'aria-label': 'Share', onclick: async () => {
    const text = year ? `${title} (${year})` : title;
    try {
      if (canShare) await navigator.share({ title: text, text, url });
      else { await navigator.clipboard.writeText(url); toast('Link copied', 'ok'); }
    } catch (e) { if (e && e.name !== 'AbortError') toast('Could not share', 'bad'); }
  } }, canShare ? '↗  Share' : '⧉  Copy link');
}

function resolveCountries(countries) {
  if (!countries || !countries.length) {
    return [{
      iso: 'US',
      name: 'United States',
      flagUrl: 'https://flagcdn.com/w40/us.png',
      flagSrcset: 'https://flagcdn.com/w80/us.png 2x'
    }];
  }
  const rawList = Array.isArray(countries) ? countries : [countries];
  const list = rawList.slice(0, 2);
  return list.map(c => {
    const iso = (typeof c === 'string' ? c : c.iso_3166_1 || c.iso || 'US').toUpperCase();
    let name = (typeof c === 'object' ? c.name : '') || '';
    if (iso && (!name || name === 'United States of America')) {
      try {
        name = new Intl.DisplayNames(['en'], { type: 'region' }).of(iso) || name;
      } catch (e) {}
    }
    if (name === 'United States of America') name = 'United States';
    const cleanIso = (iso || 'us').toLowerCase();
    return {
      iso,
      name: name || iso,
      flagUrl: `https://flagcdn.com/w40/${cleanIso}.png`,
      flagSrcset: `https://flagcdn.com/w80/${cleanIso}.png 2x`
    };
  });
}

function resolveLanguage(langCode, spokenList) {
  const code = String(langCode || 'en').toLowerCase();
  if (spokenList && spokenList.length) {
    const hit = spokenList.find(s => (s.iso_639_1 || '').toLowerCase() === code);
    if (hit && (hit.english_name || hit.name)) return hit.english_name || hit.name;
  }
  try {
    const dn = new Intl.DisplayNames(['en'], { type: 'language' });
    const name = dn.of(code);
    if (name) return name.charAt(0).toUpperCase() + name.slice(1);
  } catch (e) {}
  return code === 'en' ? 'English' : code.toUpperCase();
}

function resolveStudio(companies, streamingService) {
  if (companies && companies.length) {
    const first = companies[0];
    const name = (typeof first === 'string' ? first : first.name);
    if (name) return name;
  }
  if (streamingService && streamingService.name) return streamingService.name;
  return 'N/A';
}

function renderMetadataBlock(d, media) {
  const rows = [];

  const makeRow = (label, valueNode) => {
    return el('div', { class: 'overseerr-meta-row' }, [
      el('div', { class: 'overseerr-meta-label' }, label),
      typeof valueNode === 'string' ? el('div', { class: 'overseerr-meta-value' }, valueNode) : valueNode
    ]);
  };

  // 1. Status
  const status = d.status || (media === 'movie' ? 'Released' : (d.seriesStatus === 'ended' ? 'Ended' : 'Returning Series'));
  rows.push(makeRow('Status', status));

  // 2. Release Date
  const rawDate = d.releaseDate || d.release_date || d.first_air_date || (d.year ? `${d.year}-01-01` : null);
  let formattedDate = 'N/A';
  if (rawDate) {
    try {
      const parts = String(rawDate).split('T')[0].split('-');
      if (parts.length === 3) {
        const y = parseInt(parts[0], 10);
        const m = parseInt(parts[1], 10) - 1;
        const day = parseInt(parts[2], 10);
        const dt = new Date(Date.UTC(y, m, day));
        formattedDate = dt.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
      } else {
        formattedDate = rawDate;
      }
    } catch (e) {
      formattedDate = rawDate;
    }
  }
  const ticketSvg = el('span', {
    class: 'overseerr-ticket-icon',
    html: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5v2m0 4v2m0 4v2M5 5a2 2 0 00-2 2v3a2 2 0 110 4v3a2 2 0 002 2h14a2 2 0 002-2v-3a2 2 0 110-4V7a2 2 0 00-2-2H5z"/></svg>'
  });
  rows.push(makeRow('Release Date', el('div', { class: 'overseerr-meta-value' }, [
    ticketSvg,
    el('span', {}, formattedDate)
  ])));

  // 3. Revenue (movies only or if revenue > 0)
  if (media !== 'tv') {
    const revFormatted = (!d.revenue || d.revenue <= 0) ? '—' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(d.revenue);
    rows.push(makeRow('Revenue', d.revenueRank ? el('div', { class: 'overseerr-meta-value tp-rev' }, [el('span', {}, revFormatted), el('button', { class: 'tp-rank', type: 'button', 'data-nav': '', title: 'Show the top 20 of all time', onclick: () => openAllTime({ id: d.id }) }, `#${Number(d.revenueRank)}`)]) : revFormatted));
  } else if (d.revenue && d.revenue > 0) {
    const revFormatted = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(d.revenue);
    rows.push(makeRow('Revenue', revFormatted));
  }

  // 4. Budget (movies only or if budget > 0)
  if (media !== 'tv') {
    const budFormatted = (!d.budget || d.budget <= 0) ? '—' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(d.budget);
    rows.push(makeRow('Budget', budFormatted));
  } else if (d.budget && d.budget > 0) {
    const budFormatted = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(d.budget);
    rows.push(makeRow('Budget', budFormatted));
  }

  // 5. Original Language
  const langName = resolveLanguage(d.originalLanguage || d.original_language, d.spokenLanguages || d.spoken_languages);
  rows.push(makeRow('Original Language', langName));

  // 6. Production Country
  const countryList = resolveCountries(d.productionCountries || d.production_countries);
  const countryNodes = [];
  countryList.forEach((c, idx) => {
    countryNodes.push(el('span', { class: 'overseerr-country-item' }, [
      el('img', {
        class: 'overseerr-flag-img',
        src: c.flagUrl,
        srcset: c.flagSrcset,
        alt: c.name || c.iso,
        width: '20',
        height: '14',
        loading: 'lazy',
        onerror: "this.style.display='none'"
      }),
      el('span', { class: 'overseerr-country-name' }, c.name)
    ]));
    if (idx < countryList.length - 1) {
      countryNodes.push(el('span', { class: 'overseerr-country-sep' }, ', '));
    }
  });
  const countryValNode = el('div', { class: 'overseerr-meta-value overseerr-countries-val' }, countryNodes);
  rows.push(makeRow('Production Country', countryValNode));

  // 7. Studio
  const studio = resolveStudio(d.productionCompanies || d.production_companies, d.streamingService);
  rows.push(makeRow('Studio', studio));

  // Hide rows that would only say "—" / "N/A" (no revenue, unknown studio…).
  const filled = rows.filter((r) => { const v = (r.lastElementChild || r).textContent.trim(); return v && !/^(—|-|N\/A|Unknown|null|undefined)$/i.test(v); });
  return el('div', { class: 'overseerr-metadata-card' }, filled);
}

  const body = el('div', { class: 'modal-body' }, [
    titleRow,
    d.tagline ? el('div', { class: 'modal-tagline' }, d.tagline) : null,
    meta,
    colChip,
    item.why ? el('div', { class: 'why-chip', style: 'position:static;display:inline-block;margin-bottom:12px' }, '' + item.why) : null,
    el('p', { class: 'modal-overview' }, d.overview || 'No description available.'),
    actions,
    renderMetadataBlock(d, media)
  ]);
  const faces = (label, people) => {
    if (!people || !people.length) return;
    body.appendChild(el('div', { class: 'section-label' }, label));
    const cast = el('div', { class: 'cast-row' });
    people.forEach((p) => {
      // Portrait tile: headshot fills the card, caption rides a scrim on top.
      const cc = el('div', {
        class: 'cast', tabindex: '0', 'data-nav': '', role: 'button',
        'aria-label': !p.character ? p.name : p.as ? `${p.name}, ${p.character}` : `${p.name} as ${p.character}`
      });
      cc.innerHTML = castTileHTML(p);
      cc.addEventListener('click', () => openPerson(p));
      cast.appendChild(cc);
    });
    body.appendChild(railWithArrows(cast));
  };
  faces('Cast · tap an actor', d.cast);
  faces(makersTitle(d), (d.makers || []).map((p) => ({ ...p, as: 'director' })));
  const more = (d.recommendations && d.recommendations.length ? d.recommendations : d.similar) || [];
  if (more.length) { body.appendChild(el('div', { class: 'section-label' }, 'More like this')); const row = el('div', { class: 'cast-row' }); more.forEach((m) => row.appendChild(card(normalize(m, m.media)))); body.appendChild(railWithArrows(row)); }
  cardEl.appendChild(body); modalSettle(cardEl);
}
// Heading over the people who made a title, from what the server says they did.
function makersTitle(d) {
  const m = d.makers || [], made = m.filter((p) => /^Creator/.test(p.character)).length, led = m.filter((p) => /direct|episode/i.test(p.character)).length;
  const word = (s, n) => (n === 1 ? s : s + 's');
  if (!made) return word('Director', led);
  return word('Creator', made) + (led ? ' and ' + word('director', led) : '');
}
// ---------- person sheet ----------
// Rebuilt 2026-12-26: photo and facts in a side column, every title in one
// poster grid with tabs (Known for, In library, All, Films, Series, Coming up,
// Behind the camera). The tabs replaced the poster rails and the separate
// filmography window. What goes in each list is decided on the server, in
// server/services/personview.js.
const PS_DEPT = { Acting: 'Actor', Directing: 'Director', Writing: 'Writer', Production: 'Producer', Sound: 'Composer', Camera: 'Cinematographer', Editing: 'Editor', Creator: 'Creator' };
function psDate(iso, month = 'long') {
  if (!iso) return '';
  try { return new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { day: 'numeric', month, year: 'numeric' }); } catch { return iso; }
}
const PL_CHECK = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5 6.5 12 13 4.5"/></svg>';
// One title. The poster is the standard card, so opening it, prefetching and
// the library / requested status work as everywhere else; its overlays are
// hidden and shown as text underneath instead. Which of "In library",
// "Requested" and the Request button shows is decided in CSS from the card's
// status, because that can arrive (or change, after a request) later.
function personTile(m) {
  if (m.owned && !window.mediaStatusCache[titleKey(m.media, m.id)]) window.mediaStatusCache[titleKey(m.media, m.id)] = { status: 'in_library', label: 'In library' };
  const role = String(m.role || m.job || m.character || '').replace(/^as /, '');
  const eps = m.media === 'tv' && m.episodes > 1 ? `${m.episodes} episodes` : '';
  const sub = [m.when || m.year, role, eps].filter(Boolean).join(', ');
  return el('div', { class: 'pl-it', 'data-rid': String(m.id) }, [
    card(m),
    el('div', { class: 'pl-t', title: m.title }, m.title),
    el('div', { class: 'pl-s', title: sub }, sub),
    el('div', { class: 'pl-f' }, [
      el('span', { class: 'pl-own', html: PL_CHECK + 'In library' }),
      el('span', { class: 'pl-asked' }, 'Requested'),
      el('button', { class: 'pl-req', 'data-nav': '', 'aria-label': `Request ${m.title}`, onclick: () => openRequestModal(m) }, 'Request'),
      el('span', { class: 'pl-r' })
    ])
  ]);
}
// The score a title is sorted by: IMDb when it is known (that is the number
// shown), TMDB's otherwise. null = unrated, always sorted last.
function filmScore(f) {
  const imdb = window.imdbRatingFor ? window.imdbRatingFor(f.id, f.media) : null;
  if (imdb != null) return Number(imdb);
  return f.rating ? Number(f.rating) : null;
}
const PL_SORTS = [
  ['new', 'Newest'], ['old', 'Oldest'], ['pop', 'Most popular'], ['top', 'Top rated'], ['low', 'Lowest rated'], ['az', 'A–Z']
];
function plCompare(mode) {
  const date = (f) => f.date || '';
  const byScore = (dir) => (a, b) => {
    const x = filmScore(a), y = filmScore(b);
    if (x == null && y == null) return date(b).localeCompare(date(a));
    if (x == null) return 1; if (y == null) return -1;
    return dir * (y - x) || date(b).localeCompare(date(a));
  };
  if (mode === 'old') return (a, b) => (date(a) || '9999').localeCompare(date(b) || '9999');   // undated last
  if (mode === 'top') return byScore(1);
  if (mode === 'low') return byScore(-1);
  if (mode === 'pop') return (a, b) => (b.popularity || 0) - (a.popularity || 0);
  if (mode === 'az') return (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
  return (a, b) => (date(b) || '9999').localeCompare(date(a) || '9999');                        // newest first
}
async function openPerson(person) {
  const modal = document.getElementById('modal'); const cardEl = document.getElementById('modalCard');
  modalEnter('person', person);
  modal.classList.remove('hidden');
  applyScrollLock();
  clearSheetDrag(cardEl);
  enableSheetDrag(cardEl, modalBack);
  document.getElementById('modalBackdrop').onclick = closeModal;
  // Shell first: the name is already known, so the sheet opens at its final
  // shape instead of a bare "Loading…".
  cardEl.innerHTML = '';
  cardEl.appendChild(el('button', { class: 'modal-close', 'data-nav': '', onclick: closeModal }, '✕'));
  modalBackBtn(cardEl);
  const bar = (w, h, mt = 0) => el('div', { class: 'shell-bar', style: `width:${w};height:${h}px;margin-top:${mt}px` });
  cardEl.appendChild(el('div', { class: 'pl pl-loading' }, [
    el('aside', { class: 'pl-side' }, [el('div', { class: 'pl-side-in' }, [
      el('div', { class: 'pl-photo ph' }), el('div', { class: 'pl-id' }, [el('h2', { class: 'pl-name' }, person.name || ' '), bar('40%', 14, 8)])
    ])]),
    el('div', { class: 'pl-main' }, [bar('70%', 32), el('div', { class: 'pl-grid', style: 'margin-top:22px' }, Array.from({ length: 10 }, () => el('div', { class: 'shell-bar pl-ghost' })))])
  ]));
  const seq = ++detailSeq;
  const p = await api('/api/discover/person/' + person.id);
  if (seq !== detailSeq) return;                      // another sheet was opened meanwhile
  if (!p || p.error) { cardEl.querySelector('.pl')?.remove(); cardEl.appendChild(el('div', { style: 'padding:48px 32px' }, (p && p.error) || 'Could not load this person.')); return; }

  // ---- side column: photo, facts, biography
  const counts = p.counts || {};
  const soon = [...(p.upcoming || []).map((m) => ({ ...m, when: psDate(m.date, 'short') })), ...(p.announced || []).map((m) => ({ ...m, when: 'No date yet' }))];
  const facts = el('dl', { class: 'pl-facts' });
  const fact = (k, v) => { if (v) { facts.appendChild(el('dt', {}, k)); facts.appendChild(el('dd', {}, v)); } };
  const age = p.age != null ? ` (${p.age})` : '';
  fact('Born', p.birthday ? psDate(p.birthday) + (p.deathday ? '' : age) : '');
  fact('Died', p.deathday ? psDate(p.deathday) + age : '');
  fact('From', p.place);
  fact('Library', `${counts.library || 0} of ${(p.filmography || []).length + soon.length} titles`);
  if (p.imdbUrl) fact('Links', el('a', { class: 'pl-link', 'data-nav': '', href: p.imdbUrl, target: '_blank', rel: 'noopener', 'aria-label': 'IMDb', html: brandSvg('imdb', 18) }));
  const side = el('div', { class: 'pl-side-in' }, [
    p.photo ? el('img', { class: 'pl-photo', src: p.photo, alt: p.name, decoding: 'async' }) : el('div', { class: 'pl-photo ph', 'aria-hidden': 'true' }, (p.name || '?').trim().charAt(0)),
    el('div', { class: 'pl-id' }, [el('h2', { class: 'pl-name' }, p.name), p.department ? el('div', { class: 'pl-role' }, PS_DEPT[p.department] || p.department) : null]),
    facts
  ]);
  if (p.biography) {
    const long = p.biography.length > 220;
    const bio = el('p', { class: 'pl-bio' + (long ? ' clamp' : '') }, p.biography);
    side.appendChild(bio);
    if (long) {
      const more = el('button', { class: 'pl-more', 'data-nav': '', 'aria-expanded': 'false', onclick: () => { const open = bio.classList.toggle('clamp') === false; more.textContent = open ? 'Show less' : 'Read more'; more.setAttribute('aria-expanded', open ? 'true' : 'false'); } }, 'Read more');
      side.appendChild(more);
    }
  }

  // ---- the lists behind the tabs
  const films = p.filmography || [];
  const acting = p.knownFor || [], crew = p.crewKnownFor || [];
  // A director leads with what they made; their few on-screen credits follow.
  const lead = p.primary === 'crew';
  const first = (p.name || '').split(' ')[0];
  const tabs = [
    { k: 'known', label: 'Known for', list: lead ? crew : acting },
    { k: 'directed', label: 'Directed', list: (p.directed || []).length > 1 || !lead ? p.directed || [] : [], sort: true, n: true },
    { k: 'owned', label: 'In library', list: p.inLibrary || [], sort: true, n: true, always: true },
    { k: 'all', label: 'All', list: films, sort: true, n: true },
    { k: 'movie', label: 'Films', list: films.filter((f) => f.media === 'movie'), sort: true, n: true },
    { k: 'tv', label: 'Series', list: films.filter((f) => f.media === 'tv'), sort: true, n: true },
    { k: 'soon', label: 'Coming up', list: soon, n: true },
    { k: 'other', label: lead ? 'Acting' : 'Behind the camera', list: lead && acting.length < 3 ? [] : (lead ? acting : crew) }
  ].filter((t) => t.list.length || t.always);
  // Kept on the person, so it survives going into a title and coming back.
  const state = person.state || (person.state = { tab: null, sort: 'new' });
  // An actor who also directs, opened as the director: start with what they directed.
  if (!state.tab && person.as === 'director' && !lead) state.tab = 'directed';
  if (!tabs.some((t) => t.k === state.tab)) state.tab = (tabs.find((t) => t.list.length) || tabs[0]).k;

  const grid = el('div', { class: 'pl-grid' });
  const empty = el('div', { class: 'pl-empty' }, `Nothing with ${first} in your library yet.`);
  const note = el('span', { class: 'pl-note', role: 'status' });
  const buttons = tabs.map((t) => el('button', { class: 'pl-tab', 'data-nav': '', 'data-k': t.k, onclick: () => { if (state.tab !== t.k) { state.tab = t.k; show(true); } } }, t.n ? [t.label, el('span', {}, String(t.list.length))] : t.label));
  const sort = el('select', { class: 'pl-sort', 'data-nav': '', 'aria-label': 'Sort titles', onchange: () => { state.sort = sort.value; show(true); } }, PL_SORTS.map(([k, label]) => el('option', { value: k }, label)));
  sort.value = state.sort;
  const tabRow = el('div', { class: 'pl-tabs' }, buttons);
  const head = el('div', { class: 'pl-bar' }, [tabRow, note, sort]);

  // Tiles are built once per list and re-ordered after that, so posters that
  // have loaded are not fetched again when the tab or the order changes.
  const tiles = new Map();
  const tile = (m) => { let t = tiles.get(m); if (!t) tiles.set(m, t = personTile(m)); return t; };
  const live = () => seq === detailSeq && cardEl.contains(grid);
  const today = new Date().toISOString().slice(0, 10);
  let turn = 0;
  function rate(t) {
    for (const m of t.list) {
      const out = tiles.get(m)?.querySelector('.pl-r');
      if (!out) continue;
      const imdb = window.imdbRatingFor ? window.imdbRatingFor(m.id, m.media) : null;
      const n = imdb != null ? imdb : (imdb === null ? m.rating : null);
      out.textContent = n ? Number(n).toFixed(1) : '';
      out.title = n ? (imdb != null ? 'IMDb rating' : 'TMDB rating') : '';
      out.classList.toggle('tmdb', imdb == null);
    }
  }
  function order(t) {
    const list = t.sort ? [...t.list].sort(plCompare(state.sort)) : t.list;
    const frag = document.createDocumentFragment();
    list.forEach((m) => frag.appendChild(tile(m)));
    grid.replaceChildren(frag);
    rate(t);
  }
  async function show(moved) {
    const mine = ++turn;
    const t = tabs.find((x) => x.k === state.tab);
    buttons.forEach((b) => { const on = b.dataset.k === t.k; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
    sort.classList.toggle('off', !t.sort || t.list.length < 2);
    order(t);
    empty.classList.toggle('hidden', t.list.length > 0);
    if (moved) {
      const b = buttons.find((x) => x.dataset.k === t.k);
      tabRow.scrollTo({ left: b.offsetLeft - tabRow.offsetLeft - 40, behavior: 'smooth' });
      // Scrolled deep into the previous list: start this one from its top.
      const top = main.offsetTop; if (cardEl.scrollTop > top) cardEl.scrollTop = top;
    }
    // Ratings for the whole list in the background, filled in as they arrive.
    const rated = t.list.filter((f) => f.date && f.date <= today);
    if (!window.imdbPrefetch || !rated.length) { note.textContent = ''; return; }
    const byScore = t.sort && (state.sort === 'top' || state.sort === 'low');
    const waiting = rated.some((f) => window.imdbRatingFor(f.id, f.media) === undefined);
    note.textContent = byScore && waiting ? 'Loading ratings…' : '';
    if (!waiting) return;
    const tick = setInterval(() => { if (live() && mine === turn) rate(t); }, 500);
    await Promise.race([window.imdbPrefetch(rated), new Promise((r) => setTimeout(r, 12000))]);
    clearInterval(tick);
    if (!live() || mine !== turn) return;
    note.textContent = '';
    if (byScore) order(t); else rate(t);
  }

  const main = el('div', { class: 'pl-main' }, [head, grid, empty]);
  cardEl.querySelector('.pl')?.remove();
  cardEl.appendChild(el('div', { class: 'pl' }, [el('aside', { class: 'pl-side' }, side), main]));
  show(false);
  modalSettle(cardEl);
}
function closeModal() {
  modalTrail.length = 0; modalNow = null; modalReturning = false; modalRestoreY = 0;
  const card = document.getElementById('modalCard');
  clearSheetDrag(card);
  card.innerHTML = '';
  document.getElementById('modal').classList.add('hidden');
  releaseScrollLock();
}
document.addEventListener('nav:back', () => {
  const rq = document.getElementById('requestModal');
  if (rq && !rq.classList.contains('hidden')) { closeRequestModal(); return; }
  const modal = document.getElementById('modal');
  if (!modal.classList.contains('hidden')) modalBack();
});
window.openRequestModal = openRequestModal;
async function openRequestModal(item) {
  const media = item.media === 'show' ? 'tv' : item.media || 'movie';
  if (!item.id) { toast('No TMDB match to request', 'bad'); return; }
  let host = document.getElementById('requestModal');
  if (!host) { host = document.createElement('div'); host.id = 'requestModal'; host.className = 'req-overlay'; document.body.appendChild(host); }
  host.classList.remove('hidden');
  applyScrollLock('request');
  host.innerHTML = `<div class="req-backdrop"></div><div class="req-card"><div class="req-loading">Loading options…</div></div>`;
  host.querySelector('.req-backdrop').onclick = closeRequestModal;
  // .req-card is rebuilt on every open, so this binds a fresh element each time.
  enableSheetDrag(host.querySelector('.req-card'), closeRequestModal);
  // Per-season status (in library / requested / pending) comes alongside the
  // options; if it fails, every season falls back to "Not requested", ticked.
  const [opts, seasonInfo] = await Promise.all([
    api('/api/request/options?media=' + media),
    media === 'tv' ? api('/api/request/seasons?tmdbId=' + encodeURIComponent(item.id)).catch(() => null) : null
  ]);
  const seasonState = (seasonInfo && seasonInfo.ok && seasonInfo.seasons) || {};
  const cardEl = host.querySelector('.req-card');
  if (opts.error) { cardEl.innerHTML = requestHeader(media, item) + `<div class="req-body"><div class="req-note bad">${escHTML(opts.error)}</div></div><div class="req-footer"><button class="btn btn-ghost" id="reqCancel">Close</button></div>`; cardEl.style.setProperty('--req-bg', item.backdrop ? `url(${item.backdrop})` : 'none'); host.querySelector('#reqCancel').onclick = closeRequestModal; return; }
  // Load seasons if TV series
  let tvSeasons = item.seasons || [];
  if (media === 'tv' && (!tvSeasons || !tvSeasons.length) && item.id) {
    try {
      const d = await api('/api/discover/tv/' + item.id);
      if (d && d.seasons) tvSeasons = d.seasons;
    } catch {}
  }
  const validSeasons = (tvSeasons || []).filter(s => s.season_number > 0);

  // Only seasons a request would change start ticked and can be switched;
  // what is already there, monitored or waiting for approval is shown as such.
  const SEASON_PILL = {
    available: ['in-lib', 'Available'],
    partial: ['partial', 'Partially available'],
    requested: ['requested', 'Requested'],
    pending: ['pending', 'Pending approval'],
    missing: ['not-req', 'Not requested']
  };
  const seasonRow = (s) => {
    const st = seasonState[s.season_number] || { state: 'missing', requestable: true };
    const [cls, label] = SEASON_PILL[st.state] || SEASON_PILL.missing;
    const count = st.state === 'partial' && st.of ? ` ${st.have}/${st.of}` : '';
    return `
            <div class="req-season-row${st.requestable ? '' : ' is-locked'}" data-season="${s.season_number}">
              <div class="season-row-left">
                <label class="switch-ui">
                  <input type="checkbox" class="season-item-toggle" data-season="${s.season_number}" ${!st.requestable ? 'disabled' : !item.onlySeason || item.onlySeason === s.season_number ? 'checked' : ''} />
                  <span class="switch-slider"></span>
                </label>
                <div class="season-info-meta">
                  <span class="season-main-title">${escHTML(s.name || ('Season ' + s.season_number))}</span>
                  <span class="season-sub-eps mobile-only">${s.episode_count || 0} episodes</span>
                </div>
              </div>
              <span class="stbl-col col-eps desktop-only">${s.episode_count || 0}</span>
              <span class="stbl-col col-status"><span class="req-season-pill ${cls}">${label}${count}</span></span>
            </div>`;
  };
  const requestableCount = validSeasons.filter((s) => (seasonState[s.season_number] || { requestable: true }).requestable).length;
  const nothingToRequest = media === 'tv' && validSeasons.length > 0 && requestableCount === 0;

  let seasonsTableHtml = '';
  if (media === 'tv' && validSeasons.length > 0) {
    seasonsTableHtml = `
      <div class="req-seasons-block">
        <div class="req-seasons-head">
          <div class="season-row-left">
            <label class="switch-ui master-switch">
              <input type="checkbox" id="masterSeasonToggle" ${!requestableCount ? 'disabled' : !item.onlySeason || requestableCount === 1 ? 'checked' : ''} />
              <span class="switch-slider"></span>
            </label>
            <span class="stbl-col col-title">Seasons</span>
          </div>
          <span class="stbl-col col-eps desktop-only">Episodes</span>
          <span class="stbl-col col-status">Status</span>
        </div>
        <div class="req-seasons-list">
          ${validSeasons.map(seasonRow).join('')}
        </div>
      </div>
      ${nothingToRequest ? '<div class="req-note ok">✓ &nbsp;Every season is already in the library, requested or waiting for approval.</div>' : ''}
    `;
  }

  const profileOpts = opts.profiles.map((p) => `<option value="${escHTML(p.id)}" ${p.id == opts.defaultProfileId ? 'selected' : ''}>${escHTML(p.name)}${p.id == opts.defaultProfileId ? ' (Default)' : ''}</option>`).join('');
  const rootOpts = opts.rootFolders.map((f) => `<option value="${escHTML(f.path)}" ${f.path === opts.defaultRootFolder ? 'selected' : ''}>${escHTML(f.label)}${f.path === opts.defaultRootFolder ? ' (Default)' : ''}</option>`).join('');
  const tagChips = opts.tags.map((t) => `<span class="tag-chip" data-tag="${escHTML(t.id)}">${escHTML(t.label)}</span>`).join('');
  // requesterName is plain text (used for the avatar initial); requester is markup.
  const requesterName = String(opts.requestAs ? (opts.requestAs.name || '') : (getProfile()?.name || 'This server'));
  const requester = escHTML(requesterName) + (opts.requestAs?.email ? ` <span class="req-muted">(${escHTML(opts.requestAs.email)})</span>` : '');
  cardEl.style.setProperty('--req-bg', item.backdrop ? `url(${item.backdrop})` : 'none');
  cardEl.innerHTML = `
    ${requestHeader(media, item)}
    <div class="req-body">
      ${nothingToRequest ? '' : `<div class="req-note ${opts.autoApprove ? 'ok' : ''}" style="${opts.autoApprove ? '' : 'background:rgba(245,197,24,.12);color:#f5c518;'}">ⓘ &nbsp;${opts.autoApprove ? 'This request will be approved automatically.' : 'This request will be submitted for admin approval.'}</div>`}
      ${seasonsTableHtml}
      ${opts.simple ? simpleRequestHtml(media, opts) : `<div class="req-adv">Advanced Settings</div>
      <div class="req-grid">
        <div class="req-field"><label>Destination Server</label><select id="reqServer" class="custom-select">${opts.servers.map((s) => `<option value="${escHTML(s.id)}">${escHTML(s.name)}</option>`).join('')}</select></div>
        <div class="req-field"><label>Quality Profile</label><select id="reqProfile" class="custom-select">${profileOpts || '<option>Default</option>'}</select></div>
        <div class="req-field"><label>Root Folder</label><select id="reqRoot" class="custom-select">${rootOpts || '<option>Default</option>'}</select></div>
      </div>
      <div class="req-field"><label>Tags</label>
        <div class="tag-picker" id="reqTags">${tagChips || '<span class="req-muted" style="padding:6px">No tags in ' + escHTML(opts.kind) + ' yet — type to add one.</span>'}</div>
        <input class="tag-input" id="reqNewTag" placeholder="Add a tag and press Enter…" />
      </div>`}
      <div class="req-field"><label>Request As</label><div class="req-as"><span class="req-avatar">${escHTML((requesterName || 'N')[0].toUpperCase())}</span><span>${requester}</span></div></div>
    </div>
    <div class="req-footer"><button class="btn btn-ghost" id="reqCancel">Cancel</button><button class="btn btn-accent" id="reqSubmit">Request</button></div>`;

  // Master and individual season toggle handlers
  const masterTog = cardEl.querySelector('#masterSeasonToggle');
  if (masterTog) {
    masterTog.onchange = () => {
      cardEl.querySelectorAll('.season-item-toggle:not(:disabled)').forEach(t => t.checked = masterTog.checked);
    };
    cardEl.querySelectorAll('.season-item-toggle:not(:disabled)').forEach(t => {
      t.onchange = () => {
        const all = [...cardEl.querySelectorAll('.season-item-toggle:not(:disabled)')];
        const checkedCount = all.filter(x => x.checked).length;
        masterTog.checked = checkedCount === all.length;
      };
    });
  }
  const selected = new Set();
  cardEl.querySelectorAll('.tag-chip').forEach((chip) => chip.addEventListener('click', () => { const id = Number(chip.dataset.tag); if (selected.has(id)) { selected.delete(id); chip.classList.remove('on'); } else { selected.add(id); chip.classList.add('on'); } }));
  const newTags = [];
  const simplePick = wireSimpleRequest(cardEl);
  const newTagInput = cardEl.querySelector('#reqNewTag');
  newTagInput?.addEventListener('keydown', (e) => { if (e.key === 'Enter' && newTagInput.value.trim()) { e.preventDefault(); const label = newTagInput.value.trim(); newTags.push(label); cardEl.querySelector('#reqTags').appendChild(el('span', { class: 'tag-chip on' }, label)); newTagInput.value = ''; } });
  cardEl.querySelector('#reqCancel')?.addEventListener('click', closeRequestModal);
  cardEl.querySelector('#reqCloseBtn')?.addEventListener('click', closeRequestModal);
  cardEl.querySelector('#reqSubmit').onclick = async () => {
    const btn = cardEl.querySelector('#reqSubmit'); btn.disabled = true; btn.textContent = 'Requesting…';
    let selectedSeasons = undefined;
    if (media === 'tv') {
      selectedSeasons = [...cardEl.querySelectorAll('.season-item-toggle:checked')].map(t => Number(t.dataset.season));
      if (!selectedSeasons.length) {
        toast('Please select at least one season to request', 'bad');
        btn.disabled = false;
        btn.textContent = 'Request';
        return;
      }
    }
    const payload = {
      media,
      tmdbId: item.id,
      title: item.title || '',
      poster: item.poster || '',
      qualityProfileId: cardEl.querySelector('#reqProfile')?.value || undefined,
      rootFolder: cardEl.querySelector('#reqRoot')?.value || undefined,
      tags: [...selected],
      newTags,
      seasons: selectedSeasons,
      // Non-admins: quality + type; the server suggests profile and folder.
      ...(opts.simple ? simplePick() : {})
    };
    const r = await api('/api/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    if (r.ok || r.code === 'exists') {
      const statusType = r.code === 'exists' ? 'in_library' : 'requested';
      const labelText = r.code === 'exists' ? 'In library' : 'Requested';
      if (window.mediaStatusCache) {
        window.mediaStatusCache[titleKey(media, payload.tmdbId)] = { status: statusType, label: labelText };
      }
      cardsOf(media, payload.tmdbId).forEach((c) => {
        applyCardStatus(c, { status: statusType, label: labelText });
      });
      if (r.ok) document.dispatchEvent(new CustomEvent('ns:requested', { detail: { id: payload.tmdbId, media, seasons: payload.seasons } }));
    }
    if (r.ok && r.code === 'pending') showRequestResult(cardEl, item, { kind: r.kind, state: 'pending' });
    else if (r.ok) showRequestResult(cardEl, item, { kind: r.kind, state: 'added' });
    else if (r.code === 'exists') showRequestResult(cardEl, item, { kind: r.kind, state: 'exists' });
    else { toast('Request failed: ' + (r.error || 'unknown'), 'bad'); btn.disabled = false; btn.textContent = 'Request'; }
  };
  if (nothingToRequest) { const b = cardEl.querySelector('#reqSubmit'); b.disabled = true; b.textContent = 'Nothing to request'; }
  setTimeout(() => { const f = cardEl.querySelector('#reqProfile') || cardEl.querySelector('.rq-tile.on'); if (f) setFocus(f); }, 80);
}
function showRequestResult(cardEl, item, { kind, state }) {
  const svc = (kind || (item.media === 'tv' || item.media === 'show' ? 'sonarr' : 'radarr')) === 'sonarr' ? 'Sonarr' : 'Radarr';
  let icon, heading, desc, cls;
  if (state === 'pending') {
    icon = ICON.clock; heading = 'Request Submitted'; desc = `"${escHTML(item.title)}" has been submitted for admin approval.`; cls = '';
  } else if (state === 'added') {
    icon = '✓'; heading = 'Added to ' + svc; desc = `"${escHTML(item.title)}" is on its way — downloading soon.`; cls = '';
  } else {
    icon = '✓'; heading = 'Already in your library'; desc = `"${escHTML(item.title)}" is already in ${svc}.`; cls = 'exists';
  }
  cardEl.innerHTML = `${requestHeader(item.media === 'show' ? 'tv' : item.media || 'movie', item)}<div class="req-result"><div class="req-check ${cls}">${icon}</div><h3>${heading}</h3><p>${desc}</p><button class="btn btn-accent" id="reqDone" data-nav>Done</button></div>`;
  const done = cardEl.querySelector('#reqDone'); done.onclick = closeRequestModal; setTimeout(() => setFocus(done), 60);
  // Only this result closes by itself, not a window that was opened after it.
  setTimeout(() => { const h = document.getElementById('requestModal'); if (done.isConnected && h && !h.classList.contains('hidden')) closeRequestModal(); }, 2600);
}
function requestHeader(media, item) {
  return `<div class="req-hero" style="background-image:var(--req-bg)"></div>
  <button type="button" class="modal-close req-modal-close" id="reqCloseBtn" title="Close">✕</button>
  <div class="req-head">
    <div class="req-kicker">Request ${media === 'tv' ? 'Series' : 'Movie'}</div>
    <div class="req-name">${escHTML(item.title || '')}</div>
  </div>`;
}
function closeRequestModal() { const host = document.getElementById('requestModal'); if (host) host.classList.add('hidden'); releaseScrollLock('request'); }
// Wraps a horizontal scroller so mouse users get arrows and everyone gets a
// "there's more" edge fade. Returns the shell to append in the scroller's place.
function railWithArrows(scrollEl) {
  const shell = el('div', { class: 'rail' });
  const mk = (cls, label, glyph) => el('button', {
    class: 'rail-arrow ' + cls, type: 'button', 'data-nav': '', 'aria-label': label, title: label
  }, glyph);
  const prev = mk('prev', 'Scroll left', '‹');
  const next = mk('next', 'Scroll right', '›');
  shell.append(prev, scrollEl, next);

  const sync = () => {
    const max = scrollEl.scrollWidth - scrollEl.clientWidth;
    shell.classList.toggle('no-scroll', max <= 1);
    shell.classList.toggle('at-start', scrollEl.scrollLeft <= 1);
    shell.classList.toggle('at-end', scrollEl.scrollLeft >= max - 1);
  };
  // Hand-rolled easing rather than scrollBy({behavior:'smooth'}). enhance.css
  // forces `scroll-behavior: auto !important` on these rails, and in that state
  // the native smooth scroll was observed to stall after a few pixels. A rAF
  // tween is unaffected by the CSS property and behaves identically everywhere.
  const animate = (delta, ms = 380) => {
    const max = scrollEl.scrollWidth - scrollEl.clientWidth;
    const from = scrollEl.scrollLeft;
    const to = Math.max(0, Math.min(max, from + delta));
    let reduced = false;
    try { reduced = matchMedia('(prefers-reduced-motion: reduce)').matches; } catch {}
    if (reduced || to === from) { scrollEl.scrollLeft = to; sync(); return; }
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / ms);
      scrollEl.scrollLeft = from + (to - from) * (1 - Math.pow(1 - p, 3)); // easeOutCubic
      if (p < 1) requestAnimationFrame(step); else sync();
    };
    requestAnimationFrame(step);
  };
  // Leave a sliver of the current edge tile visible so the jump reads as a pan.
  const nudge = (dir) => animate(dir * Math.max(220, scrollEl.clientWidth * 0.85));
  prev.addEventListener('click', () => nudge(-1));
  next.addEventListener('click', () => nudge(1));
  scrollEl.addEventListener('scroll', sync, { passive: true });
  if (window.ResizeObserver) { try { new ResizeObserver(sync).observe(scrollEl); } catch {} }
  requestAnimationFrame(sync);
  return shell;
}

function isTop(title) { return /· Top 10$/.test(title || '') || /Top 250/.test(title || ''); }
function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
function normalize(c, media) {
  return { id: c.id, media: media || c.media || c.media_type || (c.title ? 'movie' : 'tv'), title: c.title || c.name, year: c.year || (c.release_date || c.first_air_date || '').slice(0, 4), overview: c.overview, poster: c.poster || (c.poster_path ? `https://image.tmdb.org/t/p/w500${c.poster_path}` : null), backdrop: c.backdrop || (c.backdrop_path ? `https://image.tmdb.org/t/p/w1280${c.backdrop_path}` : null), rating: c.rating || c.vote_average, imdbRating: c.imdbRating, why: c.why };
}
function setAmbient(url) {
  if (!url) return;
  // The ambient wash is heavily blurred and scaled, so it never needs more
  // than a small image — this used to hold a second full w1280 decode.
  ambient.style.backgroundImage = `url(${tmdbSized(url, 'w300')})`;
  ambient.style.opacity = '1';
}
// Grey shapes where the page will be: a banner only on the pages that have one.
function skeleton(view) {
  const cards = '<div class="skeleton"></div>'.repeat(Math.min(14, Math.ceil(innerWidth / 150)));
  const row = `<div class="row-head"><div class="skeleton-line"></div></div><div class="skeleton-row">${cards}</div>`;
  const top = ['home', 'streaming', 'new', 'boxoffice', 'coming'].includes(view) ? '<div class="skeleton-hero"></div>' : '<div class="skeleton-top"></div>';
  return `<div class="ns-loading" role="status" aria-label="Loading">${top}${row.repeat(3)}</div>`;
}
function emptyState(title, sub, showSettings) { return el('div', { class: 'empty' }, [el('h3', {}, title), el('p', {}, sub || ''), showSettings ? el('button', { class: 'btn btn-accent', 'data-nav': '', style: 'margin-top:16px', onclick: () => openSettings() }, 'Open Settings') : null]); }
// Upstream failures used to be indistinguishable from "nothing here": routes
// answer 200 with { error, rows: [] }, so a TMDB or Plex outage rendered as an
// empty shelf and read as a broken app. This states what failed and offers a
// real retry.
function errorState(title, detail, onRetry) {
  return el('div', { class: 'empty' }, [
    el('h3', {}, title),
    el('p', {}, detail || ''),
    el('div', { style: 'display:flex;gap:10px;justify-content:center;margin-top:16px;flex-wrap:wrap' }, [
      onRetry ? el('button', { class: 'btn btn-accent', 'data-nav': '', onclick: onRetry }, 'Retry') : null,
      el('button', { class: 'btn', 'data-nav': '', onclick: () => openSettings() }, 'Open Settings')
    ])
  ]);
}
function focusFirstCard() { setTimeout(() => { const a = document.activeElement; if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable)) return; const first = document.querySelector('.hero-actions .btn, .card, .hb-hit, .hb-card[tabindex], .status-card, .seg button'); if (first) setFocus(first); }, 120); }
boot();












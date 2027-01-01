import { menuPlace, setMenuPlace, canChoose } from './menuplace.js';
import { brandSvg } from './logos.js';
import { TRAKT_ICON } from './trakt.js';
export const LOGOS = {
  "tmdb": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 512 512\" width=\"24\" height=\"24\"><defs><linearGradient id=\"tmdbg\" x1=\"0\" x2=\"1\" y1=\"0\" y2=\"1\"><stop offset=\"0%\" stop-color=\"#01b4e4\"/><stop offset=\"100%\" stop-color=\"#90cea1\"/></linearGradient></defs><rect width=\"512\" height=\"512\" rx=\"110\" fill=\"#0d253f\"/><rect x=\"64\" y=\"176\" width=\"384\" height=\"160\" rx=\"80\" fill=\"url(#tmdbg)\"/><text x=\"256\" y=\"285\" font-family=\"'Inter',system-ui,sans-serif\" font-weight=\"900\" font-size=\"92\" fill=\"#0d253f\" text-anchor=\"middle\" letter-spacing=\"4\">TMDB</text></svg>",
  "imdb": "<svg viewBox=\"0 0 192 110\" width=\"28\" height=\"16\" xmlns=\"http://www.w3.org/2000/svg\"><rect width=\"192\" height=\"110\" rx=\"22\" fill=\"#F5C518\"/><text x=\"96\" y=\"82\" font-family=\"'Impact','Arial Black',sans-serif\" font-weight=\"900\" font-size=\"76\" fill=\"#000000\" text-anchor=\"middle\" letter-spacing=\"-2\">IMDb</text></svg>",
  "boxoffice": "<svg viewBox=\"0 0 192 192\" width=\"24\" height=\"24\" xmlns=\"http://www.w3.org/2000/svg\"><rect width=\"192\" height=\"192\" rx=\"42\" fill=\"#1B2438\" stroke=\"rgba(245,197,24,0.4)\" stroke-width=\"8\"/><path d=\"M42 142 L76 90 L110 114 L154 54\" fill=\"none\" stroke=\"#F5C518\" stroke-width=\"14\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><circle cx=\"154\" cy=\"54\" r=\"12\" fill=\"#F5C518\"/></svg>",
  "plex": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 512 512\" width=\"24\" height=\"24\"><rect width=\"512\" height=\"512\" fill=\"#282a2d\" rx=\"15%\"/><path fill=\"#e5a00d\" d=\"m146.4 116 110.1 140-110.1 140h89.8l110.1-140L236.2 116z\"/></svg>",
  "tautulli": "<svg viewBox=\"0 0 300 300\" width=\"24\" height=\"24\" xmlns=\"http://www.w3.org/2000/svg\"><path fill=\"#00BCD4\" d=\"M241.8 215.25c-10.9 0-20.4 6.38-24.8 15.62l-39.4-5.71c-.14-15.07-12.4-27.24-27.5-27.24-5.38 0-10.4 1.55-14.65 4.23l-56-63.41c3.22-4.51 5.13-10.02 5.13-15.98 0-15.19-12.31-27.5-27.5-27.5s-27.5 12.31-27.5 27.5 12.31 27.5 27.5 27.5c4.68 0 9.08-1.17 12.93-3.23l56.56 64.09c-2.54 4.17-4.01 9.06-4.01 14.31 0 15.19 12.31 27.5 27.5 27.5 10.87 0 20.27-6.31 24.73-15.47l39.46 5.73c.23 14.99 12.44 27.07 27.49 27.07 15.19 0 27.5-12.31 27.5-27.5s-12.31-27.5-27.5-27.5z\"/><path fill=\"#E5A00D\" d=\"M241.8 29.75c-15.19 0-27.5 12.31-27.5 27.5 0 7.48 2.99 14.26 7.84 19.22l-60.94 86.11c-3.39-1.49-7.14-2.33-11.08-2.33-15.19 0-27.5 12.31-27.5 27.5 0 2.7.4 5.31 1.13 7.78l-46.31 28.67c-5.03-5.5-12.26-8.95-20.3-8.95-15.19 0-27.5 12.31-27.5 27.5s12.31 27.5 27.5 27.5 27.5-12.31 27.5-27.5c0-2.63-.38-5.17-1.06-7.57l46.4-28.72c5.02 5.41 12.19 8.79 20.15 8.79 15.19 0 27.5-12.31 27.5-27.5 0-6.7-2.4-12.84-6.38-17.61l61.51-86.92c2.84.99 5.88 1.53 9.05 1.53 15.19 0 27.5-12.31 27.5-27.5s-12.31-27.5-27.5-27.5z\"/></svg>",
  "overseerr": "<svg viewBox=\"0 0 24 24\" width=\"24\" height=\"24\" xmlns=\"http://www.w3.org/2000/svg\"><path fill=\"#111827\" d=\"M0 0h24v24H0z\"/><path fill=\"#F97316\" d=\"M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z\"/></svg>",
  "radarr": "<svg viewBox=\"0 0 1024 1024\" width=\"24\" height=\"24\" xmlns=\"http://www.w3.org/2000/svg\"><g transform=\"translate(70, 21)\"><path d=\"M105.302 154.943L112.824 869.492C52.651 877.014 7.52158 846.927 7.52158 786.755L0 192.55C0 4.51106 172.996 -40.6184 278.298 34.5974L812.33 342.982C887.546 395.633 902.589 493.413 864.981 561.107C857.46 508.456 834.895 478.37 789.765 448.284L188.039 109.813C142.91 79.7268 105.302 87.2484 105.302 154.943Z\" fill=\"#ffc230\"/><path d=\"M0 376.079C45.1295 391.122 90.259 383.6 127.867 361.036L744.636 0C782.244 52.651 774.723 105.302 729.593 135.388L210.604 436.251C135.388 473.859 37.6079 436.251 0 376.079Z\" transform=\"translate(60.17 531.02)\" fill=\"#ffc230\"/><path d=\"M0 413.687L368.557 203.083L7.52157 0L0 413.687Z\" transform=\"translate(240.69 282.81)\" fill=\"#ffffff\"/></g></svg>",
  "sonarr": "<svg viewBox=\"0 0 216.7 216.9\" width=\"24\" height=\"24\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M216.7 108.45c0 29.833-10.533 55.4-31.6 76.7-.7.833-1.483 1.6-2.35 2.3-3.466 3.4-7.133 6.484-11 9.25-18.267 13.467-39.367 20.2-63.3 20.2-23.967 0-45.033-6.733-63.2-20.2-4.8-3.4-9.3-7.25-13.5-11.55-16.367-16.266-26.417-35.167-30.15-56.7-.733-4.2-1.217-8.467-1.45-12.8-.1-2.4-.15-4.8-.15-7.2 0-2.533.05-4.95.15-7.25 0-.233.066-.467.2-.7 1.567-26.6 12.033-49.583 31.4-68.95C53.05 10.517 78.617 0 108.45 0c29.933 0 55.484 10.517 76.65 31.55 21.067 21.433 31.6 47.067 31.6 76.9z\" fill=\"#00C8F8\"/><path d=\"M194.65 42.5l-22.4 22.4C159.152 77.998 158 89.4 158 109.5c0 17.934 2.852 34.352 16.2 47.7 9.746 9.746 19 18.95 19 18.95-2.5 3.067-5.2 6.067-8.1 9-.7.833-1.483 1.6-2.35 2.3-2.533 2.5-5.167 4.817-7.9 6.95l-17.55-17.55c-15.598-15.6-27.996-17.1-48.6-17.1-19.77 0-33.223 1.822-47.7 16.3-8.647 8.647-18.55 18.6-18.55 18.6-3.767-2.867-7.333-6.034-10.7-9.5-2.8-2.8-5.417-5.667-7.85-8.6 0 0 9.798-9.848 19.15-19.2 13.852-13.853 16.1-29.916 16.1-47.85 0-17.5-2.874-33.823-15.6-46.55-8.835-8.836-21.05-21-21.05-21 2.833-3.6 5.917-7.067 9.25-10.4 2.934-2.867 5.934-5.55 9-8.05L61.1 43.85C74.102 56.852 90.767 60.2 108.7 60.2c18.467 0 35.077-3.577 48.6-17.1 8.32-8.32 19.3-19.25 19.3-19.25 2.9 2.367 5.733 4.933 8.5 7.7 3.467 3.533 6.65 7.183 9.55 10.95z\" fill=\"#182433\"/><circle cx=\"108.4\" cy=\"108.4\" r=\"28\" fill=\"#00C8F8\"/></svg>",
  "sabnzbd": "<svg viewBox=\"0 0 608 608\" width=\"24\" height=\"24\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M121.86 23.913h363.604v266.135h97.89l-279.69 293.667L23.97 290.048h97.89V23.913z\" fill=\"#FFB300\"/><path d=\"M303.664 583.797L122.274 23.975h362.78l-181.39 559.822z\" fill=\"#FFCA28\"/><path d=\"M200.157 512.87H50.46v-31.503h88.824v-27.95H50.46v-90.48h149.697V394.2h-88.823v27.95h88.823v90.718zm88.823-31.503h27.95v-27.95h-27.95v27.95zm88.824 31.503H228.107v-90.718h88.823v-27.95h-88.823v-31.266h149.697V512.87zm88.823-31.503h27.95v-87.165h-27.95v87.165zm-60.874 31.503V303.72h60.874v59.216h88.823V512.87H405.753z\" fill=\"#FFFFFF\"/></svg>",
  "gluetun": "<svg viewBox=\"0 0 100 100\" width=\"24\" height=\"24\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M50 8 L88 24 L88 56 C88 76 50 94 50 94 C50 94 12 76 12 56 L12 24 Z\" fill=\"#0E1626\" stroke=\"#2563EB\" stroke-width=\"6\" stroke-linejoin=\"round\"/><path d=\"M50 30 C38 30 28 40 28 52 C28 64 38 74 50 74 C58 74 65 68 68 60 L50 60 L50 48 L76 48 C76 49.5 76 51 76 52 C76 68 64 82 50 82 C33 82 20 68 20 52 C20 35 33 22 50 22 C59 22 67 26 73 32 L64 41 C60 37 55 30 50 30 Z\" fill=\"#38BDF8\"/></svg>",
  "ai": "<svg viewBox=\"0 0 192 192\" width=\"24\" height=\"24\" xmlns=\"http://www.w3.org/2000/svg\"><defs><linearGradient id=\"aig\" x1=\"0\" y1=\"0\" x2=\"1\" y2=\"1\"><stop offset=\"0%\" stop-color=\"#A855F7\"/><stop offset=\"100%\" stop-color=\"#6366F1\"/></linearGradient></defs><rect width=\"192\" height=\"192\" rx=\"42\" fill=\"#1E1833\"/><path d=\"M96 32 L112 80 L160 96 L112 112 L96 160 L80 112 L32 96 L80 80 Z\" fill=\"url(#aig)\"/><circle cx=\"150\" cy=\"42\" r=\"10\" fill=\"#C084FC\"/></svg>",
  "users": "<svg viewBox=\"0 0 192 192\" width=\"24\" height=\"24\" xmlns=\"http://www.w3.org/2000/svg\"><rect width=\"192\" height=\"192\" rx=\"42\" fill=\"#1E2238\"/><circle cx=\"80\" cy=\"70\" r=\"24\" fill=\"#818CF8\"/><path d=\"M42 140 C42 116 60 102 80 102 C100 102 118 116 118 140 Z\" fill=\"#818CF8\"/><circle cx=\"128\" cy=\"70\" r=\"18\" fill=\"#A5B4FC\" opacity=\"0.8\"/><path d=\"M118 110 C128 112 144 120 144 140\" fill=\"none\" stroke=\"#A5B4FC\" stroke-width=\"10\" stroke-linecap=\"round\" opacity=\"0.8\"/></svg>",
  "telegram": "<svg viewBox=\"0 0 24 24\" width=\"24\" height=\"24\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm4.64 6.8c-.15 1.58-.8 5.42-1.13 7.19-.14.75-.42 1-.68 1.03-.58.05-1.02-.38-1.58-.75-.88-.58-1.38-.94-2.23-1.5-.99-.65-.35-1.01.22-1.59.15-.15 2.71-2.48 2.76-2.69a.2.2 0 00-.05-.18c-.06-.05-.14-.03-.21-.02-.09.02-1.49.95-4.22 2.79-.4.27-.76.41-1.08.4-.36-.01-1.04-.2-1.55-.37-.63-.2-1.12-.31-1.08-.66.02-.18.27-.36.74-.55 2.92-1.27 4.86-2.11 5.83-2.51 2.78-1.16 3.35-1.36 3.73-1.36.08 0 .27.02.39.12.1.08.13.19.14.27-.01.06.01.24 0 .38z\" fill=\"#fff\"/></svg>",
  "general": "<svg viewBox=\"0 0 192 192\" width=\"24\" height=\"24\" xmlns=\"http://www.w3.org/2000/svg\"><rect width=\"192\" height=\"192\" rx=\"42\" fill=\"#1B2333\"/><path d=\"M96 68 A28 28 0 1 0 96 124 A28 28 0 1 0 96 68 Z M96 32 L104 50 L126 42 L132 64 L154 64 L148 86 L164 96 L148 106 L154 128 L132 128 L126 150 L104 142 L96 160 L88 142 L66 150 L60 128 L38 128 L44 106 L28 96 L44 86 L38 64 L60 64 L66 42 L88 50 Z\" fill=\"#94A3B8\"/></svg>"
};
// The brands' own artwork in place of the hand-drawn versions above.
LOGOS.imdb = brandSvg('imdb', 15);
LOGOS.trakt = TRAKT_ICON;
LOGOS.tmdb = brandSvg('tmdb', 20);
LOGOS.radarr = brandSvg('radarr', 24);

// settings.js — the Settings window: a list of pages on the left, the chosen page
// on the right. On a phone the list comes first and a page opens over it.
import { toast , escHTML} from './util.js';
import { loadWatchlist } from './settings-watchlist.js';
import { signInToPlex, finishPlex, chooseServer } from './plexlink.js';

const TABS = [
  { group: 'Movies and series', items: [
    { id: 'tmdb', label: 'TMDB', desc: 'Titles, posters, cast and where to watch.' },
    { id: 'imdb', label: 'IMDb', desc: 'IMDb scores and the Top 250 lists.' },
    { id: 'trakt', label: 'Trakt', desc: 'What people watched elsewhere, both ways.' },
    { id: 'boxoffice', label: 'Box office', desc: 'Which country the box office page shows.' }
  ]},
  { group: 'Plex', items: [
    { id: 'plex', label: 'Plex', desc: 'Your server and the libraries NickSeer checks.' },
    { id: 'watchlist', label: 'Watchlist requests', desc: "Turn your friends' Plex watchlists into requests." },
    { id: 'tautulli', label: 'Tautulli', desc: 'Who is watching now, and watch history.' }
  ]},
  { group: 'Downloads', items: [
    { id: 'radarr', label: 'Radarr', desc: 'Where approved movies are sent.' },
    { id: 'sonarr', label: 'Sonarr', desc: 'Where approved series are sent.' },
    { id: 'sabnzbd', label: 'SABnzbd', desc: 'Shows the download queue and speed.' },
    { id: 'gluetun', label: 'Gluetun', desc: 'Shows whether your VPN is connected.' }
  ]},
  { group: 'Messages', items: [
    { id: 'telegram', label: 'Telegram', desc: 'Get a message when something is requested or ready.' },
    { id: 'discord', label: 'Discord', desc: 'Post requests and updates to a Discord channel.' },
    { id: 'overseerr', label: 'Requestrr', desc: 'Let people request from Discord through Requestrr.' }
  ]},
  { group: 'NickSeer', items: [
    { id: 'general', label: 'General', desc: 'Name, design and recommendations.' },
    { id: 'users', label: 'Users', desc: 'Who can sign in, and what they can do.' },
    { id: 'ai', label: 'AI suggestions', desc: 'Use an AI model for personal picks.' }
  ]}
];
const FLAT = TABS.flatMap((g) => g.items);

// Plain line icons for pages that are not a brand; brands keep their own logo.
const line = (d) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONS = {
  boxoffice: line('<path d="M4 9V6h16v3a3 3 0 0 0 0 6v3H4v-3a3 3 0 0 0 0-6Z"/><path d="M14 6v12" stroke-dasharray="2 2.6"/>'),
  watchlist: line('<path d="M6 4h12v16l-6-4.5L6 20Z"/>'),
  overseerr: line('<path d="M4 5h16v11H10l-4 4v-4H4Z"/><path d="M8.5 10.5h7"/>'),
  discord: line('<path d="M8 6.5C6.6 6.8 5.4 7.3 4.6 7.9 3 11 2.6 14 2.8 17c1.5 1.1 3 1.7 4.6 2l1-1.900M16 6.500c1.4.3 2.6.8 3.4 1.4 1.6 3.1 2 6.1 1.8 9.1-1.5 1.1-3 1.7-4.6 2l-1-1.900M7 16.300c3 1.5 7 1.5 10 0M8 6.500c2.6-.6 5.4-.6 8 0"/><circle cx="9" cy="12.5" r="1.2"/><circle cx="15" cy="12.5" r="1.2"/>'),
  general: line('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>'),
  users: line('<circle cx="9" cy="8" r="3.2"/><path d="M3 19c.4-3.3 2.8-5 6-5s5.6 1.7 6 5"/><path d="M15.5 5.200a3.2 3.2 0 0 1 0 5.600M17.5 14.400c2 .7 3.2 2.3 3.5 4.6"/>'),
  ai: line('<path d="M11 4l1.7 4.800L17.5 10.500l-4.8 1.700L11 17l-1.7-4.800L4.5 10.500l4.8-1.700Z"/><path d="M18.5 15v5M16 17.500h5"/>')
};
const iconFor = (id) => ICONS[id] || LOGOS[id] || ICONS.general;

const BOM_AREAS = [
  { code: '', name: 'United States and Canada' },
  { code: 'GR', name: 'Greece' },
  { code: 'GB', name: 'United Kingdom' },
  { code: 'DE', name: 'Germany' },
  { code: 'FR', name: 'France' },
  { code: 'AU', name: 'Australia' }
];

let current = null;
let activeTab = 'tmdb';
let edited = new Set();   // pages with changes that are not saved yet

function authHeaders() {
  const t = localStorage.getItem('nickseer_token');
  return t ? { Authorization: 'Bearer ' + t } : {};
}

// The first start of a new NickSeer has its own pages: setup.js.
export async function openSettings(page = 'tmdb', plexLink = null) {
  current = await fetch('/api/settings', { headers: authHeaders() }).then((r) => r.json());
  activeTab = FLAT.some((t) => t.id === page) ? page : 'tmdb';
  edited = new Set();
  const overlay = document.getElementById('settings');
  if (overlay) overlay.classList.remove('hidden');
  render();
  if (plexLink) {
    document.querySelector('#settings .st')?.classList.add('st-open');
    finishPlexSignIn(plexLink);
  }
}

function closeSettings() {
  const overlay = document.getElementById('settings');
  if (overlay) overlay.classList.add('hidden');
}

// Only says what the settings themselves show; "connected" is for the Test button.
function stateOf(id) {
  const s = current.services || {};
  if (id === 'tmdb') return current.tmdb?.apiKey || current.tmdb?.readToken ? '' : 'Not set up';
  if (id === 'imdb') return current.omdb?.apiKey ? '' : 'Not set up';
  if (id === 'trakt') return current.trakt?.clientId ? '' : 'Not set up';
  if (['plex', 'tautulli', 'radarr', 'sonarr', 'sabnzbd', 'gluetun'].includes(id)) return s[id]?.url ? '' : 'Not set up';
  if (id === 'telegram' || id === 'discord') return current[id]?.enabled ? '' : 'Off';
  if (id === 'ai') return current.ai?.provider && current.ai.provider !== 'none' ? '' : 'Off';
  return '';
}

function render() {
  const el = document.getElementById('settings');
  if (!el) return;

  el.innerHTML = `
    <div class="settings-modal-card st" role="dialog" aria-modal="true" aria-label="Settings">
      <nav class="st-nav" aria-label="Settings pages">
        <h2>Settings</h2>
        ${TABS.map((g) => `
          <div class="st-navgroup">
            <h3>${g.group}</h3>
            ${g.items.map((t) => `
              <button type="button" class="st-link" data-nav data-tab="${t.id}">
                <span class="st-ic">${iconFor(t.id)}</span><span class="st-name">${t.label}</span><span class="st-state"></span>
              </button>`).join('')}
          </div>`).join('')}
      </nav>
      <div class="st-main">
        <header class="st-head">
          <button type="button" class="st-back" id="settingsBack" data-nav>${line('<path d="M15 5l-7 7 7 7"/>')}Settings</button>
          <div class="st-title"><h2 id="stTitle"></h2><p id="stDesc"></p></div>
        </header>
        <div class="st-body" id="settingsBody"></div>
        <footer class="st-foot">
          <span class="st-note" id="stNote" role="status"></span>
          <button type="button" class="st-btn go" id="settingsSave" data-nav>Save changes</button>
        </footer>
      </div>
      <button type="button" class="st-x" id="settingsCloseBtn" data-nav title="Close" aria-label="Close settings">${line('<path d="M6 6l12 12M18 6L6 18"/>')}</button>
    </div>
  `;

  const card = el.firstElementChild;
  card.querySelectorAll('.st-link').forEach((b) => b.addEventListener('click', () => {
    collect();
    card.classList.add('st-open');
    showTab(b.dataset.tab);
  }));
  card.querySelector('#settingsBack').addEventListener('click', backToList);
  card.querySelector('#settingsCloseBtn').addEventListener('click', closeSettings);
  card.querySelector('#settingsSave').addEventListener('click', () => {
    // The watchlist choices are stored on their own; this button saves them
    // too, and anything changed on other pages with them.
    const wl = activeTab === 'watchlist' && card.querySelector('#wlSave');
    if (!wl) return save();
    wl.click();
    edited.delete('watchlist');
    if (edited.size) save(); else drawNote();
  });

  const body = card.querySelector('#settingsBody');
  const touched = (e) => {
    // These act at once and have nothing to save.
    if (e.target.closest('#usersPane, #tuneWrap')) return;
    edited.add(activeTab); drawNote();
  };
  body.addEventListener('input', touched);
  body.addEventListener('change', touched);

  showTab(activeTab);
}

function drawNote() {
  const note = document.getElementById('stNote');
  if (note) note.textContent = edited.size ? 'Unsaved changes' : '';
}

function backToList() {
  collect();
  const card = document.querySelector('#settings .st');
  card?.classList.remove('st-open');
  drawNav();
  card?.querySelector('.st-link.on')?.focus({ preventScroll: true });
}

function drawNav() {
  document.querySelectorAll('#settings .st-link').forEach((b) => {
    const on = b.dataset.tab === activeTab;
    b.classList.toggle('on', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    b.querySelector('.st-state').textContent = stateOf(b.dataset.tab);
  });
}

function showTab(id) {
  const el = document.getElementById('settings');
  const body = document.getElementById('settingsBody');
  if (!el || !body) return;
  activeTab = id;
  const meta = FLAT.find((t) => t.id === id);
  el.querySelector('#stTitle').textContent = meta.label;
  el.querySelector('#stDesc').textContent = meta.desc;
  body.innerHTML = renderTab(id);
  body.scrollTop = 0;
  drawNav();
  drawNote();

  // Wire Test buttons
  body.querySelectorAll('[data-test]').forEach(btn => {
    btn.addEventListener('click', () => testService(btn.dataset.test));
  });
  body.querySelectorAll('[data-test-alert]').forEach(btn => {
    btn.addEventListener('click', () => testService('telegram', btn.dataset.testAlert));
  });
  body.querySelector('[data-path="telegram.systemTempThreshold"]')?.addEventListener('input', (e) => {
    document.getElementById('tempThreshLabel').textContent = e.target.value + ' °C';
  });

  wireIntegrations(body);
  loadIntegrations();
  wireSegs();
  if (activeTab === 'ai') showProvider();

  if ((activeTab === 'radarr' || activeTab === 'sonarr') && current.services[activeTab].url) {
    loadArrOptions(activeTab);
  }
  if (activeTab === 'watchlist') loadWatchlist();
  if (activeTab === 'plex') {
    body.querySelector('#stPlex').addEventListener('click', plexSignIn);
    const btn = body.querySelector('#btnLoadPlexLibs');
    if (btn) btn.onclick = (e) => { e.preventDefault(); e.stopPropagation(); loadPlexLibraries(true); };
    loadPlexServers();
    if (current.services?.plex?.url) loadPlexLibraries(false);
  }
  if (activeTab === 'users') {
    loadUsers();
  }
}

// Only the chosen provider's fields; the others keep their values.
function showProvider() {
  const p = document.querySelector('[data-seg="ai.provider"] .active')?.dataset.val || 'none';
  document.querySelectorAll('#settingsBody [data-for]').forEach((n) => { n.hidden = n.dataset.for !== p; });
}

// ---- building blocks: a group is a titled box of rows, a row is a label with
// its control beside it (under it on a phone).
const group = (title, rows, foot = '') => `<section class="st-group">${title ? `<h4>${title}</h4>` : ''}<div class="st-box">${rows}</div>${foot}</section>`;
const row = (label, hint, control, id = '') => `
  <div class="st-row">
    <div class="st-lbl"><label${id ? ` for="${id}"` : ''}>${label}</label>${hint ? `<small>${hint}</small>` : ''}</div>
    <div class="st-ctl">${control}</div>
  </div>`;
const toggle = (label, path, hint, on) => `
  <label class="st-row st-tog">
    <span class="st-lbl"><span class="st-t">${label}</span>${hint ? `<small>${hint}</small>` : ''}</span>
    <input type="checkbox" role="switch" class="st-sw" data-path="${path}" ${on ? 'checked' : ''}>
  </label>`;
const seg = (path, cur, opts) => `<div class="seg" data-seg="${path}">${opts.map(([v, t]) => `<button type="button" data-nav data-val="${v}" class="${String(cur) === String(v) ? 'active' : ''}">${t}</button>`).join('')}</div>`;
const intro = (text, link) => `<p class="st-intro">${text}${link ? ` <a href="${link[1]}" target="_blank" rel="noopener">${link[0]}</a>` : ''}</p>`;

function field(label, path, value, opts = {}) {
  const id = 'f-' + path.replace(/\./g, '-');
  return row(label, opts.hint, `<input class="st-in" id="${id}" data-path="${path}" type="${opts.type || 'text'}" value="${escHTML(value ?? '')}" placeholder="${opts.ph || ''}" autocomplete="off" autocapitalize="off" spellcheck="false" />`, id);
}

// What leaves the house, said where the choice is made.
const cloudNote = (who, more = '') => `<p class="st-aside">What ${who} gets: the questions people type, and for suggestions the titles someone watched lately. Never names, and never your other keys.${more}</p>`;

function selectField(label, path, id, cur, numeric, hint) {
  const opt = cur != null && cur !== '' ? `<option value="${escHTML(cur)}" selected>${escHTML(cur)}</option>` : '<option value="">Choose after testing</option>';
  return row(label, hint, `<select class="st-in" id="${id}" data-path="${path}" ${numeric ? 'data-type="number"' : ''}>${opt}</select>`, id);
}

function testBlock(s) {
  return `<div class="st-test"><button type="button" class="st-btn" data-nav data-test="${s}">Test connection</button><span class="test-result" id="test-${s}" role="status"></span></div>`;
}

// Integration secrets panel.
//
// The /api/v1 key and the webhook token used to be printed once to the
// container log at first boot and masked everywhere else, so a fresh install
// had no way to read them back without opening config/settings.json on the
// host. Filled in asynchronously by loadIntegrations() once the pane is in the
// DOM, because the real (unmasked) values come from a separate admin endpoint.
function integrationsBlock() {
  const secret = (id, label, hint) => row(label, hint, `<div class="st-pair"><input class="st-in mono" id="${id}" type="text" readonly value="Loading…" /><button type="button" class="st-btn" data-nav data-copy="${id}">Copy</button></div>`, id);
  return group('Integration secrets',
    secret('int-effective-key', 'API key for Requestrr', 'Paste this into Requestrr. <span id="int-key-source"></span>')
    + secret('int-webhook-url', 'Webhook address for Radarr and Sonarr', 'In Radarr or Sonarr open Settings, Connect, Webhook and use method POST. Their Test button answers "ignored"; that means it works.'),
    `<div class="st-test">
        <button type="button" class="st-btn" data-nav data-regen="webhook">New webhook address</button>
        <button type="button" class="st-btn" data-nav data-regen="api">New API key</button>
        <span class="test-result" id="int-regen-result" role="status"></span>
      </div>
      <p class="st-under">A new one replaces the old one at once. Anything still using the old one stops working until you update it.</p>`);
}

async function loadIntegrations() {
  const keyEl = document.getElementById('int-effective-key');
  if (!keyEl) return; // pane not open
  try {
    const d = await fetch('/api/settings/integrations', { headers: authHeaders() }).then((r) => r.json());
    keyEl.value = d.effectiveApiKey || 'None yet';
    const src = document.getElementById('int-key-source');
    if (src) {
      src.innerHTML = d.effectiveApiKeySource === 'services.overseerr.apikey'
        ? 'This is the key you typed above.'
        : '';
    }
    const urlEl = document.getElementById('int-webhook-url');
    if (urlEl) urlEl.value = d.webhookUrl || 'None yet';
  } catch {
    keyEl.value = 'Only an admin can see this';
  }
}

function wireIntegrations(el) {
  el.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const input = document.getElementById(btn.dataset.copy);
      if (!input) return;
      try {
        await navigator.clipboard.writeText(input.value);
        toast('Copied', 'ok');
      } catch {
        // Clipboard API needs a secure origin; on plain-HTTP LAN it throws.
        input.select();
        toast('Press Ctrl/Cmd+C to copy', 'ok');
      }
    });
  });

  el.querySelectorAll('[data-regen]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const target = btn.dataset.regen;
      const out = document.getElementById('int-regen-result');
      if (!confirm(`Make a new ${target === 'api' ? 'API key' : 'webhook address'}?

Anything using the current one stops working until you update it.`)) return;
      if (out) out.textContent = 'Working…';
      try {
        const r = await fetch('/api/settings/integrations/regenerate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({ target })
        }).then((x) => x.json());
        if (r.error) throw new Error(r.error);
        if (out) out.textContent = 'Done. Copy the new one.';
        await loadIntegrations();
      } catch (e) {
        if (out) out.textContent = 'Failed: ' + e.message;
      }
    });
  });
}

function notifyTypes(p, t, system) {
  const row = (title, key, desc, on) => toggle(title, `${p}.types.${key}`, desc, on);
  return group('Tell me when',
    row('Waiting for approval', 'pending', 'Someone requested a title and you need to approve it.', t.pending !== false)
    + row('Approved automatically', 'autoApproved', 'A request went through without needing you.', !!t.autoApproved)
    + row('Approved', 'approved', 'You or another admin approved a request.', t.approved !== false)
    + row('Declined', 'declined', 'A request was turned down.', !!t.declined)
    + row('Ready to watch', 'available', 'A requested title is now on Plex.', !!t.available)
    + row('Something went wrong', 'failed', 'Radarr or Sonarr did not accept a request.', !!t.failed)
    + (system ? row('Server is too hot', 'systemTemp', 'Above the temperature below for more than 10 minutes.', !!t.systemTemp)
      + row('Processor is very busy', 'systemCpu', 'Above 85% for more than 10 minutes.', !!t.systemCpu) : ''));
}

function renderTab(tab) {
  const s = current.services;
  const bo = current.boxoffice || { source: 'bom', area: '' };

  switch (tab) {
    case 'tmdb':
      return intro('NickSeer needs one of these two keys. They are free.', ['Get a key from TMDB', 'https://www.themoviedb.org/settings/api'])
      + group('', field('API key', 'tmdb.apiKey', current.tmdb.apiKey, { hint: 'Version 3' })
        + field('Read token', 'tmdb.readToken', current.tmdb.readToken, { hint: 'Version 4. Used first when both are filled in.' }), testBlock('tmdb'))
      + group('Region', field('Country', 'tmdb.region', current.tmdb.region, { ph: 'GR', hint: 'Two letters, such as GR or US.' })
        + field('Language', 'tmdb.language', current.tmdb.language, { ph: 'en-US', hint: 'For titles and descriptions.' }));

    case 'trakt':
      return intro('With one free Trakt app for this server, each person can connect their own Trakt account.', ['Make the app on Trakt', 'https://app.trakt.tv/settings/apps/api/new'])
      + group('', field('Client ID', 'trakt.clientId', current.trakt?.clientId || '', { hint: 'Trakt shows it on the page of your app. NickSeer does not need a Client Secret.' }), testBlock('trakt'))
      + group('What it does', row('Seen it', 'Goes to the Trakt history of the person who pressed it.', '') + row('Watched on Trakt', 'Is not suggested on that person\'s Home any more.', '') + row('Connect', 'Each person does it from the menu under their picture.', ''))
      + '<p class="st-aside">Trakt asks for a verified GitHub account to make an app, and up to 16 people you invite there can connect. NickSeer uses Trakt but is not endorsed or certified by Trakt.</p>';

    case 'imdb':
      return intro('IMDb scores come through OMDb, which has a free key.', ['Get a key from OMDb', 'https://www.omdbapi.com/apikey.aspx'])
      + group('', field('OMDb API key', 'omdb.apiKey', current.omdb.apiKey), testBlock('omdb'))
      + group('Top 250 lists', field('Movies', 'imdb.movieListId', current.imdb.movieListId, { ph: '8647021', hint: 'List number' })
        + field('Series', 'imdb.tvListId', current.imdb.tvListId, { ph: 'Optional', hint: 'List number' }));

    case 'plex':
      return `<section class="st-group"><h4>Connect with your Plex account</h4><div class="st-box st-plex">
          <p>${s.plex.url ? `Connected to <b>${escHTML(s.plex.server || s.plex.url)}</b>. Sign in again to change the server, or if Plex stopped answering.` : 'Sign in with the account that owns the server. NickSeer finds the server and gets its token for you.'}</p>
          <button type="button" class="px-btn" id="stPlex" data-nav>${LOGOS.plex}<span>Sign in with Plex</span></button>
          <p class="test-result" id="stPlexNote" role="status"></p><div id="stPlexServers"></div></div></section>`
      + group('Or by hand',
        row('Server', 'Your own, or one a friend shares with you.', '<select class="st-in" id="plexServerDropdown"><option value="">Looking for servers…</option></select>', 'plexServerDropdown')
        + field('Address', 'services.plex.url', s.plex.url, { ph: 'http://192.168.1.100:32400' })
        + field('Token', 'services.plex.token', s.plex.token, { hint: 'Your X-Plex-Token.' }), testBlock('plex'))
      + `<section class="st-group" id="plexLibSectionWrap">
          <h4>Libraries<button type="button" class="st-btn small" id="btnLoadPlexLibs" data-nav>Scan again</button></h4>
          <div class="st-box" id="plexLibPickerList"><p class="st-empty">Test the connection to see your libraries.</p></div>
          <p class="st-under" id="plexLibNote">NickSeer only looks in the libraries you leave on.</p>
        </section>`;

    case 'tautulli':
      return intro('The API key is in Tautulli, under Settings, Web Interface.')
      + group('', field('Address', 'services.tautulli.url', s.tautulli.url, { ph: 'http://192.168.1.100:8181' })
        + field('API key', 'services.tautulli.apikey', s.tautulli.apikey), testBlock('tautulli'));

    case 'overseerr':
      return intro('Requestrr talks to NickSeer the same way it talks to Overseerr.', ['About Requestrr', 'https://github.com/darkalfx/requestrr'])
      + group('', field('Your own API key', 'services.overseerr.apikey', s.overseerr?.apikey || '', { ph: 'Optional', hint: 'Leave empty to use the key NickSeer made for you, shown below.' }))
      + integrationsBlock();

    case 'radarr':
    case 'sonarr': {
      const name = tab === 'radarr' ? 'Radarr' : 'Sonarr';
      return intro(`The API key is in ${name}, under Settings, General.`)
      + group('', field('Address', `services.${tab}.url`, s[tab].url, { ph: `http://192.168.1.100:${tab === 'radarr' ? 7878 : 8989}` })
        + field('API key', `services.${tab}.apikey`, s[tab].apikey), testBlock(tab))
      + group('New requests', selectField('Quality', `services.${tab}.qualityProfileId`, 'qp-' + tab, s[tab].qualityProfileId, true, `From your ${name} profiles.`)
        + selectField('Folder', `services.${tab}.rootFolder`, 'rf-' + tab, s[tab].rootFolder, false, 'Where the files go.'));
    }

    case 'sabnzbd':
      return intro('The API key is in SABnzbd, under Config, General.')
      + group('', field('Address', 'services.sabnzbd.url', s.sabnzbd.url, { ph: 'http://192.168.1.100:8080' })
        + field('API key', 'services.sabnzbd.apikey', s.sabnzbd.apikey), testBlock('sabnzbd'));

    case 'gluetun':
      return group('', field('Control address', 'services.gluetun.url', s.gluetun.url, { ph: 'http://192.168.1.100:8000' }), testBlock('gluetun'));

    case 'boxoffice':
      return group('', row('Country', 'The all-time list is always worldwide.', `<select class="st-in" id="f-bo" data-path="boxoffice.area">
            ${BOM_AREAS.map((a) => `<option value="${a.code}" ${(bo.area || '') === a.code ? 'selected' : ''}>${a.name}</option>`).join('')}
          </select>`, 'f-bo'));

    case 'ai':
      return intro('AI is optional. Without it, suggestions come from ratings and what you have watched.')
      + group('', row('Use', '', seg('ai.provider', current.ai.provider, [['none', 'No AI'], ['ollama', 'My own server'], ['claude', 'Claude'], ['openai', 'OpenAI'], ['gemini', 'Gemini'], ['openrouter', 'OpenRouter']])))
      + `<div data-for="openai">${group('OpenAI', field('API key', 'ai.openaiApiKey', current.ai.openaiApiKey) + field('Model', 'ai.openaiModel', current.ai.openaiModel, { ph: 'gpt-4o-mini', hint: 'gpt-6-luna is quick and cheap.' }), cloudNote('OpenAI'))}</div>`
      + `<div data-for="claude">${group('Claude', field('API key', 'ai.claudeApiKey', current.ai.claudeApiKey || '', { hint: 'From platform.claude.com.' }) + field('Model', 'ai.claudeModel', current.ai.claudeModel || '', { ph: 'claude-haiku-5-5' }), cloudNote('Anthropic'))}</div>`
      + `<div data-for="gemini">${group('Gemini', field('API key', 'ai.geminiApiKey', current.ai.geminiApiKey || '', { hint: 'From aistudio.google.com.' }) + field('Model', 'ai.geminiModel', current.ai.geminiModel || '', { ph: 'gemini-3.5-flash-lite' }), cloudNote('Google', ' On the free plan, Google may use it to improve its products.'))}</div>`
      + `<div data-for="openrouter">${group('OpenRouter', field('API key', 'ai.openrouterApiKey', current.ai.openrouterApiKey || '', { hint: 'From openrouter.ai.' }) + field('Model', 'ai.openrouterModel', current.ai.openrouterModel || '', { ph: 'anthropic/claude-haiku-5.5' }), cloudNote('OpenRouter', ' It passes everything on to the company that runs the model.'))}</div>`
      + `<div data-for="ollama">${group('Your server', field('Address', 'ai.ollamaUrl', current.ai.ollamaUrl, { ph: 'http://192.168.1.100:11434', hint: 'Ollama or llama.cpp.' })
        + field('Model', 'ai.ollamaModel', current.ai.ollamaModel, { ph: 'llama3.1' })
        + field('Key', 'ai.localApiKey', current.ai.localApiKey || '', { ph: 'Optional', hint: 'Only if your server asks for one. Your other keys are never sent to it.' }), '<p class="st-aside">Nothing leaves your home when the server is in it.</p>')}</div>`;

    case 'users':
      return '<div id="usersPane"><p class="st-empty">Loading…</p></div>';

    case 'telegram': {
      const c = current.telegram || {};
      const deg = c.systemTempThreshold != null ? c.systemTempThreshold : 90;
      return group('', toggle('Send Telegram messages', 'telegram.enabled', '', c.enabled)
        + field('Bot token', 'telegram.botToken', c.botToken, { ph: '123456789:ABC…', hint: 'BotFather gives you this in Telegram.' })
        + field('Chat ID', 'telegram.chatId', c.chatId, { ph: '123456789', hint: 'The person or group that gets the messages.' })
        + toggle('Silent', 'telegram.sendSilently', 'Messages arrive without a sound.', c.sendSilently), testBlock('telegram'))
      + notifyTypes('telegram', c.types || {}, true)
      + group('Server temperature', row('Tell me above', 'It has to stay above this for 10 minutes.', `<div class="st-range"><input type="range" data-path="telegram.systemTempThreshold" data-type="number" min="50" max="100" value="${Number(deg)}" aria-label="Temperature"><output id="tempThreshLabel">${Number(deg)} °C</output></div>`),
        `<div class="st-test">
          <button type="button" class="st-btn" data-nav data-test-alert="systemTemp">Send a test heat alert</button>
          <button type="button" class="st-btn" data-nav data-test-alert="systemCpu">Send a test processor alert</button>
        </div>`);
    }

    case 'discord': {
      const c = current.discord || {};
      return group('', toggle('Post to Discord', 'discord.enabled', '', c.enabled)
        + field('Webhook address', 'discord.webhookUrl', c.webhookUrl, { ph: 'https://discord.com/api/webhooks/…', hint: 'In Discord: Channel settings, Integrations, Webhooks.' }), testBlock('discord'))
      + notifyTypes('discord', c.types || {}, false)
      + group('How it looks', field('Name', 'discord.botUsername', c.botUsername || 'NickSeer Bot')
        + field('Picture', 'discord.botAvatarUrl', c.botAvatarUrl, { ph: 'Optional', hint: 'Web address of an image.' })
        + toggle('Show the poster', 'discord.embedPoster', '', c.embedPoster !== false)
        + field('Thread ID', 'discord.threadId', c.threadId, { ph: 'Optional', hint: 'Post in a thread instead of the channel.' }))
      + group('Mentions', toggle('Mention a role', 'discord.enableMentions', 'People with that role get a ping.', c.enableMentions)
        + field('Role ID', 'discord.roleId', c.roleId, { ph: '1234567890' }));
    }

    case 'watchlist':
      return intro('When someone you include adds a title to their Plex watchlist, it shows up in Requests for you to approve. Titles you already have, or already requested or declined, are skipped. If another app such as Seerr does this too, turn it off there or you will get everything twice.')
      + '<div id="watchlistPane"><p class="st-empty">Loading your Plex friends…</p></div>';

    case 'general':
      return group('', field('Name', 'app.name', current.app.name, { ph: 'NickSeer' })
        + row('Design', 'For everyone. You can switch back at any time.', seg('app.titlePage', current.app.titlePage === 'classic' ? 'classic' : 'new', [['new', 'New'], ['classic', 'Previous']]))
        + row('Home page', 'What is under the slideshow. The previous design always has rows.', seg('app.homePage', current.app.homePage === 'rows' ? 'rows' : 'blocks', [['blocks', 'Blocks'], ['rows', 'Rows']]))
        + row('Menu', canChoose() ? 'Only for you, on this device. It changes at once.' : current.app.titlePage === 'classic' ? 'The previous design has it on top.' : 'For computers, tablets and TVs. Phones have it at the bottom. Only for you, on this device.', `<div class="seg" id="menuPlace">${[['left', 'Left'], ['top', 'Top']].map(([v, t]) => `<button type="button" data-nav data-val="${v}" aria-pressed="${menuPlace() === v}" class="${menuPlace() === v ? 'active' : ''}">${t}</button>`).join('')}</div>`))
      + group('Recommendations', row('Based on', '', seg('recommendation.level', current.recommendation.level, [[1, 'Ratings and history'], [3, 'AI as well']]))
        + field('Months to look back', 'recommendation.historyMonths', current.recommendation.historyMonths, { type: 'number', hint: 'How much of each person\'s own watch history counts. Newer counts more.' }));

    default: return '';
  }
}

// Sign in with Plex on the Plex page. What it finds is saved at once by the
// server; the token is never sent here.
let stopPlex = null;
const plexLabel = (t) => { const n = document.querySelector('#stPlex span'); if (n) n.textContent = t; };
const plexNote = (t, bad) => { const n = document.getElementById('stPlexNote'); if (n) { n.textContent = t; n.className = 'test-result' + (bad ? ' bad' : t ? ' ok' : ''); } };
function plexSignIn() {
  const free = () => { stopPlex = null; plexLabel('Sign in with Plex'); };
  if (stopPlex) { stopPlex(); free(); return; }
  plexNote(''); document.getElementById('stPlexServers').innerHTML = '';
  plexLabel('Waiting for Plex. Press to cancel');
  stopPlex = signInToPlex({
    done: (link, found) => { free(); plexServersFound(link, found); },
    failed: (m) => { free(); plexNote(m, true); }
  });
}
async function finishPlexSignIn(link) {
  plexLabel('Finishing with Plex…');
  const r = await finishPlex(link);
  plexLabel('Sign in with Plex');
  if (r.ok) plexServersFound(link, r); else plexNote(r.error, true);
}
function plexServersFound(link, found) {
  const box = document.getElementById('stPlexServers');
  if (!box) return;
  chooseServer(box, link, found, { connected: async (r) => {
    const fresh = await fetch('/api/settings', { headers: authHeaders() }).then((x) => x.json()).catch(() => null);
    if (fresh?.services?.plex) current.services.plex = fresh.services.plex;
    if (activeTab === 'plex') { edited.delete('plex'); showTab('plex'); }
    plexNote(`Connected to ${r.server}. It is saved.`);
  } });
}

let plexServersCache = [];

async function loadPlexServers() {
  const dropdown = document.getElementById('plexServerDropdown');
  if (!dropdown) return;
  try {
    collect();
    const tokVal = current.services?.plex?.token || '';
    // A typed token travels as a header, never in the address (audit S15).
    const hdrs = { ...authHeaders(), ...(tokVal && !tokVal.startsWith('••••') ? { 'X-Plex-Token': tokVal } : {}) };
    const res = await fetch('/api/settings/plex/servers', { headers: hdrs }).then(r => r.json());
    if (res.ok && Array.isArray(res.servers) && res.servers.length) {
      plexServersCache = res.servers;
      const currentUrl = (current.services?.plex?.url || '').trim();
      const currentSrvName = current.services?.plex?.server || '';

      dropdown.innerHTML = res.servers.map((s, idx) => {
        const isOwned = s.owned;
        const badge = isOwned ? '(yours)' : '(shared with you)';
        const uri = s.bestUri || s.localUri || s.remoteUri || '';
        const isSelected = (currentSrvName && currentSrvName === s.name) || (currentUrl && (currentUrl === uri || currentUrl === s.localUri || currentUrl === s.remoteUri)) || (idx === 0 && !currentUrl);
        return `<option value="${encodeURIComponent(JSON.stringify(s))}" ${isSelected ? 'selected' : ''}>${escHTML(s.name)} ${badge}</option>`;
      }).join('') + '<option value="custom">Other, type the address below</option>';

      dropdown.onchange = (e) => {
        e.preventDefault();
        if (dropdown.value === 'custom') return;
        try {
          const sObj = JSON.parse(decodeURIComponent(dropdown.value));
          const urlInput = document.querySelector('#settingsBody input[data-path="services.plex.url"]');
          const tokenInput = document.querySelector('#settingsBody input[data-path="services.plex.token"]');
          const bestUrl = sObj.bestUri || sObj.localUri || sObj.remoteUri || '';
          if (bestUrl && urlInput) urlInput.value = bestUrl;
          if (sObj.accessToken && tokenInput) tokenInput.value = sObj.accessToken;
          if (sObj.name) current.services.plex.server = sObj.name;
          current.services.plex.url = bestUrl;
          current.services.plex.token = sObj.accessToken;
          collect();
          loadPlexLibraries(true);
        } catch { /* parse error */ }
      };
    } else {
      dropdown.innerHTML = `<option value="">${escHTML(current.services?.plex?.server || 'Your Plex server')}</option>`;
    }
  } catch {
    dropdown.innerHTML = `<option value="">${escHTML(current.services?.plex?.server || 'Your Plex server')}</option>`;
  }
}

async function loadArrOptions(service) {
  const profileSel = document.getElementById('qp-' + service) || document.getElementById(service + 'Profile');
  const rootSel = document.getElementById('rf-' + service) || document.getElementById(service + 'Root');
  if (!profileSel && !rootSel) return;

  const urlInp = document.querySelector(`#settingsBody input[data-path="services.${service}.url"]`);
  const keyInp = document.querySelector(`#settingsBody input[data-path="services.${service}.apikey"]`);
  const urlVal = urlInp ? urlInp.value.trim() : (current.services?.[service]?.url || '');
  const keyVal = keyInp ? keyInp.value.trim() : (current.services?.[service]?.apikey || '');

  const qs = new URLSearchParams();
  if (urlVal) qs.set('url', urlVal);
  if (keyVal && !keyVal.startsWith('••••')) qs.set('apikey', keyVal);

  try {
    const [profiles, roots] = await Promise.all([
      fetch(`/api/settings/arr/${service}/profiles?` + qs.toString(), { headers: authHeaders() }).then((r) => r.json()),
      fetch(`/api/settings/arr/${service}/rootfolders?` + qs.toString(), { headers: authHeaders() }).then((r) => r.json())
    ]);

    if (Array.isArray(profiles) && profiles.length && profileSel) {
      const cur = current.services[service]?.qualityProfileId;
      profileSel.innerHTML = profiles.map((p) => `<option value="${p.id}" ${Number(p.id) === Number(cur) ? 'selected' : ''}>${escHTML(p.name)}</option>`).join('');
    }
    if (Array.isArray(roots) && roots.length && rootSel) {
      const cur = current.services[service]?.rootFolder || current.services[service]?.rootFolderPath;
      rootSel.innerHTML = roots.map((r) => `<option value="${escHTML(r.path)}" ${r.path === cur ? 'selected' : ''}>${escHTML(r.path)}</option>`).join('');
    }
  } catch (err) {
    console.warn('[settings] loadArrOptions failed for ' + service, err);
  }
}

async function loadPlexLibraries(showToast = false) {
  const listWrap = document.getElementById('plexLibPickerList');
  const discoverBtn = document.getElementById('btnLoadPlexLibs');
  if (discoverBtn) { discoverBtn.disabled = true; discoverBtn.textContent = 'Scanning…'; }

  // Preserve scroll position
  const panel = document.getElementById('settingsBody');
  const savedScroll = panel ? panel.scrollTop : 0;

  try {
    collect();
    const urlInp = document.querySelector('#settingsBody input[data-path="services.plex.url"]');
    const tokInp = document.querySelector('#settingsBody input[data-path="services.plex.token"]');
    const urlVal = urlInp ? urlInp.value.trim() : (current.services?.plex?.url || '');
    const tokVal = tokInp ? tokInp.value.trim() : (current.services?.plex?.token || '');

    const qs = new URLSearchParams();
    if (urlVal) qs.set('url', urlVal);
    const hdrs = { ...authHeaders(), ...(tokVal && !tokVal.startsWith('••••') ? { 'X-Plex-Token': tokVal } : {}) };

    const res = await fetch('/api/settings/plex/sections?' + qs.toString(), { headers: hdrs }).then((r) => r.json());
    
    if (listWrap) {
      if (!res.ok || !res.sections || !res.sections.length) {
        listWrap.innerHTML = `<p class="st-empty bad">${escHTML(res.error || 'No movie or series libraries on this server.')}</p>`;
        if (showToast) toast(res.error || 'No libraries found', 'bad');
        return;
      }

      const saved = current.services?.plex?.selectedLibraries || [];
      listWrap.innerHTML = res.sections.map((sec) => {
        const isChecked = !saved.length || saved.includes(String(sec.key)) || saved.includes(sec.title);
        return `<label class="st-row st-tog">
            <span class="st-lbl"><span class="st-t">${escHTML(sec.title)}</span><small>${sec.type === 'movie' ? 'Movies' : 'Series'}</small></span>
            <input type="checkbox" role="switch" class="st-sw plex-lib-cb" value="${escHTML(sec.key)}" data-title="${escHTML(sec.title)}" ${isChecked ? 'checked' : ''} />
          </label>`;
      }).join('');

      // Restore scroll
      if (panel) panel.scrollTop = savedScroll;

      if (showToast) {
        toast(`${res.server || 'Plex'}: ${res.sections.length} ${res.sections.length === 1 ? 'library' : 'libraries'} found`, 'ok');
      }
    }
  } catch (e) {
    if (listWrap) {
      listWrap.innerHTML = `<p class="st-empty bad">${escHTML(e.message)}</p>`;
    }
    if (showToast) toast(e.message, 'bad');
  } finally {
    if (discoverBtn) { discoverBtn.disabled = false; discoverBtn.textContent = 'Scan again'; }
  }
}

async function loadUsers() {
  const pane = document.getElementById('usersPane');
  if (!pane) return;
  const data = await fetch('/api/auth/users', { headers: authHeaders() }).then((r) => r.json()).catch(() => ({ ok: false }));
  if (!data.ok) {
    pane.innerHTML = `<div class="req-note bad">${escHTML(data.error || 'Only an admin can manage users.')}</div>`;
    return;
  }
  const users = data.users || [];
  pane.innerHTML = group('', `
      <div class="st-row"><div class="st-lbl"><span class="st-t">Ask people to sign in</span><small>When off, anyone on your network can open NickSeer.</small></div>
        <div class="st-ctl"><div class="seg" id="authToggle">
          <button type="button" data-nav data-val="off" class="${data.enabled ? '' : 'active'}">Off</button>
          <button type="button" data-nav data-val="on" class="${data.enabled ? 'active' : ''}">On</button>
        </div></div></div>
      <div class="st-row"><div class="st-lbl"><span class="st-t">Add people from Plex</span><small>Your Plex home and the friends you share with.</small></div>
        <div class="st-ctl"><button type="button" class="st-btn" data-nav id="importPlexUsersBtn">Import from Plex</button></div></div>`)
    + `<section class="st-group"><h4>People</h4><div class="st-box" id="userList">${users.map(userRow).join('') || '<p class="st-empty">No accounts yet.</p>'}</div></section>`
    + group('Add someone', row('Name', '', '<input class="st-in" id="nu-name" placeholder="maria" autocomplete="off" autocapitalize="off" spellcheck="false" />', 'nu-name')
      + row('Password', '', '<input class="st-in" id="nu-pass" type="password" autocomplete="new-password" />', 'nu-pass')
      + row('Role', 'Admins can change settings, approve requests and manage people.', '<div class="seg" id="nu-role"><button type="button" data-nav data-val="user" class="active">User</button><button type="button" data-nav data-val="admin">Admin</button></div>'),
      '<div class="st-test"><button type="button" class="st-btn" data-nav id="nu-btn">Add account</button></div>');
  pane.querySelectorAll('#nu-role button').forEach((b) => { b.onclick = () => pane.querySelectorAll('#nu-role button').forEach((x) => x.classList.toggle('active', x === b)); });

  // Wire Import from Plex button
  const importBtn = document.getElementById('importPlexUsersBtn');
  if (importBtn) {
    importBtn.onclick = async (e) => {
      e.preventDefault();
      importBtn.disabled = true;
      importBtn.textContent = 'Importing…';
      try {
        const res = await fetch('/api/auth/plex/import', { method: 'POST', headers: authHeaders() }).then(r => r.json());
        if (res.ok) {
          toast(`Imported ${res.imported} users from Plex`, 'ok');
          loadUsers();
        } else {
          toast((res.error || 'Plex import failed'), 'bad');
          importBtn.disabled = false;
          importBtn.textContent = 'Import from Plex';
        }
      } catch (err) {
        toast(err.message, 'bad');
        importBtn.disabled = false;
        importBtn.textContent = 'Import from Plex';
      }
    };
  }

  // Wire Auth toggle
  const toggle = document.getElementById('authToggle');
  if (toggle) {
    toggle.querySelectorAll('button').forEach((b) => {
      b.onclick = async () => {
        const val = b.dataset.val === 'on';
        toggle.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
        const res = await fetch('/api/auth/enable', { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify({ enabled: val }) }).then((r) => r.json());
        toast(res.enabled ? 'People now have to sign in' : 'Sign-in is off', 'ok');
      };
    });
  }

  // Wire New user creation
  const addBtn = document.getElementById('nu-btn');
  if (addBtn) {
    addBtn.onclick = async () => {
      const name = (document.getElementById('nu-name')?.value || '').trim();
      const pass = (document.getElementById('nu-pass')?.value || '').trim();
      const role = document.querySelector('#nu-role .active')?.dataset.val || 'user';
      if (!name || !pass) return toast('Username and password required', 'bad');
      const res = await fetch('/api/auth/users', { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify({ username: name, password: pass, role }) }).then((r) => r.json());
      if (res.ok) { toast(`User "${name}" created`, 'ok'); loadUsers(); }
      else toast((res.error || 'That did not work'), 'bad');
    };
  }

  // Wire User Rows
  wireUserRows();
}

function wireUserRows() {
  const pane = document.getElementById('usersPane');
  if (!pane) return;

  pane.querySelectorAll('.role-select').forEach((sel) => {
    sel.onchange = async () => {
      const username = sel.dataset.user;
      const role = sel.value;
      const r = await fetch('/api/auth/users/role', { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify({ username, role }) }).then((x) => x.json());
      toast(r.ok ? `${username} set to ${role}` : (r.error || 'failed'), r.ok ? 'ok' : 'bad');
      // Refused (e.g. the only admin): redraw so the list shows the real role.
      if (!r.ok) loadUsers();
    };
  });

  pane.querySelectorAll('[data-pw]').forEach((b) => {
    b.onclick = async () => {
      const username = b.dataset.pw;
      const np = prompt(`New password for ${username}:`);
      if (!np) return;
      const r = await fetch('/api/auth/users/password', { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify({ username, password: np }) }).then((x) => x.json());
      toast(r.ok ? `Password updated for ${username}` : (r.error || 'failed'), r.ok ? 'ok' : 'bad');
    };
  });

  pane.querySelectorAll('[data-del]').forEach((b) => {
    b.onclick = async () => {
      const username = b.dataset.del;
      if (!confirm(`Delete user ${username}?`)) return;
      const r = await fetch('/api/auth/users/delete', { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify({ username }) }).then((x) => x.json());
      if (r.ok) { toast(`Deleted ${username}`, 'ok'); loadUsers(); }
      else toast(r.error || 'Could not delete', 'bad');
    };
  });
}

function userRow(u) {
  // Names come from Plex too (import uses each friend's free-text friendly
  // name), so everything from the account is escaped before it is HTML.
  const name = escHTML(u.username || '');
  const initials = escHTML((u.username || '?').slice(0, 2).toUpperCase());
  const isAdmin = u.role === 'admin';
  return `
    <div class="st-user" data-user="${name}">
      <span class="st-av" aria-hidden="true">${initials}</span>
      <span class="st-lbl"><span class="st-t">${name}</span>${u.password === false ? '<small>Signs in with Plex</small>' : ''}</span>
      <select class="st-in role-select" data-user="${name}" aria-label="Role of ${name}">
        <option value="admin" ${isAdmin ? 'selected' : ''}>Admin</option>
        <option value="user" ${!isAdmin ? 'selected' : ''}>User</option>
      </select>
      <span class="st-acts">
        <button type="button" class="st-btn small" data-nav data-pw="${name}">${u.password === false ? 'Set password' : 'Change password'}</button>
        <button type="button" class="st-btn small bad" data-nav data-del="${name}">Delete</button>
      </span>
    </div>
  `;
}

function wireSegs() {
  // Acts at once; nothing to save.
  document.querySelectorAll('#menuPlace button').forEach((b) => b.addEventListener('click', () => {
    setMenuPlace(b.dataset.val);
    b.parentElement.querySelectorAll('button').forEach((x) => { x.classList.toggle('active', x === b); x.setAttribute('aria-pressed', String(x === b)); });
  }));
  document.querySelectorAll('#settingsBody [data-seg]:not(#authToggle):not(#nu-role) button').forEach((b) => b.addEventListener('click', () => {
    b.parentElement.querySelectorAll('button').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    if (b.parentElement.dataset.seg === 'ai.provider') showProvider();
    edited.add(activeTab); drawNote();
  }));
}

function collect() {
  const plexCbs = document.querySelectorAll('#settingsBody .plex-lib-cb');
  if (plexCbs.length > 0) {
    const chosen = [...plexCbs].filter((c) => c.checked).map((c) => c.value);
    setPath(current, 'services.plex.selectedLibraries', chosen);
  }
  document.querySelectorAll('#settingsBody [data-path]').forEach((inp) => {
    const isNum = inp.dataset.type === 'number' || inp.type === 'number';
    if (inp.type === 'checkbox') setPath(current, inp.dataset.path, inp.checked);
      else setPath(current, inp.dataset.path, isNum ? (inp.value === '' ? null : Number(inp.value)) : inp.value);
  });
  document.querySelectorAll('#settingsBody [data-seg]').forEach((seg) => {
    if (seg.id === 'authToggle' || seg.id === 'nu-role') return;
    const active = seg.querySelector('.active');
    if (active) {
      const raw = active.dataset.val;
      setPath(current, seg.dataset.seg, isNaN(raw) ? raw : Number(raw));
    }
  });
}

function setPath(obj, path, val) {
  const parts = path.split('.');
  let o = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    o[parts[i]] = o[parts[i]] || {};
    o = o[parts[i]];
  }
  o[parts[parts.length - 1]] = val;
}

async function testService(service, alertType = null) {
  collect();
  const out = document.getElementById('test-' + service);
  if (out) {
    out.textContent = alertType ? 'Sending…' : 'Testing…';
    out.className = 'test-result';
  }
  try {
    const payload = buildPayloadFor(service);
    if (alertType) payload.alertType = alertType;

    const r = await fetch('/api/settings/test/' + service, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(payload)
    }).then((x) => x.json());

    if (r.ok) {
      if (out) {
        let msg = 'Connected';
        if (alertType === 'systemTemp') msg = 'Test heat alert sent';
        else if (alertType === 'systemCpu') msg = 'Test processor alert sent';
        else if (r.message) msg = r.message;
        else if (r.version) msg = 'Connected, version ' + r.version;
        else if (r.server || r.status || r.sample) msg = r.server || r.status || r.sample;
        out.textContent = msg;
        out.className = 'test-result ok';
      }
      if (service === 'radarr' || service === 'sonarr') loadArrOptions(service);
      if (service === 'plex') loadPlexLibraries();
    } else {
      if (out) {
        out.textContent = r.error || 'No connection';
        out.className = 'test-result bad';
      }
    }
  } catch (e) {
    if (out) {
      out.textContent = e.message;
      out.className = 'test-result bad';
    }
  }
}

function buildPayloadFor(service) {
  if (service === 'tmdb') return { tmdb: current.tmdb };
  if (service === 'omdb') return { omdb: current.omdb };
  if (service === 'trakt') return { trakt: current.trakt };
  if (service === 'telegram') return { telegram: current.telegram };
  if (service === 'discord') return { discord: current.discord };
  return { services: { [service]: current.services[service] } };
}

async function save() {
  collect();
  const payload = JSON.parse(JSON.stringify(current));
  stripMasked(payload);
  delete payload.auth;
  const r = await fetch('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify(payload)
  }).then((x) => x.json());

  if (r.ok) {
    toast('Settings saved', 'ok');
    closeSettings();
    document.dispatchEvent(new CustomEvent('settings:saved'));
  } else {
    toast(r.error || 'Could not save', 'bad');
  }
}

function stripMasked(obj) {
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    if (typeof v === 'string' && v.startsWith('••••')) delete obj[k];
    else if (v && typeof v === 'object') stripMasked(v);
  }
}

document.getElementById('settingsBtn')?.addEventListener('click', () => openSettings());
document.addEventListener('nav:back', () => {
  const el = document.getElementById('settings');
  if (!el || el.classList.contains('hidden') || el.querySelector('.su')) return; // setup.js has its own back
  // On a phone, back goes from a page to the list first.
  const back = el.querySelector('#settingsBack');
  if (back?.offsetParent && el.querySelector('.st-open')) backToList(); else closeSettings();
});

export { closeSettings };

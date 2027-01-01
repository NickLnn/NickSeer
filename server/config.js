// Config storage. Nothing is baked into the image.
import fs from 'fs';
import path from 'path';

const localConfigDir = path.resolve(process.cwd(), 'config');
const CONFIG_DIR = process.env.CONFIG_DIR || (process.platform === 'win32' ? localConfigDir : '/config');
const CONFIG_FILE = path.join(CONFIG_DIR, 'settings.json');
const BACKUP_FILE = path.join(CONFIG_DIR, 'settings.bak.json');
const TMP_FILE = path.join(CONFIG_DIR, 'settings.json.tmp');

const DEFAULTS = {
  configured: false,
  // titlePage: 'new' | 'classic' (Settings › General) — which movie / series page.
  // homePage: 'blocks' | 'rows' — how Home looks under the slideshow.
  app: { name: 'NickSeer', theme: 'dark', titlePage: 'new', homePage: 'blocks' },
  services: {
    plex:     { url: '', token: '' },
    tautulli: { url: '', apikey: '' },
    radarr:   { url: '', apikey: '', qualityProfileId: null, rootFolder: '' },
    sonarr:   { url: '', apikey: '', qualityProfileId: null, rootFolder: '' },
    sabnzbd:  { url: '', apikey: '' },
    gluetun:  { url: '', apikey: '', username: '', password: '' }
  },
  tmdb: { apiKey: '', readToken: '', region: 'GR', language: 'en-US' },
  omdb: { apiKey: '' },
  imdb: { movieListId: '8647021', tvListId: '' },
  // The one code of this server's Trakt app. People connect their own account.
  trakt: { clientId: '' },
  boxoffice: { source: 'bom', area: '' },
  ai: { provider: 'none', openaiApiKey: '', localApiKey: '', openaiModel: 'gpt-4o-mini', claudeApiKey: '', claudeModel: '', geminiApiKey: '', geminiModel: '', openrouterApiKey: '', openrouterModel: '', ollamaUrl: '', ollamaModel: 'llama3.1', ollamaEmbedModel: 'nomic-embed-text' },
  recommendation: { level: 1, historyMonths: 12 },
  cache: { ttlHours: 24 },
  // Local login. Users now may also carry a Plex identity (plexId, plexToken,
  // thumb) when they signed in via Plex. `approvals` gates requesting.
  auth: { enabled: false, secret: '', users: [], approvals: false },
  // "Sign in with Plex" support (OAuth PIN flow).
  plexAuth: { enabled: false, clientId: '' },
  // Shared secret for the Overseerr-compatible /api/v1 surface (Requestrr et al).
  // Auto-generated on first boot; sent by clients as the X-Api-Key header.
  api: { key: '' },
  // Shared secret for POST /api/v1/webhook (Radarr/Sonarr "on import").
  // Auto-generated on first boot; sent as the ?token= query parameter.
  webhook: { secret: '' },
  // Pending/approved request queue (for the Approvals tab).
  requests: [],
  users: [],
  telegram: {
    enabled: false,
    botToken: '',
    chatId: '',
    sendSilently: false,
    systemTempThreshold: 90,
    types: {
      pending: true,
      autoApproved: false,
      approved: true,
      declined: false,
      available: true,
      failed: false,
      systemTemp: true,
      systemCpu: true
    }
  },
  discord: {
    enabled: false,
    webhookUrl: '',
    botUsername: 'NickSeer Bot',
    botAvatarUrl: '',
    roleId: '',
    threadId: '',
    enableMentions: false,
    embedPoster: true,
    types: {
      pending: true,
      autoApproved: false,
      approved: true,
      declined: false,
      available: true,
      failed: false,
      systemTemp: true,
      systemCpu: true
    }
  }
};

function deepMerge(base, override) {
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const k of Object.keys(override || {})) {
    if (override[k] && typeof override[k] === 'object' && !Array.isArray(override[k])) out[k] = deepMerge(base[k] || {}, override[k]);
    else out[k] = override[k];
  }
  return out;
}

let cache = null;
let lastMtime = 0;
// The auth guard calls load() on every request, and verifyToken() calls it
// again via ensureSecret(). Statting the config file twice per request on a
// NAS-backed volume is measurable, so serve the in-memory copy for a beat.
let lastStatAt = 0;
const STAT_THROTTLE_MS = 1000;

export function load(forceReload = false) {
  if (!forceReload && cache && Date.now() - lastStatAt < STAT_THROTTLE_MS) return cache;
  lastStatAt = Date.now();
  try {
    if (!fs.existsSync(CONFIG_DIR)) fs.mkdirSync(CONFIG_DIR, { recursive: true });
    if (fs.existsSync(CONFIG_FILE)) {
      const stats = fs.statSync(CONFIG_FILE);
      if (!forceReload && cache && stats.mtimeMs === lastMtime) return cache;
      const raw = fs.readFileSync(CONFIG_FILE, 'utf-8');
      if (raw && raw.trim()) {
        cache = deepMerge(DEFAULTS, JSON.parse(raw));
        lastMtime = stats.mtimeMs;
      }
    } else {
      cache = deepMerge(DEFAULTS, {});
      save(cache);
    }
  } catch (e) {
    console.error('[config] failed to load:', e.message);
    if (!cache) cache = deepMerge(DEFAULTS, {});
  }
  return cache;
}

export function save(next) {
  cache = deepMerge(DEFAULTS, next);
  try {
    if (!fs.existsSync(CONFIG_DIR)) fs.mkdirSync(CONFIG_DIR, { recursive: true });
    
    // Create backup of current config before overwrite
    if (fs.existsSync(CONFIG_FILE)) {
      try { fs.copyFileSync(CONFIG_FILE, BACKUP_FILE); } catch (e) { /* non-fatal */ }
    }

    // Atomic write via temp file
    const jsonStr = JSON.stringify(cache, null, 2);
    fs.writeFileSync(TMP_FILE, jsonStr, 'utf-8');
    fs.renameSync(TMP_FILE, CONFIG_FILE);
    
    const stats = fs.statSync(CONFIG_FILE);
    lastMtime = stats.mtimeMs;
  } catch (e) {
    console.error('[config] atomic save failed:', e.message);
    // Fallback direct write
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(cache, null, 2), 'utf-8');
  }
  return cache;
}

export function update(partial) { return save(deepMerge(load(), partial)); }

// Replace the requests array wholesale (arrays don't deep-merge).
export function setRequests(arr) {
  const c = load();
  c.requests = arr;
  return save(c);
}

// Apply a mutation to the CURRENT on-disk requests array.
//
// Callers that hold an array across an await (notably the approve path, which
// awaits a Radarr/Sonarr add that can take seconds) were writing back a stale
// snapshot, silently discarding any request submitted during that window.
// The read, the mutation and the write here are synchronous, so nothing can
// interleave. The callback receives the fresh array and may mutate it in place
// or return a replacement.
export function mutateRequests(fn) {
  const c = load();
  const arr = Array.isArray(c.requests) ? c.requests : [];
  const next = fn(arr) || arr;
  c.requests = next;
  save(c);
  return next;
}

export function redacted() {
  const c = JSON.parse(JSON.stringify(load()));
  const mask = (v) => (v ? '••••••••' + String(v).slice(-4) : '');
  c.services.plex.token = mask(c.services.plex.token);
  c.services.tautulli.apikey = mask(c.services.tautulli.apikey);
  c.services.radarr.apikey = mask(c.services.radarr.apikey);
  c.services.sonarr.apikey = mask(c.services.sonarr.apikey);
  c.services.sabnzbd.apikey = mask(c.services.sabnzbd.apikey);
  c.services.gluetun.apikey = mask(c.services.gluetun.apikey);
  c.services.gluetun.password = mask(c.services.gluetun.password);
  c.tmdb.apiKey = mask(c.tmdb.apiKey); c.tmdb.readToken = mask(c.tmdb.readToken);
  c.omdb.apiKey = mask(c.omdb.apiKey); c.ai.openaiApiKey = mask(c.ai.openaiApiKey);
  // Audit S16: these two were sent to the browser in full.
  for (const k of ['localApiKey', 'claudeApiKey', 'geminiApiKey', 'openrouterApiKey']) if (c.ai?.[k]) c.ai[k] = mask(c.ai[k]);
  if (c.tvdb?.apiKey) c.tvdb.apiKey = mask(c.tvdb.apiKey);
  if (c.services?.overseerr?.apikey) c.services.overseerr.apikey = mask(c.services.overseerr.apikey);
  if (c.telegram?.botToken) c.telegram.botToken = mask(c.telegram.botToken);
  if (c.discord?.webhookUrl) c.discord.webhookUrl = mask(c.discord.webhookUrl);
  if (c.api?.key) c.api.key = mask(c.api.key);
  if (c.trakt?.clientId) c.trakt.clientId = mask(c.trakt.clientId);
  if (c.webhook?.secret) c.webhook.secret = mask(c.webhook.secret);
  if (c.auth) { c.auth.secret = ''; c.auth.users = (c.auth.users || []).map((u) => ({ username: u.username, role: u.role || 'user', plex: !!u.plexId, thumb: u.thumb || '' })); }
  delete c.requests; // large; fetched via its own endpoint
  return c;
}

export { DEFAULTS, CONFIG_FILE, CONFIG_DIR };
// Settings + connection-testing endpoints. Powers the first-run wizard and
// the Settings page where the user enters THEIR keys. Also exposes a refresh
// endpoint to clear all caches on demand.
import express from '../mini.js';
import crypto from 'crypto';
import { load, update, redacted } from '../config.js';
import tmdb from '../services/tmdb.js';
import trakt from '../services/trakt.js';
import omdb from '../services/omdb.js';
import arr from '../services/arr.js';
import plex from '../services/plex.js';
import tautulli from '../services/tautulli.js';
import sabnzbd from '../services/sabnzbd.js';
import gluetun from '../services/gluetun.js';
import watchlist from '../services/watchlist.js';
import plexlink from '../services/plexlink.js';
import * as telegram from '../services/telegram.js';
import * as discord from '../services/discord.js';
import { clear as clearCache } from '../lib/cache.js';
import { triggerWarm } from '../lib/warm.js';

const router = express.Router();

router.get('/', (req, res) => res.json(redacted()));
router.get('/status', (req, res) => res.json({ configured: !!load().configured }));

router.post('/', (req, res) => {
  const incoming = stripMasked(req.body || {});
  // Accounts, the login secret and the request queue have their own endpoints
  // (with their own checks). The Settings page already leaves them out; a
  // hand-made body must not be able to overwrite them here (audit S4).
  delete incoming.auth; delete incoming.requests; delete incoming.requestLog; delete incoming.aiSeen;
  incoming.configured = true;
  const saved = update(incoming);
  clearCache(); // settings changed → rebuild everything fresh
  // ...and actually rebuild it, rather than leaving the next visitor to pay
  // the full cold fan-out. Rate limited inside triggerWarm().
  triggerWarm('settings-saved');
  res.json({ ok: true, configured: saved.configured });
});

// ---------------------------------------------------------------------------
// Integration secrets
// ---------------------------------------------------------------------------
// The /api/v1 surface and the Radarr/Sonarr webhook are both authenticated, but
// their secrets were only ever printed once to the container log at first boot
// and then masked by redacted(). A fresh install therefore had no way to read
// them back short of opening config/settings.json on the host — so these
// endpoints hand them to the Settings UI.
//
// No extra auth needed here: index.js already rejects any /api/settings path
// from a non-admin with 403.
router.get('/integrations', (req, res) => {
  const c = load();
  // The webhook URL is built from the Host the admin is already using, so it is
  // correct whether they reached NickSeer over LAN, a tunnel or a domain.
  const proto = (req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || 'http';
  const host = req.headers.host || '';
  const secret = c.webhook?.secret || '';
  res.json({
    apiKey: c.api?.key || '',
    overseerrApiKey: c.services?.overseerr?.apikey || '',
    // Which key /api/v1 actually accepts. overseerr.apikey wins when set, and
    // sending the other one 403s every route — worth stating outright.
    effectiveApiKey: c.services?.overseerr?.apikey || c.api?.key || '',
    effectiveApiKeySource: c.services?.overseerr?.apikey ? 'services.overseerr.apikey' : 'api.key',
    webhookSecret: secret,
    webhookUrl: host && secret ? `${proto}://${host}/api/v1/webhook?token=${secret}` : ''
  });
});

// Rotate a secret. Anything already configured with the old value stops working
// immediately, which is the point — it is the recovery path for a leaked token.
router.post('/integrations/regenerate', (req, res) => {
  const target = String(req.body?.target || '');
  if (!['api', 'webhook'].includes(target)) {
    return res.status(400).json({ error: "target must be 'api' or 'webhook'" });
  }
  const value = crypto.randomBytes(24).toString('base64url');
  update(target === 'api' ? { api: { key: value } } : { webhook: { secret: value } });
  res.json({ ok: true, target, value });
});

// Manual "refresh everything now" (in addition to the automatic 24h refresh).
router.post('/refresh', (req, res) => { clearCache(); triggerWarm('manual-refresh'); res.json({ ok: true }); });

// Plex watchlist requests (services/watchlist.js). Admin only, like every
// /api/settings path. Saving runs a check at once, so newly included people
// get their baseline immediately.
router.get('/watchlist', async (req, res) => res.json(await watchlist.status()));
router.post('/watchlist', async (req, res) => {
  const b = (req.body && typeof req.body === 'object') ? req.body : {};
  if (typeof b.enabled !== 'boolean' || !Array.isArray(b.people)) return res.status(400).json({ ok: false, error: 'enabled and people are required' });
  watchlist.configure({ enabled: b.enabled, people: b.people });
  if (b.enabled) await watchlist.run();
  res.json(await watchlist.status());
});
router.post('/watchlist/run', async (req, res) => { await watchlist.run(); res.json(await watchlist.status()); });

router.post('/test/:service', async (req, res) => {
  const svc = req.params.service;
  // alertType is a transient flag for the Telegram alert-preview buttons, not
  // a setting. Keep it out of the payload we persist.
  const { alertType, ...rest } = req.body || {};
  const body = stripMasked(rest);
  if (Object.keys(body).length) update(body);
  try {
    let result;
    switch (svc) {
      case 'tmdb':     result = await tmdb.test(); break;
      case 'trakt':    result = await trakt.test(); break;
      case 'omdb':     result = await omdb.test(); break;
      case 'plex':     result = await plex.test(); break;
      case 'tautulli': result = await tautulli.test(); break;
      case 'radarr':   result = await arr.test('radarr'); break;
      case 'sonarr':   result = await arr.test('sonarr'); break;
      case 'sabnzbd':  result = await sabnzbd.test(); break;
      case 'gluetun':  result = await gluetun.test(); break;
      case 'telegram': result = await telegram.test(alertType || null); break;
      // discord.test() resolves to { success: true } with no message; supply one
      // here rather than editing discord.js.
      case 'discord':  result = { ...(await discord.test()), message: 'Test notification sent to Discord' }; break;
      default: return res.status(400).json({ ok: false, error: 'unknown service' });
    }
    res.json({ ok: true, ...result });
  } catch (e) { res.status(200).json({ ok: false, error: e.message }); }
});


// "Sign in with Plex" to connect the server (services/plexlink.js). Admin only
// like every /api/settings path. Answers never contain a Plex token.
const linkFailed = (res, e) => res.status(e.status || 200).json({ ok: false, error: e.message });
router.post('/plex/signin', async (req, res) => {
  try { res.json({ ok: true, ...await plexlink.start(req.body?.forwardUrl) }); }
  catch (e) { linkFailed(res, e); }
});
router.get('/plex/signin/:id', async (req, res) => {
  try { res.json(await plexlink.check(req.params.id, req.query.state)); }
  catch (e) { linkFailed(res, e); }
});
router.post('/plex/signin/:id/use', async (req, res) => {
  const b = req.body || {};
  try {
    const r = await plexlink.use(req.params.id, b.state, { server: b.server, address: b.address, setup: b.setup === true, admin: req.user?.username });
    if (r.ok) { clearCache(); if (load().configured) triggerWarm('plex-connected'); }
    res.json(r);
  } catch (e) { linkFailed(res, e); }
});

router.get('/plex/servers', async (req, res) => {
  try {
    const curSettings = load();
    // A token typed but not saved yet comes in a header (never the address —
    // audit S15); otherwise the saved one.
    const typed = String(req.headers['x-plex-token'] || '');
    const token = (typed && !typed.startsWith('••••') ? typed : '') || curSettings.services?.plex?.token || '';
    const curUrl = req.query.url || curSettings.services?.plex?.url || '';
    const servers = [];

    if (token) {
      try {
        const pUrl = 'https://plex.tv/api/v2/resources?includeHttps=1';   // token in the header below
        const tvRes = await fetch(pUrl, {
          headers: {
            'X-Plex-Token': token,
            'X-Plex-Client-Identifier': 'nickseer-app-nas',
            'X-Plex-Product': 'NickSeer',
            'X-Plex-Version': '1.0.0',
            'Accept': 'application/json'
          },
          signal: AbortSignal.timeout(6000)
        });
        if (tvRes.ok) {
          const data = await tvRes.json();
          const raw = (data || []).filter(d => (d.provides || '').includes('server'));
          for (const s of raw) {
            const conns = s.connections || [];
            const localConn = conns.find(c => c.local)?.uri;
            const remoteConn = conns.find(c => !c.local && !c.relay)?.uri || conns.find(c => c.relay)?.uri || conns[0]?.uri;
            
            // Intelligent URI selection:
            // For owned server: prioritize local configured URL or localConn.
            // For shared/invited servers: prioritize remoteConn (public IP / plex.direct domain).
            let best = '';
            if (s.owned) {
              best = curUrl || localConn || remoteConn || '';
            } else {
              best = remoteConn || localConn || '';
            }

            servers.push({
              name: s.name,
              owned: !!s.owned,
              clientIdentifier: s.clientIdentifier || '',
              accessToken: s.accessToken || token,
              connections: conns,
              bestUri: best
            });
          }
        }
      } catch { /* ignore plex.tv error */ }
    }

    if (!servers.length && curUrl) {
      servers.push({
        name: curSettings.services?.plex?.server || 'Primary Plex Server',
        owned: true,
        clientIdentifier: '',
        accessToken: token,
        connections: [{ uri: curUrl, local: true }],
        bestUri: curUrl
      });
    }

    res.json({ ok: true, servers });
  } catch (e) {
    res.status(200).json({ ok: false, error: e.message, servers: [] });
  }
});

router.get('/plex/sections', async (req, res) => {
  try {
    const custom = {};
    if (req.query.url) custom.url = req.query.url;
    const typed = String(req.headers['x-plex-token'] || '');   // header, not the address (S15)
    if (typed && typed !== '__CURRENT__' && !typed.startsWith('••••')) {
      custom.token = typed;
    } else {
      custom.token = load().services?.plex?.token || '';
    }
    const data = await plex.testWithSections(custom);
    res.json(data);
  } catch (e) {
    res.status(200).json({ ok: false, error: e.message, sections: [] });
  }
});

router.get('/arr/:kind/profiles', async (req, res) => { try { const custom = { url: req.query.url, apikey: req.query.apikey }; res.json(await arr.qualityProfiles(req.params.kind, custom)); } catch (e) { res.status(200).json({ error: e.message }); } });
router.get('/arr/:kind/rootfolders', async (req, res) => { try { const custom = { url: req.query.url, apikey: req.query.apikey }; res.json(await arr.rootFolders(req.params.kind, custom)); } catch (e) { res.status(200).json({ error: e.message }); } });

router.get('/users', async (req, res) => {
  try { const users = await tautulli.users(); res.json((users || []).filter((u) => u.user_id).map((u) => ({ id: u.user_id, name: u.friendly_name || u.username, thumb: u.thumb }))); }
  catch (e) { res.status(200).json({ error: e.message }); }
});

function stripMasked(obj) {
  if (Array.isArray(obj)) return obj.map(stripMasked);
  if (obj && typeof obj === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(obj)) { if (typeof v === 'string' && v.startsWith('••••')) continue; out[k] = stripMasked(v); }
    return out;
  }
  return obj;
}

export default router;

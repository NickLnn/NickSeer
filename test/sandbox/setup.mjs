// First-run sandbox: the REAL settings, sign-in and account routes on an empty
// throwaway config, with an invented Plex, Radarr, Sonarr, Tautulli and
// SABnzbd. For the setup, the sign-in page and the welcome for new people.
//
//   node test/sandbox/setup.mjs 5096
//   /sandbox/reset                 start again as a fresh download
//   /sandbox/as?who=owner|friend|stranger|nothing   who approves on "Plex"
//   /sandbox/unreachable?on=1      the Plex server hides its addresses
//
// It does not load server/index.js (that starts the monitoring and messages).
import fs from 'fs';
import os from 'os';
import path from 'path';

const PORT = Number(process.argv[2]) || 5096;
const ROOT = path.resolve(import.meta.dirname, '../..');
// Real posters: the TMDB key is only read, kept in memory and never written.
let tmdbKey = null;
try { const t = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/settings.json'), 'utf8')).tmdb; tmdbKey = t.readToken ? { bearer: t.readToken } : t.apiKey ? { key: t.apiKey } : null; } catch { /* no posters then */ }
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nickseer-setup-'));
process.env.CONFIG_DIR = DIR;
process.on('exit', () => fs.rmSync(DIR, { recursive: true, force: true }));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(0));

const box = { who: 'owner', hidden: false, pin: 900, approved: new Set() };
const ID = 'machine-home', SHARED = 'machine-friend';
const PEOPLE = {
  owner: { id: 11, username: 'alex', servers: [ID] },
  friend: { id: 22, username: 'maria', servers: [ID] },
  stranger: { id: 33, username: 'someone', servers: [SHARED] },
  nothing: { id: 44, username: 'empty', servers: [] }
};
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
const dead = () => { throw new TypeError('fetch failed'); };
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, opt = {}) => {
  const u = new URL(String(input?.url || input)), h = new Headers(opt.headers || {});
  if (u.hostname === '127.0.0.1' && u.port === String(PORT)) return realFetch(input, opt);
  if (u.hostname === 'plex.tv') {
    if (u.pathname.endsWith('/pins')) return json({ id: ++box.pin, code: 'code' + box.pin });
    if (u.pathname.includes('/pins/')) return json({ authToken: box.approved.has(u.pathname.split('/').pop()) ? 'plextoken-' + box.who : null });
    const p = PEOPLE[String(h.get('x-plex-token')).replace('plextoken-', '')];
    if (!p) return json({}, 401);
    if (u.pathname.endsWith('/user')) return json({ id: p.id, username: p.username, email: p.username + '@example.com', thumb: '' });
    if (u.pathname.endsWith('/resources')) return json(p.servers.map((id) => ({ name: id === ID ? 'Living room server' : 'Friend server', provides: 'server', clientIdentifier: id, owned: id === ID && box.who === 'owner', accessToken: 'server-key-' + p.username,
      connections: [{ address: '172.17.0.2', port: 32400, local: true, uri: 'https://172-17-0-2.abc.plex.direct:32400' }, { address: '192.168.1.50', port: 32400, local: true, uri: 'https://192-168-1-50.abc.plex.direct:32400' }] })));
    return json([]);
  }
  if (u.port === '32400') {
    if (u.hostname !== '192.168.1.50' && u.hostname !== '192.168.1.60') return dead();
    if (box.hidden && u.hostname === '192.168.1.50') return dead();
    const id = box.who === 'stranger' ? SHARED : ID;
    if (u.pathname === '/identity') return json({ MediaContainer: { machineIdentifier: id } });
    if (!/^(plextoken|server-key)-/.test(h.get('x-plex-token') || '')) return json({}, 401);
    if (u.pathname === '/library/sections') return json({ MediaContainer: { Directory: [{ key: '1', title: 'Movies', type: 'movie' }, { key: '2', title: 'Documentaries', type: 'movie' }, { key: '3', title: 'Series', type: 'show' }, { key: '4', title: 'Music', type: 'artist' }] } });
    return json({ MediaContainer: { friendlyName: 'Living room server', version: '1.43', Directory: [], Metadata: [], Account: [] } });
  }
  if (['7878', '8989'].includes(u.port) && u.hostname === '192.168.1.50') {
    if (h.get('x-api-key') !== 'goodkey' && u.searchParams.get('apikey') !== 'goodkey') return json({ error: 'Unauthorized' }, 401);
    if (u.pathname.endsWith('/qualityprofile')) return json([{ id: 4, name: 'HD-1080p' }, { id: 6, name: 'Ultra-HD' }]);
    if (u.pathname.endsWith('/rootfolder')) return json(u.port === '7878' ? [{ path: '/data/movies' }, { path: '/data/documentaries' }] : [{ path: '/data/series' }]);
    return json({ version: '5.27', appName: 'arr' });
  }
  if (u.port === '8181' && u.hostname === '192.168.1.50') return json({ response: u.searchParams.get('apikey') === 'goodkey' ? { result: 'success', data: { pms_name: 'Living room server' } } : { result: 'error', message: 'Invalid apikey', data: {} } });
  if (u.hostname === 'api.themoviedb.org') {
    const given = u.searchParams.get('api_key') || String(h.get('authorization') || '').replace(/^Bearer /, '');
    if (given.startsWith('bad') || !tmdbKey) return json({ status_message: 'Invalid API key' }, 401);
    u.searchParams.delete('api_key');
    if (tmdbKey.key) u.searchParams.set('api_key', tmdbKey.key);
    return realFetch(u, { headers: tmdbKey.bearer ? { authorization: 'Bearer ' + tmdbKey.bearer } : {}, signal: opt.signal });
  }
  return dead();
};

const express = (await import('../../server/mini.js')).default;
const { load, save, update } = await import('../../server/config.js');
const auth = (await import('../../server/services/auth.js')).default;
const cache = await import('../../server/lib/cache.js');
const { isAdminPath } = await import('../../server/lib/guard.js');
const app = express();
app.use(express.json());
// No service worker here: it would answer the fake Plex page itself.
app.get('/sw.js', (req, res) => res.status(404).end());
app.get('/sandbox/reset', (req, res) => { save({ auth: { ...load().auth, users: [], enabled: false } }); cache.clear(); Object.assign(box, { who: 'owner', hidden: false }); res.json({ ok: true }); });
app.get('/sandbox/as', (req, res) => { box.who = req.query.who; res.json(box); });
app.get('/sandbox/unreachable', (req, res) => { box.hidden = req.query.on === '1'; res.json({ hidden: box.hidden }); });
app.get('/sandbox/adduser', async (req, res) => { res.json(await auth.createUser({ username: req.query.name, password: req.query.pw || 'sandbox-pass' })); });
app.get('/sandbox/plexlogin', (req, res) => { update({ plexAuth: { enabled: req.query.on === '1' } }); res.json({ ok: true }); });
// The Plex page: approves at once and sends the browser back, as Plex does.
app.get('/sandbox/plex', (req, res) => {
  box.approved.add(String(req.query.pin));
  res.status(200).setHeader('content-type', 'text/html');
  res.end(`<p>Plex</p><script>location.replace(${JSON.stringify(String(req.query.back || '/')).replace(/</g, '\\u003c')})</script>`);
});
// Same order of checks as server/index.js, without the pre-warm.
app.use((req, res, next) => {
  const p = req.path || '';
  if (!p.startsWith('/api')) return next();
  if (/\/plex\/(signin|pin)$/.test(p) && req.method === 'POST') {
    const send = res.json.bind(res);
    res.json = (o) => send(o?.authUrl ? { ...o, authUrl: `/sandbox/plex?pin=${o.id}&back=${encodeURIComponent(new URLSearchParams(o.authUrl.split('#?')[1]).get('forwardUrl') || '/')}` } : o);
  }
  if (!load().auth?.enabled) return next();
  if (/^\/api\/(auth\/(login|status|profiles|plex)|public)/.test(p)) return next();
  const u = auth.verifyToken((req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
  if (!u) return res.status(401).json({ error: 'auth required' });
  if (isAdminPath(p) && u.role !== 'admin') return res.status(403).json({ error: 'admin access required' });
  req.user = u; next();
});
for (const r of ['auth', 'public', 'settings', 'discover']) app.use('/api/' + r, (await import(`../../server/routes/${r}.js`)).default);
app.use('/api', (req, res) => res.json({ ok: true, sandbox: true }));
app.use(express.static(path.join(ROOT, 'public')));
app.listen(PORT, () => console.log(`setup sandbox on http://localhost:${PORT}`));

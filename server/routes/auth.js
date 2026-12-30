// Auth routes: local login, session check, admin user management, and
// "Sign in with Plex" (OAuth PIN flow that auto-provisions a NickSeer user).
import express from '../mini.js';
import auth from '../services/auth.js';
import plexauth from '../services/plexauth.js';
import { load, update } from '../config.js';

const router = express.Router();

// In-Memory Brute-Force Rate Limiter (5 attempts / 2 min -> 60s lock)
// NOTE: this is only meaningful now that mini.js refuses to believe a
// client-supplied CF-Connecting-IP from an untrusted socket.
const failedLogins = new Map();
const RATE_MAP_MAX = 5000;

// The map was previously never swept, so entries accumulated until restart.
function sweepRateLimit(now) {
  for (const [key, entry] of failedLogins) {
    const expired = (!entry.lockedUntil || entry.lockedUntil <= now) &&
                    (now - entry.firstAttempt > 120000);
    if (expired) failedLogins.delete(key);
  }
  // Hard ceiling so a distributed attempt cannot grow this without bound.
  if (failedLogins.size > RATE_MAP_MAX) failedLogins.clear();
}

function checkRateLimit(ip) {
  const now = Date.now();
  const entry = failedLogins.get(ip);
  if (!entry) return null;
  if (entry.lockedUntil && entry.lockedUntil > now) {
    const remainingSec = Math.ceil((entry.lockedUntil - now) / 1000);
    return `Too many failed login attempts. Please wait ${remainingSec}s before retrying.`;
  }
  if (entry.lockedUntil && entry.lockedUntil <= now) {
    failedLogins.delete(ip);
  }
  return null;
}

function recordFailedLogin(ip) {
  const now = Date.now();
  sweepRateLimit(now);
  const entry = failedLogins.get(ip) || { count: 0, firstAttempt: now };
  if (now - entry.firstAttempt > 120000) {
    entry.count = 0;
    entry.firstAttempt = now;
  }
  entry.count++;
  if (entry.count >= 5) {
    entry.lockedUntil = now + 60000; // 60s lockout
  }
  failedLogins.set(ip, entry);
}

function recordSuccessfulLogin(ip) {
  failedLogins.delete(ip);
}


// Scoped to the caller: an admin gets every account, a normal user only their
// own, a signed-out visitor nothing. The path stays on the auth-bypass list in
// index.js, so the token is verified here.
router.get('/profiles', (req, res) => {
  const tok = (req.headers['authorization'] || '').replace(/^Bearer\s+/i, '');
  res.json({ ok: true, profiles: auth.visibleProfiles(tok ? auth.verifyToken(tok) : null) });
});

router.get('/status', (req, res) => {
  const c = load();
  res.json({ enabled: auth.isEnabled(), hasAdmin: auth.hasAnyAdmin(), plexLogin: c.plexAuth?.enabled !== false, approvals: !!c.auth?.approvals });
});

router.post('/login', async (req, res) => {
  const ip = req.ip || '127.0.0.1';
  const lockErr = checkRateLimit(ip);
  // Real status codes so Cloudflare Rate Limiting can count failures. The
  // login form reads the JSON body regardless of status, so the UI is
  // unaffected.
  if (lockErr) return res.status(429).json({ ok: false, error: lockErr, rateLimited: true });

  const { username, password } = req.body || {};
  const r = await auth.login(username, password);
  if (!r) {
    recordFailedLogin(ip);
    return res.status(401).json({ ok: false, error: 'Invalid username or password' });
  }
  recordSuccessfulLogin(ip);
  res.json({ ok: true, token: r.token, user: r.user });
});

router.get('/me', (req, res) => {
  const tok = (req.headers['authorization'] || '').replace(/^Bearer\s+/i, '');
  const u = auth.verifyToken(tok);
  if (!u) return res.status(200).json({ ok: false });
  res.json({ ok: true, user: u });
});

// Saw the welcome for new people (public/js/firstvisit.js). An admin looking
// around as someone else must not use up that person's welcome.
router.post('/welcomed', (req, res) => {
  const u = auth.verifyToken((req.headers['authorization'] || '').replace(/^Bearer\s+/i, ''));
  if (u && !u.actingAdmin) auth.welcomed(u.username);
  res.json({ ok: true });
});

// First-run sign up with a name and password. Only while NickSeer has no
// account at all and setup is not finished; signing in is on from here.
let signingUp = false;
router.post('/signup', async (req, res) => {
  const { username, password } = req.body || {};
  const taken = () => !!load().configured || (load().auth?.users || []).length > 0;
  if (signingUp || taken()) return res.status(403).json({ ok: false, error: 'This NickSeer already has an admin. Sign in instead.' });
  if (typeof password !== 'string' || password.length < 8) return res.status(400).json({ ok: false, error: 'The password needs at least 8 characters.' });
  signingUp = true;
  try {
    const user = await auth.createUser({ username, password, role: 'admin' });
    auth.welcomed(user.username);
    auth.ensureSecret(); update({ auth: { enabled: true } });
    const r = await auth.login(user.username, password);
    res.json({ ok: true, token: r.token, user: r.user });
  } catch (e) { res.status(200).json({ ok: false, error: e.message }); }
  finally { signingUp = false; }
});

// ---- Sign in with Plex ----
// The Settings switch only hid the button; the endpoints still worked.
function plexLoginOff(res) {
  if (load().plexAuth?.enabled !== false) return false;
  res.status(403).json({ ok: false, error: 'Sign in with Plex is switched off.' });
  return true;
}

router.post('/plex/pin', async (req, res) => {
  if (plexLoginOff(res)) return;
  try {
    const pin = await plexauth.createPin();
    const state = auth.plexPinState(pin.id);
    // Plex sends the browser back to forwardUrl after approval. Carry the PIN
    // on it so WHICHEVER page lands there can finish the sign-in itself — on a
    // phone that is not the page that started it (see login-enhance.js).
    let forwardUrl = '';
    try {
      const f = new URL(String((req.body && req.body.forwardUrl) || ''));
      if (f.protocol === 'http:' || f.protocol === 'https:') {
        f.searchParams.set('plexpin', String(pin.id));
        f.searchParams.set('plexstate', state);
        forwardUrl = f.toString();
      }
    } catch { /* no/invalid forwardUrl — Plex just shows its own "done" page */ }
    res.json({ ok: true, id: pin.id, code: pin.code, state, authUrl: plexauth.authUrl(pin.code, forwardUrl) });
  } catch (e) { res.status(200).json({ ok: false, error: e.message }); }
});

// Poll: once claimed, resolve the account and provision/sign-in a NickSeer user.
router.get('/plex/check/:id', async (req, res) => {
  if (plexLoginOff(res)) return;
  try {
    if (!auth.plexPinStateOk(req.params.id, String(req.query.state || ''))) {
      return res.status(403).json({ ok: false, error: 'Sign-in link is not valid — start again.' });
    }
    const token = await plexauth.checkPin(req.params.id);
    if (!token) return res.json({ ok: true, pending: true });
    const account = await plexauth.accountFor(token);
    // Only the server owner and people the server is shared with get in.
    const access = await plexauth.serverAccess(token);
    let out;
    try { out = auth.upsertPlexUser(account, access); }
    catch (e) {
      console.warn(`[auth] Plex sign-in refused for "${account.username}": ${e.message}`);
      // 403: the login screen treats it as final and shows the message (any
      // other status is retried as a network blip).
      return res.status(403).json({ ok: false, pending: false, denied: true, error: e.message });
    }
    res.json({ ok: true, pending: false, token: out.token, user: out.user });
  } catch (e) { res.status(200).json({ ok: false, error: e.message }); }
});

// Enable/disable Plex login (admin, or pre-auth bootstrap).
// Import Plex friends / users as NickSeer accounts
router.post('/plex/import', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  try {
    const curSettings = load();
    const token = curSettings.services?.plex?.token || '';
    if (!token) return res.status(200).json({ ok: false, error: 'Plex token not configured' });

    let count = 0;
    const existingUsers = new Set(auth.listUsers().map(u => u.username.toLowerCase()));

    // Query plex.tv friends
    try {
      const pUrl = 'https://plex.tv/api/v2/friends';   // token in the header below (S15)
      const friendsRes = await fetch(pUrl, {
        headers: {
          'X-Plex-Token': token,
          'X-Plex-Client-Identifier': 'nickseer-app-nas',
          'X-Plex-Product': 'NickSeer',
          'X-Plex-Version': '1.0.0',
          'Accept': 'application/json'
        },
        signal: AbortSignal.timeout(6000)
      });
      if (friendsRes.ok) {
        const friends = await friendsRes.json();
        for (const f of (friends || [])) {
          const name = (f.friendlyName || f.username || f.title || '').trim();
          if (name && !existingUsers.has(name.toLowerCase())) {
            await auth.createUser({ username: name, role: 'user', noPassword: true });   // Plex or passkey sign-in only (audit S6)
            existingUsers.add(name.toLowerCase());
            count++;
          }
        }
      }
    } catch { /* ignore friends error */ }

    // Also check PMS shared accounts
    try {
      const pmsUrl = (curSettings.services?.plex?.url || '').replace(/\/+$/, '') + '/accounts';
      const pmsRes = await fetch(pmsUrl, { headers: { 'Accept': 'application/json', 'X-Plex-Token': token }, signal: AbortSignal.timeout(4000) });
      if (pmsRes.ok) {
        const pmsData = await pmsRes.json();
        const accounts = pmsData?.MediaContainer?.Account || [];
        for (const a of (Array.isArray(accounts) ? accounts : [accounts])) {
          const name = (a.name || a.username || '').trim();
          if (name && !existingUsers.has(name.toLowerCase())) {
            await auth.createUser({ username: name, role: 'user', noPassword: true });   // Plex or passkey sign-in only (audit S6)
            existingUsers.add(name.toLowerCase());
            count++;
          }
        }
      }
    } catch { /* ignore pms error */ }

    res.json({ ok: true, imported: count, users: auth.listUsers() });
  } catch (e) {
    res.status(200).json({ ok: false, error: e.message });
  }
});

router.post('/plex/enable', (req, res) => {
  if (!requireAdmin(req, res)) return;
  update({ plexAuth: { enabled: !!(req.body || {}).enabled } });
  res.json({ ok: true, enabled: !!load().plexAuth?.enabled });
});

// ---- admin user management ----
function requireAdmin(req, res) {
  if (!auth.isEnabled()) return true; // pre-auth bootstrap
  const tok = (req.headers['authorization'] || '').replace(/^Bearer\s+/i, '');
  const u = auth.verifyToken(tok);
  if (!u || u.role !== 'admin') { res.status(403).json({ ok: false, error: 'Admin only' }); return false; }
  return true;
}

router.get('/users', (req, res) => { if (!requireAdmin(req, res)) return; res.json({ ok: true, enabled: auth.isEnabled(), approvals: !!load().auth?.approvals, users: auth.listUsers() }); });
router.post('/users', async (req, res) => { if (!requireAdmin(req, res)) return; try { const { username, password, role } = req.body || {}; res.json({ ok: true, user: await auth.createUser({ username, password, role: role === 'admin' ? 'admin' : 'user' }) }); } catch (e) { res.status(200).json({ ok: false, error: e.message }); } });
router.post('/users/password', async (req, res) => { if (!requireAdmin(req, res)) return; try { const { username, password } = req.body || {}; res.json({ ok: true, user: await auth.setPassword(username, password) }); } catch (e) { res.status(200).json({ ok: false, error: e.message }); } });
router.post('/users/role', (req, res) => { if (!requireAdmin(req, res)) return; try { const { username, role } = req.body || {}; if (role !== 'admin' && role !== 'user') return res.status(200).json({ ok: false, error: 'role must be admin or user' }); res.json({ ok: true, user: auth.setRole(username, role) }); } catch (e) { res.status(200).json({ ok: false, error: e.message }); } });
router.post('/users/delete', (req, res) => { if (!requireAdmin(req, res)) return; try { auth.deleteUser((req.body || {}).username); res.json({ ok: true }); } catch (e) { res.status(200).json({ ok: false, error: e.message }); } });

router.post('/enable', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const enabled = !!(req.body || {}).enabled;
  if (enabled && !auth.hasAnyAdmin()) return res.status(200).json({ ok: false, error: 'Create an admin user first' });
  auth.ensureSecret(); update({ auth: { enabled } });
  res.json({ ok: true, enabled });
});

// Admin "view as": a real session as a normal user, so the admin sees and
// requests exactly as that user does (requests go in under that user and wait
// in the approval queue). Only a real admin session may start one — not
// another view-as session — and only for a non-admin account.
router.post('/act-as', (req, res) => {
  if (!auth.isEnabled()) return res.status(200).json({ ok: false, error: 'Login is switched off.' });
  const tok = (req.headers['authorization'] || '').replace(/^Bearer\s+/i, '');
  const me = auth.verifyToken(tok);
  if (!me || me.role !== 'admin' || me.actingAdmin) return res.status(403).json({ ok: false, error: 'Admin only' });
  const target = auth.findUser(String((req.body || {}).username || ''));
  if (!target) return res.status(200).json({ ok: false, error: 'No such account.' });
  if ((target.role || 'user') === 'admin') return res.status(200).json({ ok: false, error: 'That account is an admin.' });
  const admin = auth.findUser(me.username);
  // "This device belongs to …": an ordinary session of that person, with
  // nothing of the admin in it. People whose Plex account is a local one have
  // no Plex sign-in of their own, so an admin signs their device in.
  if ((req.body || {}).stay === true) {
    console.log(`[auth] ${admin.username} signed a device in as ${target.username}`);
    return res.json({ ok: true, token: auth.makeToken(target), user: { username: target.username, role: target.role || 'user' } });
  }
  console.log(`[auth] ${admin.username} is viewing as ${target.username}`);
  res.json({ ok: true, token: auth.makeActAsToken(target, admin), user: { username: target.username, role: target.role || 'user', actingAdmin: admin.username } });
});

// Toggle the "admin approves requests" workflow.
router.post('/approvals', (req, res) => { if (!requireAdmin(req, res)) return; update({ auth: { approvals: !!(req.body || {}).approvals } }); res.json({ ok: true, approvals: !!load().auth?.approvals }); });

export default router;

// auth.js — local accounts (scrypt) + HMAC tokens, plus Plex-user provisioning.
//
// AUDIT REMEDIATION (2026-09-09):
//  * ensureSecret() is memoized — it was calling load() (and therefore
//    statting settings.json) on every single token verification.
//  * verifyToken() now uses crypto.timingSafeEqual instead of `!==`, re-reads
//    the CURRENT role from config rather than trusting the claim, and checks a
//    per-user tokenVersion so role changes / password resets / deletions
//    immediately invalidate outstanding 30-day tokens.
//  * Password hashing moved from the blocking scryptSync to async scrypt, so a
//    login attempt no longer stalls the single-threaded event loop for ~100ms.
import crypto from 'crypto';
import { load, update } from '../config.js';
import passkey from './passkey.js';
import push from './push.js';
import taste from './tastestore.js';
import choices from './choices.js';
import problems from './problems.js';
import trakt from './trakt.js';

const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

let _secret = null;
export function ensureSecret() {
  if (_secret) return _secret;
  const c = load();
  if (!c.auth?.secret) {
    _secret = crypto.randomBytes(32).toString('hex');
    update({ auth: { secret: _secret } });
    return _secret;
  }
  _secret = c.auth.secret;
  return _secret;
}

// ---------------------------------------------------------------------------
// Passwords
// ---------------------------------------------------------------------------
function scryptAsync(password, salt, len = 64) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(String(password), salt, len, (err, dk) => {
      if (err) reject(err); else resolve(dk);
    });
  });
}

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = (await scryptAsync(password, salt)).toString('hex');
  return { salt, hash };
}

export async function verifyPassword(password, salt, hash) {
  if (!salt || !hash) return false;
  const test = await scryptAsync(password, salt);
  const b = Buffer.from(hash, 'hex');
  return test.length === b.length && crypto.timingSafeEqual(test, b);
}

// ---------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------
function sign(b64) { return crypto.createHmac('sha256', ensureSecret()).update(b64).digest('base64url'); }

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

export function makeToken(user) {
  const payload = {
    u: user.username,
    r: user.role || 'user',
    // Bumped whenever the account's authority changes, so old tokens die.
    v: Number(user.tokenVersion) || 0,
    exp: Date.now() + TOKEN_TTL_MS
  };
  const b64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${b64}.${sign(b64)}`;
}

export function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [b64, sig] = token.split('.');
  if (!b64 || !sig) return null;
  if (!safeEqual(sign(b64), sig)) return null;
  try {
    const p = JSON.parse(Buffer.from(b64, 'base64url').toString());
    if (!p.exp || Date.now() > p.exp) return null;

    // Authority is re-read from config, never trusted from the claim: a user
    // demoted or deleted five minutes ago must not keep admin for 30 days.
    const current = findUser(p.u);
    if (!current) return null;
    if ((Number(current.tokenVersion) || 0) !== (Number(p.v) || 0)) return null;

    // "View as" token (makeActAsToken): it only stays valid while the admin who
    // made it still exists, is still an admin, and has not had a password
    // reset / role change since.
    if (p.by) {
      const admin = findUser(p.by);
      if (!admin || (admin.role || 'user') !== 'admin') return null;
      if ((Number(admin.tokenVersion) || 0) !== (Number(p.bv) || 0)) return null;
      if ((current.role || 'user') === 'admin') return null;
      return { username: current.username, role: current.role || 'user', actingAdmin: admin.username };
    }

    return { username: current.username, role: current.role || 'user' };
  } catch { return null; }
}

// Admin "view as" (Nick, 2026-11-14): a session that IS the chosen normal user
// — same role, same requests, same approval queue — but remembers which admin
// opened it. Shorter life than a sign-in token.
const ACT_AS_TTL_MS = 12 * 3600 * 1000;
export function makeActAsToken(target, admin) {
  const payload = {
    u: target.username,
    r: target.role || 'user',
    v: Number(target.tokenVersion) || 0,
    by: admin.username,
    bv: Number(admin.tokenVersion) || 0,
    exp: Date.now() + ACT_AS_TTL_MS
  };
  const b64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${b64}.${sign(b64)}`;
}

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Permanent Requestrr ids (audit S3, 2026-11-14)
// ---------------------------------------------------------------------------
// The Seerr imitation (routes/overseerr.js) gives Requestrr one numeric id per
// account, and Requestrr sends it back as X-API-User. That id used to be the
// account's POSITION in the list (index + 1): deleting one account shifted
// everyone after it, so requests landed under the wrong person — and if an
// admin moved into that position, skipped approval.
//
// Now each account carries `rid`, assigned once and never reused:
//   * first run: accounts get their current position (index + 1), so every
//     number Requestrr already knows keeps pointing at the same person;
//   * later accounts take auth.nextRid, which only ever goes up.
function withRids(users, nextRid) {
  const list = users.map((u) => ({ ...u }));
  const has = (u) => Number.isInteger(u.rid) && u.rid > 0;
  let next = Math.max(Number(nextRid) || 1, 1, ...list.filter(has).map((u) => u.rid + 1));
  let changed = false;
  if (!list.some(has)) {
    list.forEach((u, i) => { u.rid = i + 1; });
    next = Math.max(next, list.length + 1);
    changed = list.length > 0;
  } else {
    const seen = new Set();
    for (const u of list) {
      if (!has(u) || seen.has(u.rid)) { u.rid = next++; changed = true; }
      seen.add(u.rid);
    }
  }
  if ((Number(nextRid) || 0) !== next) changed = true;
  return { users: list, nextRid: next, changed };
}

// Idempotent. Called at start-up and by the Requestrr routes.
export function ensureRequestrrIds() {
  const a = load().auth || {};
  const r = withRids(a.users || [], a.nextRid);
  if (r.changed) update({ auth: { users: r.users, nextRid: r.nextRid } });
  return r.users;
}

// A new account's entry with its permanent id, and the counter to store.
function addWithRid(users, entry) {
  const r = withRids(users, load().auth?.nextRid);
  return { users: [...r.users, { ...entry, rid: r.nextRid }], nextRid: r.nextRid + 1 };
}

export function findByRequestrrId(id) {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) return null;
  return ensureRequestrrIds().find((u) => u.rid === n) || null;
}

export function listUsers() { return (load().auth?.users || []).map((u) => ({ username: u.username, role: u.role || 'user', plex: !!u.plexId, thumb: u.thumb || '', rid: u.rid || null, password: !!(u.hash && u.salt) })); }
export function findUser(username) { return (load().auth?.users || []).find((u) => u.username.toLowerCase() === String(username).toLowerCase()); }
export function isEnabled() { return !!load().auth?.enabled; }
export function approvalsOn() { return !!load().auth?.approvals; }
export function hasAnyAdmin() { return (load().auth?.users || []).some((u) => (u.role || 'user') === 'admin'); }

// `noPassword`: an account that signs in with Plex or a passkey only (Plex
// import, audit S6). It used to get Math.random().toString(36).slice(-8) — not
// a secure random source, 8 characters, never shown to anyone. An admin can
// still give it a password later in Settings → Users.
export async function createUser({ username, password, role = 'user', noPassword = false }) {
  username = String(username || '').trim();
  if (!username) throw new Error('username required');
  if (!password && !noPassword) throw new Error('password required');
  if (findUser(username)) throw new Error('user already exists');
  const creds = noPassword ? {} : await hashPassword(password);
  update({ auth: addWithRid(load().auth?.users || [], { username, role, ...creds, tokenVersion: 0, isNew: true }) });
  return { username, role };
}

export async function setPassword(username, password) {
  const users = [...(load().auth?.users || [])];
  const i = users.findIndex((u) => u.username.toLowerCase() === String(username).toLowerCase());
  if (i < 0) throw new Error('user not found');
  // An empty password would then sign in with a blank password field.
  if (typeof password !== 'string' || !password) throw new Error('password required');
  const { salt, hash } = await hashPassword(password);
  // A password reset must terminate every existing session for that account.
  users[i] = { ...users[i], salt, hash, tokenVersion: (Number(users[i].tokenVersion) || 0) + 1 };
  update({ auth: { users } });
  return { username: users[i].username, role: users[i].role };
}

// `isNew` = has an account but was never here: they get a short welcome once.
export function isNew(username) { return !!findUser(username)?.isNew; }
export function welcomed(username) {
  const users = [...(load().auth?.users || [])];
  const i = users.findIndex((u) => u.username.toLowerCase() === String(username).toLowerCase());
  if (i < 0 || !users[i].isNew) return;
  const { isNew: _, ...rest } = users[i];
  users[i] = rest;
  update({ auth: { users } });
}

// First-run setup: the admin made a name and password first and then signed in
// to Plex as the server's owner. Same person, so the account gets that Plex
// identity (own watch history, and Plex sign-in from now on).
export function linkPlex(username, account) {
  const users = [...(load().auth?.users || [])];
  const i = users.findIndex((u) => u.username.toLowerCase() === String(username).toLowerCase());
  const pid = String(account.id || '');
  if (i < 0 || !pid || users[i].plexId || users.some((u) => String(u.plexId || '') === pid)) return false;
  users[i] = { ...users[i], plexId: pid, plexToken: account.token, thumb: account.thumb || users[i].thumb || '', email: account.email || users[i].email || '' };
  update({ auth: { users } });
  return true;
}

// Audit S5: removing or demoting the only admin left nobody able to open
// Settings or manage users again (short of editing settings.json on the NAS).
const LAST_ADMIN = 'This is the only admin account. Make another account an admin first.';
function isLastAdmin(users, i) {
  return (users[i].role || 'user') === 'admin' && users.filter((u) => (u.role || 'user') === 'admin').length <= 1;
}

export function setRole(username, role) {
  const users = [...(load().auth?.users || [])];
  const i = users.findIndex((u) => u.username.toLowerCase() === String(username).toLowerCase());
  if (i < 0) throw new Error('user not found');
  if (role !== 'admin' && isLastAdmin(users, i)) throw new Error(LAST_ADMIN);
  // Demoting an admin must take effect now, not in 30 days.
  users[i] = { ...users[i], role, tokenVersion: (Number(users[i].tokenVersion) || 0) + 1 };
  update({ auth: { users } });
  return { username: users[i].username, role };
}

// Deleting an account also deletes its passkeys and push devices (audit S5).
// Both are keyed by username: left behind, a NEW account created later with
// the same name inherited them — the old person's Face ID signed in as it, and
// the new person's notifications went to the old person's phone.
export function deleteUser(username) {
  const users = load().auth?.users || [];
  const i = users.findIndex((u) => u.username.toLowerCase() === String(username).toLowerCase());
  if (i < 0) throw new Error('user not found');
  if (isLastAdmin(users, i)) throw new Error(LAST_ADMIN);
  const name = users[i].username;
  update({ auth: { users: users.filter((_, k) => k !== i) } });
  let passkeys = 0, devices = 0;
  try { passkeys = passkey.removeAll({ username: name }).removed || 0; } catch (e) { console.warn('[auth] passkey cleanup failed:', e.message); }
  try { devices = push.removeAllFor(name); } catch (e) { console.warn('[auth] push cleanup failed:', e.message); }
  for (const [what, m] of [['choices', choices], ['reports', problems], ['Trakt', trakt]]) { try { m.forget(name); } catch (e) { console.warn(`[auth] ${what} cleanup failed:`, e.message); } }
  try { taste.forget(name); } catch (e) { console.warn('[auth] suggestions cleanup failed:', e.message); }
  if (passkeys || devices) console.log(`[auth] deleted "${name}": removed ${passkeys} passkey(s), ${devices} push device(s)`);
  return { ok: true, passkeys, devices };
}

export async function login(username, password) {
  const u = findUser(username);
  // No account, or one without a password (Plex/passkey only): same work and
  // same answer, so the response time does not tell the two apart.
  if (!u || !u.hash || !u.salt) {
    // Burn comparable CPU on an unknown username so response time does not
    // reveal whether the account exists.
    await scryptAsync(String(password || ''), 'nickseer-dummy-salt');
    return null;
  }
  if (!(await verifyPassword(password, u.salt, u.hash))) return null;
  return { token: makeToken(u), user: { username: u.username, role: u.role || 'user' } };
}

// Provision (or update) a user from a Plex identity. Stores
// plexId/thumb/plexToken (so they can browse their own Plex server later).
//
// `access` is plexauth.serverAccess() for this account. Rules (2026-11-14):
//   * An account already linked to this Plex id signs in — unless plex.tv says
//     it no longer has access to the server. (If access could not be checked,
//     an already-linked account is still let in, so a Plex hiccup does not
//     lock everyone out.)
//   * Anything else needs a CONFIRMED member of this server.
//   * A NickSeer account with the same NAME is never handed over by name
//     alone. It is linked once only if it has no Plex link yet AND is not an
//     admin (an unlinked admin is linked only for the server owner).
//     It used to match by name with no other check: a Plex user called
//     "petros" became the local account "Petros" without its password.
//   * The very first account becomes admin only for the server owner.
// Throws an Error with a user-facing message when sign-in is refused.
export function upsertPlexUser(account, access = { verified: false }) {
  const users = [...(load().auth?.users || [])];
  const pid = String(account.id || '');
  if (!pid) throw new Error('Plex did not return an account id.');
  let uname = account.username || ('plex_' + pid.slice(-6));
  const denied = access.verified && !access.member;
  const NO_ACCESS = 'This Plex account does not have access to this Plex server. Ask the owner to share it with you.';
  let existing = users.find((u) => u.plexId != null && String(u.plexId) === pid);
  if (denied) throw new Error(NO_ACCESS);
  if (!existing) {
    if (!access.verified) throw new Error('Could not check this Plex account against the Plex server' + (access.reason ? ` (${access.reason})` : '') + '. Try again in a moment.');
    const byName = users.find((u) => u.username.toLowerCase() === uname.toLowerCase());
    const linkable = byName && !byName.plexId && ((byName.role || 'user') !== 'admin' || access.owner);
    if (linkable) existing = byName;
  }
  if (!existing && users.length === 0 && !access.owner) {
    throw new Error('The first account must be the owner of the Plex server.');
  }
  const role = existing ? (existing.role || 'user') : (users.length === 0 ? 'admin' : 'user');
  let tokenVersion = 0;
  if (existing) {
    const i = users.indexOf(existing);
    tokenVersion = Number(existing.tokenVersion) || 0;
    users[i] = { ...existing, plexId: pid, thumb: account.thumb || existing.thumb || '', plexToken: account.token, email: account.email || existing.email || '', tokenVersion };
    uname = existing.username;
  } else {
    // ensure unique username
    let n = uname, k = 1; while (users.find((u) => u.username.toLowerCase() === n.toLowerCase())) n = uname + (++k);
    const added = addWithRid(users, { username: n, role, plexId: pid, thumb: account.thumb || '', plexToken: account.token, email: account.email || '', tokenVersion: 0, isNew: true });
    update({ auth: added });
    uname = n;
    const user = { username: uname, role, tokenVersion: 0 };
    return { token: makeToken(user), user: { username: uname, role } };
  }
  update({ auth: { users } });
  const user = { username: uname, role, tokenVersion };
  return { token: makeToken(user), user: { username: uname, role } };
}

export function findByPlexId(id) { return (load().auth?.users || []).find((u) => u.plexId != null && String(u.plexId) === String(id)); }

// Which accounts the "Who's watching?" picker may show to `viewer` (the result
// of verifyToken, or null).
//   login disabled -> everyone (there is no identity to scope by)
//   admin          -> everyone, with roles
//   normal user    -> only themselves
//   signed out     -> nothing (the list used to be public, which handed any
//                     visitor every username on the server)
export function visibleProfiles(viewer) {
  const users = load().auth?.users || [];
  const shape = (u, withRole) => ({
    id: u.username,
    name: u.username,
    thumb: u.thumb || '',
    isAccount: true,
    plex: !!u.plexToken,
    ...(withRole ? { role: u.role || 'user' } : {})
  });
  if (!isEnabled()) return users.map((u) => shape(u, false));
  if (!viewer) return [];
  if (viewer.role === 'admin') return users.map((u) => shape(u, true));
  const me = String(viewer.username).toLowerCase();
  return users.filter((u) => u.username.toLowerCase() === me).map((u) => shape(u, true));
}

// Binds a Plex PIN id to this server. /plex/check/:id is unauthenticated and
// PIN ids are small sequential integers, so without this anyone could poll
// neighbouring ids and collect the session of whoever is signing in. The value
// only ever reaches the browser that created the PIN.
export function plexPinState(id) {
  return crypto.createHmac('sha256', ensureSecret()).update('plexpin:' + String(id)).digest('base64url').slice(0, 32);
}
export function plexPinStateOk(id, state) {
  return !!state && safeEqual(plexPinState(id), state);
}

export default { isNew, welcomed, linkPlex, ensureRequestrrIds, findByRequestrrId, visibleProfiles, plexPinState, plexPinStateOk, ensureSecret, hashPassword, verifyPassword, makeToken, makeActAsToken, verifyToken, listUsers, findUser, isEnabled, approvalsOn, hasAnyAdmin, createUser, setPassword, setRole, deleteUser, login, upsertPlexUser, findByPlexId };

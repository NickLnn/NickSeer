// plexauth.js — "Sign in with Plex" (OAuth PIN flow).
// 1) create a PIN → returns {id, code}; the UI redirects the browser to
//    app.plex.tv/auth#?clientID=...&code=...&forwardUrl=...
// 2) after the user approves, we poll the PIN by id → get the authToken
// 3) fetch the Plex account (username/email/thumb) with that token
// A NickSeer user is then auto-provisioned from the Plex identity.
import crypto from 'crypto';
import { load, update } from '../config.js';

const PLEX_API = 'https://plex.tv/api/v2';
const PRODUCT = 'NickSeer';

function clientId() {
  const c = load();
  if (c.plexAuth?.clientId) return c.plexAuth.clientId;
  const id = crypto.randomUUID();
  update({ plexAuth: { clientId: id } });
  return id;
}

function headers() {
  return {
    accept: 'application/json',
    'X-Plex-Product': PRODUCT,
    'X-Plex-Client-Identifier': clientId()
  };
}

// Step 1 — create a strong PIN.
export async function createPin() {
  const res = await fetch(`${PLEX_API}/pins?strong=true`, { method: 'POST', headers: headers(), signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`plex pins ${res.status}`);
  const data = await res.json();
  return { id: data.id, code: data.code, clientId: clientId(), product: PRODUCT };
}

// Step 2 — poll a PIN; returns authToken once claimed (else null).
export async function checkPin(id) {
  const url = new URL(`${PLEX_API}/pins/${id}`);
  const res = await fetch(url, { headers: headers(), signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`plex pin ${res.status}`);
  const data = await res.json();
  return data.authToken || null;
}

// Step 3 — resolve the Plex account for a token.
export async function accountFor(token) {
  const res = await fetch(`${PLEX_API}/user`, { headers: { ...headers(), 'X-Plex-Token': token }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`plex user ${res.status}`);
  const u = await res.json();
  return {
    id: String(u.id || u.uuid || ''),
    username: u.username || u.title || u.friendlyName || 'plexuser',
    email: u.email || '',
    thumb: u.thumb || '',
    token
  };
}

// Step 4 — does this Plex account have access to OUR Plex server?
//
// Sign in with Plex used to accept ANY Plex account: plex.tv only proves who
// someone is, not that they have anything to do with this server. Now the
// account's own server list (plex.tv/resources, asked with THEIR token) must
// contain this server's machineIdentifier.
//   { verified: true,  member, owner }   plex.tv answered
//   { verified: false, reason }          could not check (server not set up,
//                                        Plex or plex.tv unreachable)
let machine = { url: '', id: '', at: 0 };
async function machineId() {
  const base = String(load().services?.plex?.url || '').replace(/\/+$/, '');
  if (!base) throw new Error('The Plex server is not set up in Settings yet.');
  if (machine.id && machine.url === base && Date.now() - machine.at < 6 * 3600 * 1000) return machine.id;
  // /identity needs no token and returns only the server's public identifier.
  const res = await fetch(`${base}/identity`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error(`plex identity ${res.status}`);
  const id = String((await res.json())?.MediaContainer?.machineIdentifier || '');
  if (!id) throw new Error('plex identity: no machineIdentifier');
  machine = { url: base, id, at: Date.now() };
  return id;
}

export async function serverAccess(token) {
  let id;
  try { id = await machineId(); } catch (e) { return { verified: false, reason: e.message }; }
  try {
    const res = await fetch(`${PLEX_API}/resources?includeHttps=1&includeRelay=0`, { headers: { ...headers(), 'X-Plex-Token': token }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return { verified: false, reason: `plex resources ${res.status}` };
    const list = await res.json();
    const mine = (Array.isArray(list) ? list : []).find((r) => String(r.clientIdentifier || '') === id && String(r.provides || '').split(',').includes('server'));
    return { verified: true, member: !!mine, owner: !!(mine && mine.owned === true) };
  } catch (e) { return { verified: false, reason: e.message }; }
}

// The key a person's own Plex account has for THIS server, so the server can be
// asked what they watched and which libraries they can open. null = the account
// no longer has access (or signed out); throws when plex.tv does not answer.
export async function serverToken(token) {
  const id = await machineId();
  const res = await fetch(`${PLEX_API}/resources?includeHttps=1&includeRelay=0`, { headers: { ...headers(), 'X-Plex-Token': token }, signal: AbortSignal.timeout(8000) });
  if (res.status === 401 || res.status === 403) return null;
  if (!res.ok) throw new Error(`plex resources ${res.status}`);
  const list = await res.json();
  return (Array.isArray(list) ? list : []).find((r) => String(r.clientIdentifier || '') === id)?.accessToken || null;
}

// Every server an account can use, for connecting NickSeer to one of them
// (plexlink.js). Holds keys: never send this to a browser as it is.
export async function serversOf(token) {
  const res = await fetch(`${PLEX_API}/resources?includeHttps=1&includeRelay=1`, { headers: { ...headers(), 'X-Plex-Token': token }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`plex resources ${res.status}`);
  const list = await res.json();
  return (Array.isArray(list) ? list : [])
    .filter((r) => String(r.provides || '').split(',').includes('server') && r.clientIdentifier)
    .map((r) => ({ id: String(r.clientIdentifier), name: r.name || 'Plex server', owned: r.owned === true, token: r.accessToken || token, connections: Array.isArray(r.connections) ? r.connections : [] }));
}

// Build the hosted auth URL the browser must visit.
export function authUrl(code, forwardUrl) {
  const params = new URLSearchParams();
  params.set('clientID', clientId());
  params.set('code', code);
  params.set('context[device][product]', PRODUCT);
  if (forwardUrl) params.set('forwardUrl', forwardUrl);
  return `https://app.plex.tv/auth#?${params.toString()}`;
}

export default { createPin, checkPin, accountFor, serverAccess, serverToken, serversOf, authUrl, clientId };

// plexlink.js — "Sign in with Plex" for the SERVER's own settings: the owner
// signs in on plex.tv, NickSeer finds their server, works out which address it
// can reach, and stores address + token. Used by first-run setup and by
// Settings › Plex. (Signing in as a NickSeer user is routes/auth.js.)
//
// The Plex token never goes to the browser: it is held here for a few minutes
// under the PIN, and the browser only gets server names to choose from.
import auth from './auth.js';
import plex from './plex.js';
import plexauth from './plexauth.js';
import { load, update } from '../config.js';

const HOLD_MS = 15 * 60 * 1000;
const held = new Map(); // PIN id -> { token, account, servers, at }

const problem = (message, status) => Object.assign(new Error(message), { status });
export const cleanAddress = (text) => {
  const s = String(text || '').trim();
  if (!s) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `http://${s}`);
    return /^https?:$/.test(u.protocol) ? u.origin : '';
  } catch { return ''; }
};

// Step 1: a PIN, and the Plex page to open for it. `forwardUrl` is where Plex
// sends the browser back to (phones cannot use a second window).
export async function start(forwardUrl) {
  const pin = await plexauth.createPin();
  const state = auth.plexPinState(pin.id);
  let back = '';
  try {
    const f = new URL(String(forwardUrl || ''));
    if (f.protocol === 'http:' || f.protocol === 'https:') {
      f.searchParams.set('plexlink', String(pin.id));
      f.searchParams.set('plexlinkstate', state);
      back = f.toString();
    }
  } catch { /* Plex then shows its own "done" page */ }
  return { id: pin.id, state, authUrl: plexauth.authUrl(pin.code, back) };
}

async function claimed(id, state) {
  if (!auth.plexPinStateOk(id, String(state || ''))) throw problem('This Plex sign-in is not valid. Start again.', 403);
  for (const [k, h] of held) if (Date.now() - h.at > HOLD_MS) held.delete(k);
  const had = held.get(String(id));
  if (had) return had;
  const token = await plexauth.checkPin(id);
  if (!token) return null;
  const [account, servers] = await Promise.all([plexauth.accountFor(token), plexauth.serversOf(token)]);
  const h = { token, account, servers, at: Date.now() };
  held.set(String(id), h);
  return h;
}

// Step 2: has the person finished on plex.tv? If so: who, and which servers.
export async function check(id, state) {
  const h = await claimed(id, state);
  if (!h) return { ok: true, pending: true };
  return {
    ok: true, pending: false,
    account: { name: h.account.username, thumb: h.account.thumb },
    servers: h.servers.map((s) => ({ id: s.id, name: s.name, owned: s.owned }))
  };
}

// Home address first (plain http works without Plex's certificates), then
// Plex's own secure names, the outside address, and the slow relay last.
export function addressesOf(server) {
  const rank = (c) => (c.relay ? 3 : c.local ? 0 : 2);
  const out = [];
  for (const c of [...server.connections].sort((a, b) => rank(a) - rank(b))) {
    if (c.local && c.address && c.port) out.push(`http://${String(c.address).includes(':') ? `[${c.address}]` : c.address}:${c.port}`);
    if (c.uri) out.push(c.uri);
  }
  return [...new Set(out.map(cleanAddress).filter(Boolean))].slice(0, 12);
}

// Is it that very server? A home address can belong to something else here, so
// this is asked before any token is sent there.
async function answersAs(url, id) {
  try {
    const res = await fetch(`${url}/identity`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(5000) });
    return res.ok && String((await res.json())?.MediaContainer?.machineIdentifier || '') === id;
  } catch { return false; }
}

// Step 3: use this server. With `setup` (first run only) the server's owner
// also becomes the admin, and signing in is switched on from that moment. An
// `admin` made with a password a step earlier gets the Plex identity instead.
export async function use(id, state, { server, address, setup, admin } = {}) {
  const h = await claimed(id, state);
  if (!h) throw problem('Finish signing in to Plex first.', 409);
  const s = h.servers.find((x) => x.id === String(server || ''));
  if (!s) throw problem('That server is not on this Plex account.', 400);

  const typed = address ? cleanAddress(address) : '';
  if (address && !typed) throw problem('That does not look like an address. Example: 192.168.1.100:32400', 400);
  const list = typed ? [typed] : addressesOf(s);
  const answers = await Promise.all(list.map((u) => answersAs(u, s.id)));
  const url = list.find((_, i) => answers[i]);
  if (!url) {
    return { ok: false, unreachable: true, error: typed
      ? `${s.name} does not answer at ${typed}.`
      : `NickSeer could not reach ${s.name}. Type the address it has on your network.` };
  }

  // Your own server takes the account's token, which also works on plex.tv
  // (friends, watchlists). A friend's server has its own key.
  const token = s.owned ? h.token : s.token;
  const info = await plex.testWithSections({ url, token });
  const was = load().services.plex || {};
  const same = !!was.url && (was.machineId === s.id || await answersAs(cleanAddress(was.url), s.id));
  const selectedLibraries = same ? was.selectedLibraries || [] : [];
  update({ services: { plex: { url, token, server: s.name, machineId: s.id, selectedLibraries } } });

  const out = { ok: true, server: s.name, owned: s.owned, url, sections: info.sections, selectedLibraries };
  if (setup && s.owned && !load().configured) {
    const users = load().auth?.users || [];
    if (!users.length) {
      const me = auth.upsertPlexUser(h.account, { verified: true, member: true, owner: true });
      auth.welcomed(me.user.username); // setup is their welcome
      update({ auth: { enabled: true } });
      out.session = { token: me.token, user: me.user };
    } else if (admin) auth.linkPlex(admin, h.account);
    update({ plexAuth: { enabled: true } });
  }
  return out;
}

export default { start, check, use, addressesOf, cleanAddress };

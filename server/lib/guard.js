// guard.js — two checks used by the /api guard in server/index.js (audit S4).
//
// 1. crossSiteBlocked(req)
//    A web page on ANOTHER site could make the admin's browser send a change
//    to NickSeer (a hidden form or fetch). With login off nothing else stops
//    it; with login on the Bearer token already does, but this is cheap belt
//    and braces. Browsers mark every request with `Sec-Fetch-Site`:
//      same-origin   the NickSeer page itself (LAN address, Cloudflare address,
//                    installed app — whichever address it was opened on)
//      none          typed / bookmarked by the user
//      same-site     another app on the same domain (e.g. sub.example.com)
//      cross-site    any other website
//    Only same-origin and none may change anything. The browser sets this
//    header itself; a page cannot forge it, and a proxy/tunnel does not alter
//    it — no host names are compared. Requests WITHOUT it (curl, Requestrr,
//    Sonarr, scripts) are not browser requests a hostile page could trigger,
//    and pass as before.
//
// 2. fromOutside(req) + isAdminPath(path)
//    With login OFF there is no identity, so every admin page (settings incl.
//    the integration secrets, user management, host details) was open to
//    whoever could reach NickSeer — including through the Cloudflare tunnel.
//    Now, once first-run setup is done and while login is off, admin paths
//    answer only requests that did NOT come through a proxy/tunnel. Cloudflare
//    always adds CF-Connecting-IP (and cloudflared adds X-Forwarded-For); a
//    visitor cannot remove them. Home-network use is unchanged.

const CHANGES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function crossSiteBlocked(req) {
  if (!CHANGES.has(String(req.method || '').toUpperCase())) return false;
  const site = String(req.headers?.['sec-fetch-site'] || '').toLowerCase();
  return site === 'cross-site' || site === 'same-site';
}

export function fromOutside(req) {
  const h = req.headers || {};
  if (h['cf-connecting-ip'] || h['cf-ray']) return true;
  if (h['x-forwarded-for'] || h['forwarded'] || h['x-real-ip']) return true;
  const peer = String(req.socket?.remoteAddress || '').replace(/^::ffff:/, '');
  return !isPrivate(peer);
}

function isPrivate(ip) {
  if (!ip) return true;   // unknown: do not lock the LAN out
  if (ip === '::1' || ip === '127.0.0.1' || ip.startsWith('127.')) return true;
  if (/^10\./.test(ip) || /^192\.168\./.test(ip) || /^169\.254\./.test(ip)) return true;
  const m = /^172\.(\d+)\./.exec(ip); if (m && +m[1] >= 16 && +m[1] <= 31) return true;
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip)) return true;   // CGNAT / Tailscale
  if (/^f[cd]/i.test(ip) || /^fe80:/i.test(ip)) return true;              // IPv6 private / link-local
  return false;
}

// Paths only an admin may use (kept in step with the role checks in index.js
// and the requireAdmin() calls in routes/auth.js).
export function isAdminPath(p) {
  if (p.startsWith('/api/settings') && p !== '/api/settings/status') return true;
  if (p.startsWith('/api/health-detail')) return true;
  if (p.startsWith('/api/discover/live')) return true;
  if (p.startsWith('/api/library')) return true;
  if (p.startsWith('/api/auth/users')) return true;
  if (p === '/api/status/plex/sync') return true;   // full Plex scan (S18)
  return ['/api/auth/enable', '/api/auth/approvals', '/api/auth/plex/import', '/api/auth/plex/enable'].includes(p);
}

export default { crossSiteBlocked, fromOutside, isAdminPath };

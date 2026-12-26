// Simple request choices for non-admin users.
//
// Non-admins no longer see Radarr/Sonarr profiles, root folders or tags. They
// pick a QUALITY (4K / 1080p / Any) and a TYPE (Movie or Documentary; TV
// Series or Docuseries), and see one total of free storage. From those two
// picks NickSeer SUGGESTS the real profile and root folder:
//
//   4K     → a profile whose name has 4K/2160/UHD and HDR   (e.g. "4K HDR MID")
//   1080p  → a profile whose name has 1080 and MID           (e.g. "HD-1080p MID")
//   Any    → the default profile from Settings
//   Documentary / Docuseries → a root folder whose path has "docu" (e.g. /documentaries)
//
// The suggestion is stored on the pending request; the admin sees it and can
// change it with Edit before approving. When no profile/folder matches, the
// default is used, the same as a request with no choice at all.

export const QUALITIES = ['4k', '1080', 'any'];
export const TYPES = ['main', 'docu'];

export function cleanQuality(v) { return QUALITIES.includes(v) ? v : 'any'; }
export function cleanType(v) { return TYPES.includes(v) ? v : 'main'; }

// Best match first: every pattern in a rule must be in the profile name.
const PROFILE_RULES = {
  '4k': [[/4k|2160|uhd|ultra.?hd/i, /hdr/i], [/4k|2160|uhd|ultra.?hd/i]],
  '1080': [[/1080/i, /mid/i], [/1080/i]]
};

export function suggestProfile(profiles, quality, fallbackId = null) {
  const list = Array.isArray(profiles) ? profiles : [];
  for (const rule of PROFILE_RULES[quality] || []) {
    const hit = list.find((p) => rule.every((re) => re.test(String(p.name || ''))));
    if (hit) return hit.id;
  }
  return fallbackId ?? null;
}

export function suggestRoot(roots, type, fallback = '') {
  if (type === 'docu') {
    const hit = (Array.isArray(roots) ? roots : []).find((f) => /docu/i.test(String(f.path || '')));
    if (hit) return hit.path;
  }
  return fallback || '';
}

// One storage figure for every disk the root folders sit on, Radarr and
// Sonarr together. Each root folder is matched to the diskspace entry it
// lives on (longest path prefix) to get the disk's total size. The same disk
// seen by both apps (different mount paths, same physical disk) is counted
// once: same total size and free space within 2%.
export function sumStorage(parts) {
  const disks = [];
  for (const { roots, disks: space } of parts || []) {
    for (const f of roots || []) {
      const p = String(f.path || '');
      const mount = (space || [])
        .filter((d) => d.path && (p === d.path || p.startsWith(d.path.replace(/\/+$/, '') + '/') || d.path === '/'))
        .sort((a, b) => b.path.length - a.path.length)[0];
      const free = Number(mount?.freeSpace ?? f.freeSpace) || 0;
      const total = Number(mount?.totalSpace ?? f.totalSpace) || 0;
      if (!free && !total) continue;
      const dup = disks.find((d) => total && d.total === total && Math.abs(d.free - free) <= Math.max(d.free, free) * 0.02);
      if (!dup) disks.push({ free, total });
    }
  }
  const free = disks.reduce((s, d) => s + d.free, 0);
  const allTotals = disks.length && disks.every((d) => d.total);
  return { free, total: allTotals ? disks.reduce((s, d) => s + d.total, 0) : null, disks: disks.length };
}

// Labels for notifications and the approvals list.
export function qualityLabel(q) { return { '4k': '4K', '1080': '1080p', any: 'Any' }[q] || ''; }
export function typeLabel(media, t) {
  const tv = media === 'tv' || media === 'show';
  if (t === 'docu') return tv ? 'Docuseries' : 'Documentary';
  if (t === 'main') return tv ? 'TV Series' : 'Movie';
  return '';
}

// One person's plays, from both histories. Same person rule as Home: the linked
// Plex number when there is one, never somebody else's.
import plex from './plex.js';
import tautulli from './tautulli.js';
import { load } from '../config.js';
import { personOf, tokenOf, norm } from '../recommend/engine.js';
import { cached } from '../lib/cache.js';
import { mergePlays } from './libstats.js';

const on = (s, k) => !!(s?.url && s[k]);
export async function playsOf(username) {
  const { services } = load(), { name, plexId } = personOf(username);
  let failed = null, answered = 0;
  const read = async (job) => { try { const r = await job(); answered++; return r; } catch (e) { failed = e; console.warn('[watched]', e.message); return []; } };
  const [t, p] = await Promise.all([
    on(services.tautulli, 'apikey') ? read(async () => {
      if (!name) return tautulli.plays();
      const who = plexId ? Number(plexId) : await tautulli.resolveUserId(name);
      if (who === undefined) { await tautulli.users(); return []; }
      return tautulli.plays(who);
    }) : [],
    on(services.plex, 'token') ? read(async () => {
      if (!name) return plex.plays();
      const who = await plex.accountIdFor({ plexId, name });
      return who == null ? [] : plex.plays(who);
    }) : []
  ]);
  if (failed && !answered) throw failed;
  // Nobody signed in and several people's plays: nobody's.
  if (!name && [t, p].some((l) => new Set(l.map((x) => x.who)).size > 1)) return null;
  return mergePlays(t, p);
}
// Which episodes in the library one person has seen: { showKey: { last, added,
// seasons: { 1: { key, of, seen } }, next: { season, episode } } }. From their own
// marks in Plex, when NickSeer has their key, and from their own plays. null when
// nobody is chosen and several people watched.
export const seriesOf = (username) => cached(`watched:series:${String(username || '').toLowerCase()}`, 10 * 60 * 1000, async () => {
  const [all, plays] = await Promise.all([tokenOf(username).then((t) => plex.episodes(t)), playsOf(username)]);
  if (!plays) return null;
  const done = new Set(), last = new Map();
  const id = (show, s, e) => `${norm(show)}:${s}:${e}`;
  for (const p of plays) {
    if (!p.ep) continue;
    if (p.done || p.ticked) { if (p.key) done.add(p.key); done.add(id(p.show, p.season, p.episode)); }
    for (const k of [p.showKey, norm(p.show)]) if (k) last.set(k, Math.max(last.get(k) || 0, p.at || 0));
  }
  const out = {};
  for (const e of all.sort((a, b) => a.season - b.season || a.episode - b.episode)) {
    if (!e.showKey || !e.season) continue;      // no specials
    const s = (out[e.showKey] ||= { last: last.get(e.showKey) || last.get(norm(e.show)) || 0, added: 0, seasons: {}, next: null });
    const x = (s.seasons[e.season] ||= { key: e.seasonKey, of: 0, seen: 0 });
    x.of++; s.added = Math.max(s.added, e.added);
    // Next: the first one after the last one they saw; else the first unseen.
    if (e.seen || done.has(e.key) || done.has(id(e.show, e.season, e.episode))) { x.seen++; s.after = null; } else { s.first ||= { season: e.season, episode: e.episode }; s.after ||= { season: e.season, episode: e.episode }; }
  }
  for (const s of Object.values(out)) { s.next = s.after || s.first || null; delete s.after; delete s.first; }
  return { shows: out };
}).then((r) => r?.shows || null);
export default { playsOf, seriesOf };

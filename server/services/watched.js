// One person's plays, from both histories. Same person rule as Home: the linked
// Plex number when there is one, never somebody else's.
import plex from './plex.js';
import tautulli from './tautulli.js';
import { load } from '../config.js';
import { personOf } from '../recommend/engine.js';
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
export default { playsOf };

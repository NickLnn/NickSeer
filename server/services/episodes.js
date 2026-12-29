// "New episode" messages. Every ten minutes Plex is asked which episodes were
// added since the last look; whoever really watches that series gets one message
// per series. Nothing is sent at night: what arrives then waits for the morning.
import plex from './plex.js';
import push from './push.js';
import auth from './auth.js';
import choices from './choices.js';
import store from './tastestore.js';
import { playsOf } from './watched.js';
import { keyIndex, norm } from '../recommend/engine.js';
import { jsonStore } from '../lib/store.js';
import { load } from '../config.js';

const EVERY_MS = 10 * 60 * 1000, FIRST_MS = 90 * 1000;
const SETTLE = 180;                    // seconds: let the rest of a season arrive
const RECENT = 548 * 86400;            // 18 months: long enough for a break between seasons
const KEEP = 90 * 86400;
const state = jsonStore('episodes.json', (s) => { if (!s.sent || typeof s.sent !== 'object') s.sent = {}; });

export const quiet = (d = new Date()) => d.getHours() >= 23 || d.getHours() < 9;
const place = (e) => e.season * 10000 + e.episode;

// Which of the new episodes of ONE series matter to this person: they saw at least
// two episodes, not years ago, and are in this season or the one before it.
export function wanted(fresh, plays, now = Date.now() / 1000) {
  const { showKey, show } = fresh[0], name = norm(show);
  const mine = plays.filter((p) => p.ep && ((showKey && p.showKey === showKey) || norm(p.show) === name) && (p.done || p.percent >= 50));
  const real = mine.filter((p) => !p.ticked);
  if (new Set(real.map(place)).size < 2 || now - Math.max(...real.map((p) => p.at)) > RECENT) return [];
  const last = mine.reduce((a, p) => Math.max(a, place(p)), 0), season = Math.floor(last / 10000);
  return fresh.filter((e) => place(e) > last && e.season <= season + 1);
}
export function messageOf(show, list) {
  const l = [...list].sort((a, b) => place(a) - place(b)), one = l[0], last = l[l.length - 1];
  const body = l.length === 1 ? `Season ${one.season}, episode ${one.episode} is ready to watch`
    : one.season === last.season ? `${l.length} new episodes of season ${one.season} are ready to watch` : `${l.length} new episodes are ready to watch`;
  return { title: show, body };
}

let busy = false;
export async function check({ now = Date.now() / 1000, force = false } = {}) {
  if (busy || (!force && quiet())) return { skipped: true };
  const { services } = load();
  if (!services.plex?.url || !services.plex?.token) return { skipped: true };
  busy = true;
  try {
    const s = state.data();
    // The first look only remembers where to start: no messages about old things.
    if (!s.since) { s.since = Math.floor(now); state.save(); return { first: true }; }
    const people = auth.listUsers().map((u) => u.username).filter((u) => choices.get(u).episodes && push.countFor({ username: u }) > 0);
    const found = (await plex.newEpisodes(s.since)).filter((e) => e.addedAt <= now - SETTLE);
    const id = (e) => `${norm(e.show)}:${e.season}:${e.episode}`, seen = new Set();
    // A better copy of an episode is not a new episode.
    const fresh = found.filter((e) => !s.sent[id(e)] && !seen.has(id(e)) && seen.add(id(e)));
    let messages = 0;
    if (fresh.length && people.length) {
      const ids = keyIndex(await plex.libraryMap().catch(() => ({}))), shows = Map.groupBy ? Map.groupBy(fresh, (e) => e.showKey) : fresh.reduce((m, e) => m.set(e.showKey, [...(m.get(e.showKey) || []), e]), new Map());
      for (const who of people) {
        const plays = await playsOf(who), no = store.notInterested(who);
        for (const [key, list] of shows) {
          const tv = ids.get(key), hit = tv && no.has(`tv:${tv.id}`) ? [] : wanted(list, plays || [], now);
          if (!hit.length) continue;
          await push.sendTo([who], { ...messageOf(list[0].show, hit), tag: 'episode-' + key, url: tv ? `/?open=tv:${tv.id}` : '/' });
          messages++;
        }
      }
    }
    // Only now: a look that failed is done again in full.
    for (const e of fresh) s.sent[id(e)] = Math.floor(now);
    for (const k of Object.keys(s.sent)) if (now - s.sent[k] > KEEP) delete s.sent[k];
    if (found.length) s.since = Math.max(s.since, ...found.map((e) => e.addedAt));
    if (found.length) state.save();
    return { episodes: fresh.length, messages };
  } finally { busy = false; }
}
export function start() {
  const run = () => check().then((r) => { if (r.messages) console.log(`[episodes] ${r.messages} message(s) about ${r.episodes} new episode(s)`); }).catch((e) => console.warn('[episodes] will look again:', e.message));
  setTimeout(run, FIRST_MS).unref();
  setInterval(run, EVERY_MS).unref();
}
export default { start, check, wanted, messageOf, quiet };

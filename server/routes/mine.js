// What belongs to the person who is signed in: their reports, their choices,
// their year, and "Watch together". Closed to an admin who is looking at somebody
// else's profile.
import express from '../mini.js';
import auth from '../services/auth.js';
import problems from '../services/problems.js';
import choices from '../services/choices.js';
import trakt from '../services/trakt.js';
import push from '../services/push.js';
import plex from '../services/plex.js';
import tmdb from '../services/tmdb.js';
import ratings from '../services/ratings.js';
import finder from '../recommend/finder.js';
import { yearOf } from '../recommend/year.js';
import { briefOf, forgetRows } from '../recommend/engine.js';
import * as telegram from '../services/telegram.js';
import * as discord from '../services/discord.js';
import { cached, TTL_HOUR } from '../lib/cache.js';
import { allow } from '../lib/ratelimit.js';

const router = express.Router();
const fail = (res, e, code = 200) => res.status(code).json({ error: e.message });
// Never the name in the request: only who the server knows this is.
const meOf = (req) => req.user?.username || '';
const acting = (req, res) => { if (!req.user?.actingAdmin) return false; res.status(403).json({ error: `Only ${req.user.username} can use this.` }); return true; };

// ---- report a problem ----
router.get('/problems', (req, res) => {
  const { media, id } = req.query;
  res.json({ kinds: problems.KINDS, problems: problems.of(req.user?.actingAdmin || meOf(req)).filter((p) => !id || (p.media === media && String(p.tmdbId) === String(id))) });
});
router.post('/problems', async (req, res) => {
  const by = req.user?.actingAdmin || meOf(req), { media, id } = req.body || {};
  if (!allow(`problem:${by || req.ip}`, 10, 10 * 60000)) return res.status(200).json({ error: 'Many reports at once. Try again in a few minutes.' });
  try {
    if (!['movie', 'tv'].includes(media) || !/^\d{1,10}$/.test(String(id))) throw new Error('bad title');
    const d = await briefOf(media, id), title = d.title || d.name;
    if (!plex.isMediaInLibrary(await plex.libraryMap(), { id, media, title, originalTitle: d.original_title || d.original_name, year: (d.release_date || d.first_air_date || '').slice(0, 4) })) throw new Error('This title is not in the library.');
    const r = problems.report(by, { ...req.body, title, poster: tmdb.img(d.poster_path, 'w185') }), p = r.problem;
    if (!r.again) {
      const admins = auth.listUsers().filter((u) => u.role === 'admin' && u.username.toLowerCase() !== by.toLowerCase()).map((u) => u.username), kind = problems.KINDS[p.kind];
      push.sendTo(admins, { title: 'Problem reported', body: `${problems.label(p)}: ${kind}`, tag: 'problem-' + p.id, url: '/?tab=problems#library' }).catch((e) => console.warn('[problems] not sent:', e.message));
      const note = { title: problems.label(p), media, poster: p.poster, tmdbId: p.tmdbId, by, issueType: kind, message: [p.note, by && `From ${by}`].filter(Boolean).join(' · ') };
      telegram.notify('issue', note); discord.notify('issue', note);
    }
    res.json({ ok: true, ...r });
  } catch (e) { fail(res, e); }
});
router.post('/problems/:id/withdraw', (req, res) => { try { problems.withdraw(req.params.id, req.user?.actingAdmin || meOf(req)); res.json({ ok: true }); } catch (e) { fail(res, e); } });

// ---- choices ----
router.get('/choices', (req, res) => res.json({ signedIn: !!meOf(req), devices: push.countFor(req.user), ...choices.get(meOf(req)) }));
router.post('/choices', (req, res) => {
  if (acting(req, res)) return;
  try { res.json({ ok: true, ...choices.set(meOf(req), String(req.body?.name || ''), req.body?.on === true) }); } catch (e) { fail(res, e); }
});

// ---- Trakt ----
// Only ever the signed-in person's own account; the keys never leave the server.
const traktOf = (req) => ({ signedIn: !!meOf(req), me: meOf(req), ...trakt.state(meOf(req)) });
const ownTrakt = (job) => async (req, res) => {
  if (acting(req, res)) return;
  const me = meOf(req);
  if (!me) return fail(res, new Error('Sign in first.'));
  try { res.json({ ok: true, ...await job(me, req.body || {}) }); } catch (e) { console.warn('[trakt]', e.message); fail(res, e.name === 'TimeoutError' || e.message === 'fetch failed' ? new Error('Trakt does not answer just now. Try again in a minute.') : e); }
};
router.get('/trakt', (req, res) => { if (!acting(req, res)) res.json(traktOf(req)); });
router.post('/trakt/connect', ownTrakt((me) => { if (!allow(`trakt:${me}`, 6, 10 * 60000)) throw new Error('Many tries at once. Try again in a few minutes.'); return trakt.begin(me); }));
router.post('/trakt/check', ownTrakt(async (me) => { const now = await trakt.check(me); if (now === 'ok') forgetRows(me); return { now, ...trakt.state(me) }; }));
router.post('/trakt/read', ownTrakt(async (me) => { if (!allow(`trakt-read:${me}`, 4, 60000)) throw new Error('It was read just now.'); await trakt.sync(me); return trakt.state(me); }));
router.post('/trakt/disconnect', ownTrakt(async (me) => { await trakt.disconnect(me); forgetRows(me); return trakt.state(me); }));
// An admin browsing with somebody else's profile marks things for them, so that
// must not end up in the admin's own Trakt: `who` has to be the signed-in person.
router.post('/trakt/seen', ownTrakt(async (me, b) => (String(b.who || '').toLowerCase() === me.toLowerCase() ? { now: await trakt.tell(me, b.media, b.id, b.on === true, b.all === true) } : { now: 'off' })));

// ---- your year ----
router.get('/year', async (req, res) => {
  if (acting(req, res)) return;
  const me = meOf(req), year = /^\d{4}$/.test(String(req.query.year)) ? req.query.year : '';
  try { res.json(await cached(`year:v1:${me.toLowerCase()}:${year}`, (v) => (v.error ? 1000 : TTL_HOUR), () => yearOf(me, year))); } catch (e) { console.warn('[year]', e.message); fail(res, new Error('Your history could not be read just now.')); }
});

// ---- watch together ----
// Only people who said yes, and only their name and picture.
const willing = (me) => auth.listUsers().filter((u) => u.username.toLowerCase() !== me.toLowerCase() && choices.get(u.username).together).map((u) => ({ name: u.username, thumb: u.thumb }));
router.get('/together', (req, res) => { if (acting(req, res)) return; const me = meOf(req); res.json({ signedIn: !!me, on: !!me && choices.get(me).together, people: me && choices.get(me).together ? willing(me) : [] }); });
router.post('/together', async (req, res) => {
  if (acting(req, res)) return;
  const me = meOf(req);
  if (!me) return res.status(200).json({ error: 'Sign in first.', items: [] });
  if (!allow(`together:${me}`, 20, 60000)) return res.status(200).json({ error: 'A lot of questions at once. Try again in a minute.', items: [] });
  // Said no in the meantime: out, whatever the page still shows.
  if (!choices.get(me).together) return res.status(200).json({ error: 'Join first.', items: [] });
  const ok = new Map(willing(me).map((p) => [p.name.toLowerCase(), p.name]));
  const asked = [...new Set((Array.isArray(req.body?.with) ? req.body.with : []).map((n) => String(n).toLowerCase()))];
  if (!asked.length || asked.length > 4) return res.status(200).json({ error: 'Choose one to four people.', items: [] });
  if (asked.some((n) => !ok.has(n))) return res.status(200).json({ error: 'Someone you chose is not taking part any more.', gone: true, items: [] });
  const { media, library } = req.body;
  try { res.json(ratings.attach(await finder.together([me, ...asked.map((n) => ok.get(n))], { media: ['movie', 'tv'].includes(media) ? media : '', library: library === true }))); }
  catch (e) { console.warn('[together]', e.message); fail(res, new Error('Could not search just now.')); }
});
export default router;

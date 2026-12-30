// Library page and the reports people send. Admins only: the guard in
// server/index.js stops everyone else before they get here.
import express from '../mini.js';
import lib from '../services/libstats.js';
import problems from '../services/problems.js';
import push from '../services/push.js';
import { allow } from '../lib/ratelimit.js';

const router = express.Router();
const fail = (res, e) => res.status(200).json({ error: e.message });

router.get('/overview', async (req, res) => {
  const force = req.query.refresh === '1' && allow('library:refresh', 3, 60000);
  try { res.json({ ...lib.overview(await lib.library(force)), problems: problems.openCount() }); } catch (e) { fail(res, e); }
});
router.get('/titles', async (req, res) => { try { res.json(await lib.titles(req.query)); } catch (e) { fail(res, e); } });
router.get('/unfinished', async (req, res) => { try { res.json(await lib.open(req.query)); } catch (e) { fail(res, e); } });
router.get('/watched-by', async (req, res) => { try { res.json({ people: await lib.watchedBy(new Set(String(req.query.ids || '').split(',').slice(0, 60).map(Number))) }); } catch (e) { fail(res, e); } });
router.get('/title/:key', async (req, res) => { try { res.json(await lib.title(req.params.key)); } catch (e) { fail(res, e); } });

router.get('/problems', (req, res) => res.json({ problems: problems.all(), kinds: problems.KINDS }));
router.post('/problems/:id', (req, res) => {
  const me = req.user?.actingAdmin || req.user?.username || '';
  try {
    const { problem: p, already } = problems.close(req.params.id, me, req.body || {});
    if (!already && p.by && p.by.toLowerCase() !== me.toLowerCase()) {
      push.sendTo([p.by], { title: p.status === 'fixed' ? 'Problem solved' : 'About your report', body: `${problems.label(p)}: ${p.reply || (p.status === 'fixed' ? 'it is fixed, try it again' : 'this could not be fixed')}`, tag: 'problem-' + p.id, url: `/?open=${p.media}:${p.tmdbId}` })
        .catch((e) => console.warn('[problems] not sent:', e.message));
    }
    res.json({ ok: true, problem: p, already });
  } catch (e) { fail(res, e); }
});
export default router;

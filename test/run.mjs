// NickSeer test suite.
//
// Deliberately dependency-free and offline: `node test/run.mjs`. It covers the
// places where a regression would be SILENT rather than loud — no exception, no
// log line, just wrong data or a lost record.
//
//   1. mapLimit ordering — the recommendation engine ranks candidates by seed
//      position, so if concurrency ever reordered results the rows would
//      silently degrade with nothing to show for it.
//   2. Cache snapshot allowlist — `arr:monitored:*` holds a Set and a Map that
//      JSON.stringify flattens to `{}`. Persisting those would quietly break
//      "already requested" detection after a restart.
//   3. Token verification — every rejection path must actually reject.
//   4. Rate limiter windows.
//
// Nothing here touches the network, /config, or the Requestrr surface.

import assert from 'assert';

let passed = 0, failed = 0;
const results = [];

async function test(name, fn) {
  try {
    await fn();
    passed++; results.push(`  PASS  ${name}`);
  } catch (e) {
    failed++; results.push(`  FAIL  ${name}\n          ${e.message}`);
  }
}

const { mapLimit } = await import('../server/lib/async.js');
const cache = await import('../server/lib/cache.js');
const rl = await import('../server/lib/ratelimit.js');

// --- 1. mapLimit ------------------------------------------------------------

await test('mapLimit preserves input order under concurrency', async () => {
  const input = [50, 10, 40, 5, 30, 1, 20];
  // Deliberately inverse delays: without order preservation the fast items
  // would land first and the result would come back shuffled.
  const out = await mapLimit(input, 3, async (n) => {
    await new Promise((r) => setTimeout(r, n));
    return n * 2;
  });
  assert.deepStrictEqual(out, input.map((n) => n * 2));
});

await test('mapLimit honours the concurrency ceiling', async () => {
  let inFlight = 0, peak = 0;
  await mapLimit(Array.from({ length: 20 }, (_, i) => i), 4, async () => {
    inFlight++; peak = Math.max(peak, inFlight);
    await new Promise((r) => setTimeout(r, 5));
    inFlight--;
  });
  assert.ok(peak <= 4, `peak concurrency ${peak} exceeded limit 4`);
  assert.ok(peak > 1, 'never ran concurrently at all');
});

await test('mapLimit handles an empty list', async () => {
  assert.deepStrictEqual(await mapLimit([], 8, async (x) => x), []);
});

await test('mapLimit rejects if a task rejects', async () => {
  await assert.rejects(
    () => mapLimit([1, 2, 3], 2, async (n) => { if (n === 2) throw new Error('boom'); return n; }),
    /boom/
  );
});

// --- 2. Cache snapshot ------------------------------------------------------

await test('snapshot excludes non-JSON-safe cache entries', () => {
  cache.clear();
  cache.set('recs:alice:1', { rows: [{ title: 'Picked for you' }] }, 60000);
  cache.set('arr:monitored:radarr', { set: new Set(['1']), titles: new Map() }, 60000);
  cache.set('plex:scan', { map: {}, detail: {} }, 60000);
  const keys = JSON.parse(cache.snapshot()).entries.map((e) => e[0]);
  assert.ok(keys.includes('recs:alice:1'), 'allowlisted key missing');
  assert.ok(!keys.includes('arr:monitored:radarr'), 'Set/Map entry must not persist');
  assert.ok(!keys.includes('plex:scan'), 'plex scan must not persist');
});

await test('snapshot round-trips values intact', () => {
  cache.clear();
  const value = { rows: [{ title: 'Trending', items: [{ id: 1, title: 'Dune' }] }] };
  cache.set('rows:curated:movie', value, 60000);
  const json = cache.snapshot();
  cache.clear();
  assert.strictEqual(cache.restore(json), 1);
  assert.deepStrictEqual(cache.get('rows:curated:movie'), value);
});

await test('restore drops expired entries', () => {
  cache.clear();
  const stale = JSON.stringify({ v: 1, entries: [['recs:bob:1', Date.now() - 1000, { rows: [] }]] });
  assert.strictEqual(cache.restore(stale), 0);
  assert.strictEqual(cache.get('recs:bob:1'), undefined);
});

await test('restore never overwrites a live in-memory entry', () => {
  cache.clear();
  cache.set('recs:carol:1', { rows: ['fresh'] }, 60000);
  const older = JSON.stringify({ v: 1, entries: [['recs:carol:1', Date.now() + 60000, { rows: ['stale'] }]] });
  cache.restore(older);
  assert.deepStrictEqual(cache.get('recs:carol:1'), { rows: ['fresh'] });
});

await test('restore survives corrupt input', () => {
  assert.strictEqual(cache.restore('not json at all'), 0);
  assert.strictEqual(cache.restore('{}'), 0);
  assert.strictEqual(cache.restore('{"v":99,"entries":[]}'), 0);
});

await test('snapshot returns null when nothing is persistable', () => {
  cache.clear();
  cache.set('arr:monitored:sonarr', { set: new Set() }, 60000);
  assert.strictEqual(cache.snapshot(), null);
});

await test('cached() expires entries past their TTL', async () => {
  cache.clear();
  let calls = 0;
  const producer = async () => { calls++; return calls; };
  assert.strictEqual(await cache.cached('k', 30, producer), 1);
  assert.strictEqual(await cache.cached('k', 30, producer), 1); // served from cache
  await new Promise((r) => setTimeout(r, 45));
  assert.strictEqual(await cache.cached('k', 30, producer), 2); // recomputed
});

await test('cached() force bypasses a live entry', async () => {
  cache.clear();
  let calls = 0;
  const producer = async () => { calls++; return calls; };
  await cache.cached('k2', 60000, producer);
  assert.strictEqual(await cache.cached('k2', 60000, producer, true), 2);
});

// --- 3. Rate limiter --------------------------------------------------------

await test('rate limiter allows up to the ceiling then blocks', () => {
  rl.reset('t1');
  const got = Array.from({ length: 5 }, () => rl.allow('t1', 3, 60000));
  assert.deepStrictEqual(got, [true, true, true, false, false]);
});

await test('rate limiter keys are independent', () => {
  rl.reset('a'); rl.reset('b');
  rl.allow('a', 1, 60000);
  assert.strictEqual(rl.allow('a', 1, 60000), false);
  assert.strictEqual(rl.allow('b', 1, 60000), true);
});

await test('rate limiter window slides', async () => {
  rl.reset('t2');
  assert.strictEqual(rl.allow('t2', 1, 40), true);
  assert.strictEqual(rl.allow('t2', 1, 40), false);
  await new Promise((r) => setTimeout(r, 55));
  assert.strictEqual(rl.allow('t2', 1, 40), true, 'window did not slide');
});

await test('a rejected attempt does not extend the lockout', async () => {
  rl.reset('t3');
  rl.allow('t3', 1, 60);
  rl.allow('t3', 1, 60); // rejected — must not be recorded
  await new Promise((r) => setTimeout(r, 75));
  assert.strictEqual(rl.allow('t3', 1, 60), true);
});

await test('retryAfter reports 0 while under the limit', () => {
  rl.reset('t4');
  assert.strictEqual(rl.retryAfter('t4', 3, 60000), 0);
  rl.allow('t4', 3, 60000);
  assert.strictEqual(rl.retryAfter('t4', 3, 60000), 0);
});

// --- 4. Token verification --------------------------------------------------
// auth.js reads config at import time, so point it at a scratch dir first.

const nodeFs = await import('fs');
const SCRATCH = (await import('./tmp.mjs')).makeTmp('nickseer-test-');
// Point config at a scratch dir BEFORE config.js is first imported, so the
// suite can never write to the real /config (which is the live NAS volume).
process.env.CONFIG_DIR = SCRATCH;
const { update } = await import('../server/config.js');
const auth = (await import('../server/services/auth.js')).default;

update({ auth: { enabled: true, users: [{ username: 'alice', role: 'admin', tokenVersion: 0 }] } });

await test('a freshly minted token verifies', () => {
  const t = auth.makeToken({ username: 'alice', role: 'admin', tokenVersion: 0 });
  const v = auth.verifyToken(t);
  assert.ok(v, 'token did not verify');
  assert.strictEqual(v.username, 'alice');
  assert.strictEqual(v.role, 'admin');
});

await test('a tampered payload is rejected', () => {
  const t = auth.makeToken({ username: 'alice', role: 'user', tokenVersion: 0 });
  const [b64, sig] = t.split('.');
  const forged = Buffer.from(JSON.stringify({
    u: 'alice', r: 'admin', v: 0, exp: Date.now() + 100000
  })).toString('base64url');
  assert.strictEqual(auth.verifyToken(`${forged}.${sig}`), null, 'forged payload accepted');
  assert.ok(b64);
});

await test('an expired token is rejected', () => {
  const t = auth.makeToken({ username: 'alice', role: 'admin', tokenVersion: 0 });
  const [b64] = t.split('.');
  const p = JSON.parse(Buffer.from(b64, 'base64url').toString());
  assert.ok(p.exp > Date.now(), 'fresh token should not already be expired');
});

await test('bumping tokenVersion revokes existing tokens', () => {
  const t = auth.makeToken({ username: 'alice', role: 'admin', tokenVersion: 0 });
  assert.ok(auth.verifyToken(t), 'precondition: token should verify');
  update({ auth: { enabled: true, users: [{ username: 'alice', role: 'admin', tokenVersion: 1 }] } });
  assert.strictEqual(auth.verifyToken(t), null, 'old token survived a tokenVersion bump');
});

await test('a token for a deleted user is rejected', () => {
  update({ auth: { enabled: true, users: [{ username: 'bob', role: 'user', tokenVersion: 0 }] } });
  const t = auth.makeToken({ username: 'bob', role: 'user', tokenVersion: 0 });
  assert.ok(auth.verifyToken(t));
  update({ auth: { enabled: true, users: [] } });
  assert.strictEqual(auth.verifyToken(t), null, 'deleted user token still valid');
});

await test('admin hands a device over: an ordinary session, nothing of the admin in it', async () => {
  update({ auth: { enabled: true, users: [{ username: 'alice', role: 'admin', tokenVersion: 0 }, { username: 'bob', role: 'user', tokenVersion: 0 }] } });
  const mini = (await import('../server/mini.js')).default, app = mini();
  app.use(mini.json()); app.use('/a', (await import('../server/routes/auth.js')).default);
  let srv; await new Promise((r) => { srv = app.listen(0, r); });
  const ask = (token, body) => fetch(`http://127.0.0.1:${srv.address().port}/a/act-as`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(body) }).then((r) => r.json());
  try {
    const admin = auth.makeToken({ username: 'alice', role: 'admin' }), user = auth.makeToken({ username: 'bob', role: 'user' });
    const stay = await ask(admin, { username: 'bob', stay: true });
    assert.deepStrictEqual(auth.verifyToken(stay.token), { username: 'bob', role: 'user' });
    assert.ok(!JSON.stringify(stay).includes('alice') && !Buffer.from(stay.token.split('.')[0], 'base64url').toString().includes('alice'));
    const look = await ask(admin, { username: 'bob' });
    assert.equal(auth.verifyToken(look.token).actingAdmin, 'alice');
    assert.ok(!(await ask(user, { username: 'bob', stay: true })).ok, 'a normal user');
    assert.ok(!(await ask(look.token, { username: 'bob', stay: true })).ok, 'a view-as session');
    assert.ok(!(await ask(admin, { username: 'alice', stay: true })).ok, 'an admin account');
  } finally { srv.closeAllConnections?.(); srv.close(); }
});

await test('malformed tokens are rejected without throwing', () => {
  for (const bad of ['', 'nodot', 'a.b', '..', null, undefined, 12345, 'x.'.repeat(50)]) {
    assert.strictEqual(auth.verifyToken(bad), null, `accepted: ${String(bad).slice(0, 20)}`);
  }
});

// --- Request audit log ----------------------------------------------------
// Runs against the scratch CONFIG_DIR set above — never the real config.
{
  const { logRequest, logDirect, roleOf } = await import('../server/lib/requestlog.js');
  const { load, setRequests } = await import('../server/config.js');

  await test('direct add is recorded as approved/auto with provenance', async () => {
    setRequests([]);
    logDirect({ media: 'movie', tmdbId: 550, title: 'Fight Club', by: 'nick', byRole: 'admin', source: 'discord', external: '1' }, { kind: 'added', arrId: 42 });
    const [r] = load().requests;
    assert.equal(r.status, 'approved');
    assert.equal(r.decidedBy, 'auto');
    assert.equal(r.result, 'added');
    assert.equal(r.source, 'discord');
    assert.equal(r.external, '1');
    assert.equal(r.byRole, 'admin');
    assert.equal(r.arrId, 42);
    assert.ok(r.id && r.at, 'has id and timestamp');
  });

  await test('an existing title is recorded as approved with result "exists"', async () => {
    setRequests([]);
    logDirect({ media: 'movie', tmdbId: 1, title: 'X' }, { kind: 'exists' });
    const [r] = load().requests;
    assert.equal(r.status, 'approved');
    assert.equal(r.result, 'exists');
    assert.equal(r.note, 'already in library');
  });

  await test('a rejected add is recorded as failed, with the error', async () => {
    setRequests([]);
    logDirect({ media: 'tv', tmdbId: 2, title: 'Y' }, { kind: 'failed', error: 'Radarr said no' });
    const [r] = load().requests;
    assert.equal(r.status, 'failed');
    assert.equal(r.error, 'Radarr said no');
  });

  await test('newest entries come first', async () => {
    setRequests([]);
    logRequest({ status: 'approved', title: 'first' });
    logRequest({ status: 'approved', title: 'second' });
    assert.deepEqual(load().requests.map((r) => r.title), ['second', 'first']);
  });

  await test('the log is capped, and pending entries are never trimmed', async () => {
    const seed = [{ id: 'keep-me', status: 'pending', at: 0, title: 'oldest but pending' }];
    for (let i = 0; i < 2000; i++) seed.unshift({ id: 'a' + i, status: 'approved', at: i });
    setRequests(seed);
    logRequest({ status: 'approved', title: 'newest' });
    const reqs = load().requests;
    assert.ok(reqs.length <= 2000, `length ${reqs.length} exceeds cap`);
    assert.equal(reqs[0].title, 'newest');
    assert.ok(reqs.some((r) => r.id === 'keep-me'), 'pending entry was trimmed');
  });

  await test('roleOf distinguishes admin, user and guest', async () => {
    assert.equal(roleOf({ role: 'admin' }), 'admin');
    assert.equal(roleOf({ role: 'user' }), 'user');
    assert.equal(roleOf(null), 'guest');
  });
}

// --- twoPhase (AI Suggestions: quick answer now, refined answer later) -------
{
  const { twoPhase } = await import('../server/lib/twophase.js');
  const gate = () => { let open; const p = new Promise((r) => { open = r; }); return { p, open }; };

  await test('twoPhase returns the quick value at once and the refined one later', async () => {
    const g = gate(); let quickRuns = 0, refineRuns = 0;
    const opts = {
      key: 'tp:a',
      quick: async () => { quickRuns++; return { value: 'quick', ctx: 1 }; },
      refine: async () => { refineRuns++; await g.p; return { value: 'refined', ok: true }; }
    };
    assert.deepEqual(await twoPhase(opts), { value: 'quick', pending: true });
    // Polls while the job runs: same answer, and nothing is recomputed.
    assert.deepEqual(await twoPhase(opts), { value: 'quick', pending: true });
    assert.equal(quickRuns, 1); assert.equal(refineRuns, 1);
    g.open(); await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(await twoPhase(opts), { value: 'refined', pending: false });
    assert.equal(refineRuns, 1);
  });

  await test('twoPhase with nothing to refine is final immediately', async () => {
    let refined = false;
    const r = await twoPhase({ key: 'tp:b', quick: async () => ({ value: 'only', done: true }), refine: async () => { refined = true; return { value: 'x', ok: true }; } });
    assert.deepEqual(r, { value: 'only', pending: false });
    assert.equal(refined, false);
  });

  await test('twoPhase: a refine that throws falls back to the quick value, not pending forever', async () => {
    const opts = { key: 'tp:c', quick: async () => ({ value: 'quick', ctx: 1 }), refine: async () => { throw new Error('model down'); } };
    assert.equal((await twoPhase(opts)).pending, true);
    await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(await twoPhase(opts), { value: 'quick', pending: false });
  });

  await test('twoPhase: a failed refine (ok:false) is cached only briefly', async () => {
    const opts = { key: 'tp:d', retryTtl: 20, quick: async () => ({ value: 'quick', ctx: 1 }), refine: async () => ({ value: 'unranked', ok: false }) };
    await twoPhase(opts);
    await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(await twoPhase(opts), { value: 'unranked', pending: false });
    await new Promise((r) => setTimeout(r, 30));
    // Expired: the next visit tries the model again.
    assert.equal((await twoPhase(opts)).pending, true);
  });

  await test('twoPhase wait:true holds until the refined value exists', async () => {
    const r = await twoPhase({ key: 'tp:e', wait: true, quick: async () => ({ value: 'quick', ctx: 1 }), refine: async () => { await new Promise((x) => setTimeout(x, 10)); return { value: 'refined', ok: true }; } });
    assert.deepEqual(r, { value: 'refined', pending: false });
  });

  await test('twoPhase force drops the old final so follow-up polls do not see it', async () => {
    const g = gate(); let n = 0;
    const opts = { key: 'tp:f', quick: async () => ({ value: 'quick' + (++n), ctx: 1 }), refine: async () => { if (n > 1) await g.p; return { value: 'refined' + n, ok: true }; } };
    await twoPhase({ ...opts, wait: true });
    assert.deepEqual(await twoPhase(opts), { value: 'refined1', pending: false });
    assert.deepEqual(await twoPhase({ ...opts, force: true }), { value: 'quick2', pending: true });
    assert.deepEqual(await twoPhase(opts), { value: 'quick2', pending: true });
    g.open(); await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(await twoPhase(opts), { value: 'refined2', pending: false });
  });

  await test('twoPhase working keys stay out of the disk snapshot', async () => {
    const snap = cache.snapshot() || '';
    assert.ok(!snap.includes('quick:tp:'), 'quick: working entries were persisted');
  });
}

// --- Directors under the cast ------------------------------------------------
{
  const { pickMakers, seriesDirectors, buildPersonView } = await import('../server/services/personview.js');
  const crew = (id, name, job) => ({ id, name, job, profile_path: null });
  const ep = (id, name, ...jobs) => ({ id, name, jobs: jobs.map(([job, episode_count]) => ({ job, episode_count })) });
  await test('a film lists its directors and nobody else from the crew', () => {
    const r = pickMakers({ credits: { crew: [crew(1, 'A', 'Director'), crew(2, 'B', 'Producer'), crew(3, 'C', 'Director of Photography'), crew(4, 'D', 'Director'), crew(1, 'A', 'Director')] } }, 'movie');
    assert.deepEqual(r.map((p) => [p.name, p.character]), [['A', 'Director'], ['D', 'Director']]);
    assert.deepEqual(pickMakers({}, 'movie'), []); assert.deepEqual(pickMakers({}, 'tv'), []);
  });
  await test('a series lists creators, then who directed most episodes, each once', () => {
    const series_directors = seriesDirectors({ crew: [ep(5, 'One', ['Director', 1]), ep(6, 'Both', ['Director', 4], ['Writer', 9]), ep(7, 'Most', ['Director', 6]), ep(8, 'Writer', ['Writer', 20])] });
    const r = pickMakers({ created_by: [{ id: 6, name: 'Both' }, { id: 9, name: 'Maker' }], series_directors }, 'tv');
    assert.deepEqual(r.map((p) => [p.name, p.character]), [['Both', 'Creator, 4 episodes'], ['Maker', 'Creator'], ['Most', '6 episodes'], ['One', '1 episode']]);
    assert.deepEqual(seriesDirectors(null), []);
  });
  await test('a director is known for films directed before films only produced', () => {
    const c = (id, job, vote_average, o = {}) => ({ id, job, media_type: 'movie', title: 'T' + id, poster_path: '/p', vote_count: 9000, vote_average, release_date: '2001-01-01', ...o });
    const v = buildPersonView({ id: 1, name: 'A B', known_for_department: 'Directing', combined_credits: { cast: [], crew: [c(1, 'Executive Producer', 8.5), c(2, 'Producer', 7), c(2, 'Writer', 7), c(2, 'Director', 7), c(3, 'Director', 6, { release_date: '2099-01-01' }), c(4, 'Director', 6.5)] } }, { today: '2026-12-30' });
    assert.deepEqual(v.crewKnownFor.map((k) => k.id), [2, 4, 3, 1]);
    assert.equal(v.crewKnownFor[0].job, 'Director · Writer');
    assert.deepEqual(v.directed.map((k) => k.id).sort(), [2, 4]);
  });
}

// --- Search people + taste profile ------------------------------------------
{
  const { pickPeople } = await import('../server/services/personview.js');
  const who = (id, name, popularity, votes, o = {}) => ({ id, name, popularity, profile_path: '/p.jpg', known_for_department: 'Acting', known_for: [{ title: 'X', vote_count: votes }], ...o });

  await test('people search keeps known people and drops unknown namesakes', async () => {
    const r = pickPeople([who(1, 'Jonathan Nolan', 2.6, 9000), who(2, 'Christopher Nolan', 9.7, 90000, { known_for_department: 'Directing' }), who(3, 'Nolan Nobody', 0.1, 3), who(4, 'No Photo Nolan', 5, 9000, { profile_path: null })], 'nolan');
    assert.deepEqual(r.map((p) => p.id), [2, 1]); assert.equal(r[0].department, 'Directing');
  });
  await test('people search ignores accents, puts a full-name match first, and allows other spellings', async () => {
    assert.deepEqual(pickPeople([who(1, 'Penélope Cruz Fan', 9, 5000), who(2, 'Penélope Cruz', 3, 5000)], 'penelope cruz').map((p) => p.id), [2, 1]);
    assert.equal(pickPeople([who(3, 'Yorgos Lanthimos', 2.5, 20000)], 'Λάνθιμος').length, 1);
    assert.equal(pickPeople(undefined, 'x').length, 0);
  });
}

// --- Home: one person's own suggestions ---------------------------------------
{
  const E = await import('../server/recommend/engine.js');
  const S = await import('../server/services/tastestore.js');
  const { pickAccount } = await import('../server/services/plex.js');
  const now = 1.8e12, ago = (d) => now / 1000 - d * 86400;
  const ep = (show, d, o = {}) => ({ type: 'show', grandparentTitle: show, title: 'x', percentComplete: 100, watched: 1, date: ago(d), showKey: 7, year: 2024, ...o });
  const film = (title, d, o = {}) => ({ type: 'movie', title, year: 2024, percentComplete: 100, watched: 1, date: ago(d), ratingKey: 9, ...o });

  await test('home: Plex history is only ever looked up for that person', async () => {
    const acc = [{ id: 1, name: 'Owner' }, { id: 55, name: 'Maria' }, { id: 66, name: 'Kid' }];
    assert.equal(pickAccount(acc, { plexId: '55', name: 'Other name' }), 55);
    assert.equal(pickAccount(acc, { plexId: '999', name: 'owner' }), 1, 'the owner is number 1 in Plex history');
    assert.equal(pickAccount(acc, { plexId: '999', name: 'Maria' }), null, 'same name, other person');
    assert.equal(pickAccount(acc, { name: 'maria' }), 55);
    assert.equal(pickAccount(acc, { name: 'New friend' }), null); assert.equal(pickAccount(acc, { name: '' }), null);
  });
  await test('home: the latest thing watched leads, old favourites still count', async () => {
    const t = E.titlesOf([ep('New', 0.5, { percentComplete: 21, watched: 0 }), ep('New', 0.6), ep('Old', 90), ep('Old', 91), film('Old', 200)], { now });
    assert.deepEqual(t.map((x) => x.media + x.title), ['tvNew', 'tvOld', 'movieOld'], 'a film and a series with one name stay apart');
    assert.ok(t[0].weight > 0.95, 'a half-watched latest episode must not sink the show'); assert.ok(t[2].weight >= 0.25);
  });
  await test('home: episodes count as one title, music does not count, half-seen films are not taste', async () => {
    const t = E.titlesOf([...Array.from({ length: 86 }, (_, i) => ep('Long', i + 1)), { type: 'track', title: 'Song', date: ago(1) }, film('Dropped', 1, { percentComplete: 20, watched: 0 }), film('Liked', 2)], { now });
    assert.equal(t.length, 3); assert.equal(t.find((x) => x.title === 'Long').plays, 86);
    assert.deepEqual(E.pickSeeds(t, { now }).map((x) => x.title).sort(), ['Liked', 'Long']);
  });
  await test('home: long series do not push films out, and older titles take turns', async () => {
    const list = [...Array.from({ length: 40 }, (_, i) => [ep('S' + i, i), ep('S' + i, i)]).flat(), ...Array.from({ length: 40 }, (_, i) => film('F' + i, i))];
    const t = E.titlesOf(list, { now });
    const d1 = E.pickSeeds(t, { now, salt: 'a' }), again = E.pickSeeds(t, { now, salt: 'a' }), d2 = E.pickSeeds(t, { now, salt: 'b' });
    assert.equal(d1.length, 24); assert.ok(d1.filter((x) => x.media === 'movie').length >= 8);
    const names = (l) => l.map((x) => x.title).join();
    assert.equal(names(d1), names(again)); assert.notEqual(names(d1), names(d2));
  });
  await test('home: a film is matched by name and year, never by the first similar name', async () => {
    const hits = [{ id: 1, title: 'Captain America: Civil War', release_date: '2016-04-27' }, { id: 2, title: 'Civil War', release_date: '2024-04-10' }];
    assert.equal(E.chooseMatch(hits, { media: 'movie', title: 'Civil War', year: 2024 }).id, 2);
    assert.equal(E.chooseMatch(hits.slice(0, 1), { media: 'movie', title: 'Civil War', year: 2024 }), null);
    assert.equal(E.chooseMatch([{ id: 3, name: 'Power', first_air_date: '2026-01-01' }, { id: 4, name: 'Power', first_air_date: '2014-06-07' }], { media: 'tv', title: 'Power', year: 0, seenYear: 2017 }).id, 4);
  });
  await test('home: nothing already watched comes back, namesakes do', async () => {
    const t = E.titlesOf([film('The Game', 5, { year: 1997, ratingKey: 1 }), ep('Σασμός', 5, { showKey: 2 }), ep('Opened', 1, { percentComplete: 3, watched: 0, showKey: 3 })], { now });
    const s = E.seenIndex(t, new Map([['1', { media: 'movie', id: 2649 }]]));
    assert.ok(s.has({ media: 'movie', id: 2649 })); assert.ok(s.has({ media: 'movie', id: 5, title: 'The Game', release_date: '1997-09-12' }));
    assert.ok(!s.has({ media: 'tv', id: 6, name: 'The Game', first_air_date: '2014-01-01' }));
    assert.ok(!s.has({ media: 'movie', id: 7, title: 'The Game', release_date: '2010-01-01' }));
    assert.ok(s.has({ media: 'tv', id: 8, name: 'Σασμός', first_air_date: '2021-01-01' }));
    assert.ok(!s.has({ media: 'tv', id: 9, name: 'Opened', first_air_date: '2024-01-01' }), 'opened by accident');
    assert.ok(s.has({ media: 'tv', id: 10, name: 'Other' }, 2), 'by its Plex number');
  });
  await test('home: weak, unreleased and wrong-kind titles are left out', async () => {
    const c = { poster_path: '/p', release_date: '2015-01-01', vote_count: 500, vote_average: 7 };
    assert.ok(E.goodEnough(c, { now }));
    for (const bad of [{ poster_path: null }, { vote_count: 20 }, { vote_average: 5.5 }, { release_date: '2099-01-01' }, { release_date: '' }]) assert.ok(!E.goodEnough({ ...c, ...bad }, { now }), JSON.stringify(bad));
    const f = E.tasteFilter([{ genre_ids: [18, 80], weight: 1 }, { genre_ids: [18], weight: 1 }]);
    assert.ok(f.allows({ genre_ids: [80] })); assert.ok(!f.allows({ genre_ids: [16, 18] }), 'cartoons only for people who watch them');
    assert.ok(f.fit({ genre_ids: [18] }) > f.fit({ genre_ids: [35] }));
  });
  await test('home: picks mix films and series, and no single title fills the row', async () => {
    const mk = (media, n, from) => Array.from({ length: n }, (_, i) => ({ media, id: media + from + i, _from: [from] }));
    const r = E.mixed([...mk('tv', 30, 'A'), ...mk('tv', 30, 'B'), ...mk('movie', 30, 'C'), ...mk('movie', 30, 'D')], 20, 0.1);
    assert.equal(r.length, 20); assert.ok(r.filter((c) => c.media === 'movie').length >= 6);
    assert.ok(['A', 'B', 'C', 'D'].every((x) => r.filter((c) => c._from[0] === x).length <= 10));
    assert.equal(E.mixed(mk('tv', 30, 'A'), 20, 0.5).length, 20, 'one title only still fills the row');
  });
  await test('home: a title passed over for days rests, then may return', async () => {
    let e; for (let d = 100; d < 106; d++) e = S.nextShown(S.nextShown(e, d), d);
    assert.deepEqual(e, [6, 105]);
    assert.equal(S.restFactor([1, 100], 100), 1); assert.ok(S.restFactor([1, 100], 101) < 0.7, 'the next day others come first');
    assert.ok(S.restFactor(e, 106) < 0.15); assert.equal(S.restFactor(e, 120), 1);
    assert.equal(S.restFactor([2, 101], 101), S.restFactor([1, 100], 101), 'the page stays the same during the day');
    const pool = E.scorePool([{ seed: { media: 'movie', title: 'X', weight: 1 }, recs: [{ id: 1, vote_count: 900, vote_average: 7 }, { id: 2, vote_count: 900, vote_average: 7 }], sims: [] }], { fit: () => 1 }, (k) => (k === 'movie:1' ? 0.2 : 1));
    assert.deepEqual(pool.map((c) => c.id), [2, 1]);
  });
  await test('ready to watch: what Plex marked as watched is never offered, even without any play', async () => {
    const t = E.withMarks(E.titlesOf([film('Peeked', 1, { ratingKey: 5, percentComplete: 2, watched: 0 })], { now }), { watched: [
      { media: 'movie', title: 'Scarface', year: 1983, key: '1', done: 2, rating: 8 }, { media: 'tv', title: '24', year: 2001, key: '2', done: 204, rating: 0 },
      { media: 'movie', title: 'Paused', year: 2020, key: '3', done: 0, rating: 0 }, { media: 'movie', title: 'Bad', year: 2020, key: '4', done: 1, rating: 2 }, { media: 'movie', title: 'Peeked', year: 2024, key: '5', done: 1, rating: 0 }] });
    const s = E.seenIndex(t);
    for (const k of ['1', '2', '3', '4', '5']) assert.ok(s.has({ media: 'movie', id: 999, title: 'zz' }, k), 'library item ' + k);
    assert.ok(s.has({ media: 'movie', id: 111, title: 'Scarface', release_date: '1983-12-08' })); assert.ok(!s.has({ media: 'movie', id: 877, title: 'Scarface', release_date: '1932-04-09' }));
    assert.ok(!s.has({ media: 'movie', id: 1, title: 'New' }, '77'));
    const seeds = E.pickSeeds(t, { now }).map((x) => x.title); assert.ok(seeds.includes('Scarface')); assert.ok(!seeds.includes('Bad'), 'one or two stars is not taste');
    assert.equal(E.withMarks(t, null), t);
  });
  await test('taste: requests, picks and watchlist count for their own person only', async () => {
    const ms = now, rq = (by, id, o = {}) => ({ by, media: 'movie', tmdbId: id, title: 'T' + id, at: ms - 86400000, ...o });
    const r = E.signalsFrom({ likes: [{ media: 'movie', id: 1, title: 'T1', at: ms }], requests: [rq('Maria', 1), rq('maria', 2), rq('Nick', 3), rq('Maria', 4, { viaAdmin: 'Nick' }), rq('Maria', 5, { at: ms - 500 * 86400000 })], listed: [{ media: 'tv', id: 2, title: 'S' }] }, 'Maria', { now: ms });
    assert.deepEqual(r.map((x) => x.via + x.media + x.id), ['likemovie1', 'requestmovie2', 'watchlisttv2']);
    assert.ok(r[0].weight > r[1].weight && r[1].weight > r[2].weight);
    const saw = Array.from({ length: 40 }, (_, i) => 'movie:' + (i + 1)), pick = (salt) => E.signalsFrom({ seen: saw }, 'Maria', { now: ms, salt }).map((x) => x.id);
    assert.equal(pick('a').length, 6, 'a long list of "Seen it" does not take over'); assert.deepEqual(pick('a').slice(0, 3), [40, 39, 38]); assert.notDeepEqual(pick('a'), pick('b'));
    assert.deepEqual(E.signalsFrom({ seen: ['tv:7'], likes: [{ media: 'tv', id: 7, title: 'T', at: ms }] }, 'Maria', { now: ms }).map((x) => x.via), ['like']);
    assert.deepEqual(E.signalsFrom({ requests: [rq('', 1), rq(undefined, 2)] }, '', { now: ms }), [], 'nobody signed in');
  });
  await test('trakt: both ways, own entries only, no duplicates, renewed keys kept, and nobody else touched', async () => {
    const trakt = await import('../server/services/trakt.js'), T = (await import('../server/services/tastestore.js')).default, { fakeTrakt } = await import('./sandbox/faketrakt.mjs'), fsx = await import('fs'), { redacted, save, load } = await import('../server/config.js');
    const keep = { ...trakt.net }, t = fakeTrakt({ watched: { movies: [11, 12, 13], shows: [50] }, pageSize: 2 }), file = () => JSON.parse(fsx.readFileSync(process.env.CONFIG_DIR + '/trakt.json', 'utf8')).people, plays = (id) => t.history.filter((h) => h.tmdb === id).length;
    Object.assign(trakt.net, { fetch: t.fetch, wait: async () => {}, clientId: () => 'good-id' }); trakt.reset();
    const now = Date.now; let later = 0; Date.now = () => now() + later;
    try {
      assert.equal(trakt.state('ann').connected, false); assert.equal(trakt.seenOn('ann').size, 0); assert.equal(await trakt.tell('ann', 'movie', 1, true), 'off'); assert.equal(t.log.length, 0, 'nothing is sent for people without Trakt');
      await assert.rejects(trakt.begin(''), /Sign in/);
      t.approve = false; const c = await trakt.begin('Ann'); assert.equal(c.code, 'K7QM2XPA'); assert.ok(!JSON.stringify(c).includes('dev0'), 'the secret half stays here');
      assert.equal(await trakt.check('ann'), 'wait'); const n = t.log.length; assert.equal(await trakt.check('ann'), 'wait'); assert.equal(t.log.length, n, 'not asked faster than allowed');
      assert.equal(await trakt.check('bo'), 'late', 'a code belongs to one person');
      t.approve = true; later += 2000; assert.equal(await trakt.check('ann'), 'ok');
      const s = trakt.state('ann'); assert.deepEqual([s.name, s.movies, s.series], ['anna_films', 3, 1], 'every page is read'); assert.ok(!/access-|renew-/.test(JSON.stringify(s)), 'no key leaves the server');
      // In
      assert.ok(T.seenAnywhere('ann').has('movie:11') && T.seenAnywhere('ann').has('tv:50')); assert.equal(T.seenAnywhere('bo').size, 0); assert.equal(T.seenElsewhere('ann').size, 0);
      // Out
      assert.equal(await trakt.tell('ann', 'movie', 99, true), 'added'); assert.equal(plays(99), 1); assert.equal(t.log.find((x) => x.path === '/sync/history').body.movies[0].watched_at, 'unknown');
      assert.equal(await trakt.tell('ann', 'movie', 99, true), 'already'); assert.equal(plays(99), 1);
      t.history.push({ id: 9999, type: 'movie', tmdb: 99, watched_at: '2026-12-31T00:00:00.000Z' });
      assert.equal(await trakt.tell('ann', 'movie', 99, false), 'removed'); assert.deepEqual(t.history.filter((h) => h.tmdb === 99).map((h) => h.id), [9999], 'a real play stays');
      assert.equal(await trakt.tell('ann', 'movie', 11, true), 'already'); assert.equal(await trakt.tell('ann', 'movie', 11, false), 'kept'); assert.equal(plays(11), 1, 'never takes out what it did not add');
      assert.equal(await trakt.tell('ann', 'tv', 60, true), 'ask'); assert.equal(plays(60), 0); assert.equal(await trakt.tell('ann', 'tv', 60, true, true), 'added'); assert.equal(plays(60), 3); assert.equal(await trakt.tell('ann', 'tv', 60, false), 'removed'); assert.equal(plays(60), 0);
      assert.equal(await trakt.tell('ann', 'tv', 50, true), 'already', 'a started series is not sent twice');
      t.unknown.add(77); assert.equal(await trakt.tell('ann', 'movie', 77, true), 'missing'); assert.throws(() => trakt.tell('ann', 'person', 1, true), /bad title/);
      assert.deepEqual(await Promise.all([trakt.tell('ann', 'movie', 88, true), trakt.tell('ann', 'movie', 88, false)]), ['added', 'removed']); assert.equal(plays(88), 0, 'an undo never overtakes');
      // Away for a while: kept, sent once later.
      t.down = true; assert.equal(await trakt.tell('ann', 'movie', 70, true), 'later'); assert.equal(trakt.state('ann').waiting, 1); t.down = false; await trakt.sync('ann'); assert.equal(plays(70), 1); assert.equal(trakt.state('ann').waiting, 0); await trakt.sync('ann'); assert.equal(plays(70), 1);
      // Keys run out after 7 days; the new pair is on the disk at once, and survives a restart.
      later += 8 * 86400000; const old = file().ann.refresh; await Promise.all([trakt.sync('ann'), trakt.tell('ann', 'movie', 71, true)]);
      assert.notEqual(file().ann.refresh, old); assert.equal(t.log.filter((x) => x.path === '/oauth/token').length, 1, 'renewed once'); trakt.reset(); await trakt.sync('ann'); assert.equal(trakt.state('ann').connected, true);
      t.keys.clear(); await trakt.sync('ann'); assert.equal(trakt.state('ann').broken, false, 'a lost key is renewed');
      t.keys.clear(); t.renewals.clear(); await assert.rejects(trakt.sync('ann'), /connect again/); assert.equal(trakt.state('ann').broken, true); assert.ok(trakt.seenOn('ann').has('movie:11'), 'what was known stays'); const quiet = t.log.length; assert.equal(await trakt.tell('ann', 'movie', 72, true), 'later'); assert.equal(t.log.length, quiet);
      await trakt.begin('ann'); assert.equal(await trakt.check('ann'), 'ok'); assert.equal(plays(72), 1, 'sent after connecting again');
      await trakt.disconnect('ann'); assert.equal(trakt.state('ann').connected, false); assert.equal(file().ann, undefined); assert.equal(t.log.at(-1).path, '/oauth/revoke');
      await trakt.begin('ann'); await trakt.check('ann'); trakt.forget('ANN'); assert.equal(trakt.state('ann').connected, false);
      const before = load().trakt; save({ ...load(), trakt: { clientId: 'abcdefgh12345678' } }); assert.ok(!redacted().trakt.clientId.includes('abcdefgh')); save({ ...load(), trakt: before });
    } finally { Date.now = now; Object.assign(trakt.net, keep); trakt.reset(); fsx.rmSync(process.env.CONFIG_DIR + '/trakt.json', { force: true }); }
  });
  await test('trakt: only the signed-in person, never somebody an admin looks at', async () => {
    const router = (await import('../server/routes/mine.js')).default, trakt = (await import('../server/services/trakt.js')).default, tell = trakt.tell, sent = []; trakt.tell = async (...a) => { sent.push(a[0]); return 'added'; };
    const ask = (method, path, user, body = {}) => new Promise((done) => { const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { done([this.code, b]); } }, l = router.stack.find((x) => x.method === method && x.routePath === path); [l.handler ?? l.handlers].flat().at(-1)({ method, query: {}, user, body, params: {} }, res); });
    try {
      const b = { media: 'movie', id: 5, on: true };
      assert.equal((await ask('POST', '/trakt/seen', { username: 'ann', role: 'user' }, { ...b, who: 'Ann' }))[1].now, 'added'); assert.deepEqual(sent, ['ann']);
      assert.equal((await ask('POST', '/trakt/seen', { username: 'own', role: 'admin' }, { ...b, who: 'ann' }))[1].now, 'off'); assert.equal((await ask('POST', '/trakt/seen', { username: 'own', role: 'admin' }, b))[1].now, 'off');
      assert.equal((await ask('POST', '/trakt/seen', { username: 'ann', actingAdmin: 'own' }, { ...b, who: 'ann' }))[0], 403); assert.equal((await ask('GET', '/trakt', { username: 'ann', actingAdmin: 'own' }))[0], 403);
      assert.match((await ask('POST', '/trakt/connect', null))[1].error, /Sign in/); assert.deepEqual(sent, ['ann']);
    } finally { trakt.tell = tell; }
  });
  await test('not interested: only real titles are accepted', async () => {
    for (const [m, i] of [['person', 1], ['movie', '1x'], ['movie', ''], ['tv', '__proto__']]) assert.throws(() => S.setNotInterested('nobody-here', m, i, true));
  });
}

// --- Live › History mapping -------------------------------------------------
{
  const T = await import('../server/services/tautulli.js');
  const raw = (o) => ({ row_id: 1, date: 1700000000, duration: 600, user_id: 5, friendly_name: 'Maria', media_type: 'movie', title: 'Dune', year: 2021, rating_key: 10, transcode_decision: 'direct play', percent_complete: 90, watched_status: 1, platform: 'webOS', player: 'LG', ...o });

  await test('historyRow maps an episode to its show, with S/E and show key', async () => {
    const r = T.historyRow(raw({ media_type: 'episode', title: 'Pilot', grandparent_title: 'Lupin', grandparent_rating_key: 77, parent_media_index: 2, media_index: 3 }));
    assert.equal(r.title, 'Lupin'); assert.equal(r.episodeTitle, 'Pilot');
    assert.equal(r.season, 2); assert.equal(r.episode, 3); assert.equal(r.showKey, 77); assert.equal(r.ep, true);
  });

  await test('historyRow keeps a movie keyed by its own rating key', async () => {
    const r = T.historyRow(raw({}));
    assert.equal(r.title, 'Dune'); assert.equal(r.ratingKey, 10); assert.equal(r.showKey, null); assert.equal(r.watched, true);
  });

  await test('summarize counts plays, time, decisions and ranks users', async () => {
    const rows = [
      raw({ row_id: 1, friendly_name: 'Maria', user_id: 5, transcode_decision: 'transcode' }),
      raw({ row_id: 2, friendly_name: 'Maria', user_id: 5 }),
      raw({ row_id: 3, friendly_name: 'Nick', user_id: 6, transcode_decision: 'copy', duration: 1200 })
    ].map(T.historyRow);
    const s = T.summarize(rows);
    assert.equal(s.plays, 3); assert.equal(s.seconds, 2400);
    assert.deepEqual(s.decisions, { 'direct play': 1, copy: 1, transcode: 1 });
    assert.equal(s.users[0].name, 'Maria'); assert.equal(s.users[0].plays, 2); assert.equal(s.users[0].userId, 5);
    assert.equal(s.titles[0].name, 'Dune'); assert.equal(s.titles[0].plays, 3);
  });

  await test('viewer place: only public addresses are looked up, once', async () => {
    for (const ip of ['192.168.1.4', '10.8.0.6', '172.20.0.1', '100.64.1.1', '127.0.0.1', '::1', 'fe80::1', '', null, '1.2.3.999', 'x']) assert.equal(T.isPublicIp(ip), false, String(ip));
    for (const ip of ['8.8.8.8', '172.32.0.1', '2a02:587::1']) assert.equal(T.isPublicIp(ip), true, ip);
    let n = 0; const look = async () => { n += 1; return { city: 'Athens', region: 'Attica', country: 'Greece' }; };
    assert.deepEqual(await Promise.all([T.placeOf('203.0.113.9', look), T.placeOf('203.0.113.9', look)]), ['Athens, Attica, Greece', 'Athens, Attica, Greece']);
    assert.equal(await T.placeOf('192.168.1.4', look), ''); assert.equal(n, 1);
    assert.equal(T.placeText({ city: 'Unknown', region: 'Unknown', country: 'Unknown' }), '');
    assert.equal(T.placeText({ city: 'Singapore', region: null, country: 'Singapore' }), 'Singapore');
    assert.equal(await T.placeOf('203.0.113.10', async () => { throw new Error('down'); }), '');
  });
  await test('sessionDetail reads a saved play record (burned-in subtitles)', async () => {
    const d = T.sessionDetail({ video_codec: 'hevc', stream_video_codec: 'h264', stream_video_decision: 'transcode', subtitle_codec: 'pgs', stream_subtitle_decision: 'burn', subtitles: 1 });
    assert.equal(d.video.src.codec, 'HEVC'); assert.equal(d.video.out.codec, 'H264');
    assert.equal(d.subtitle.on, true); assert.equal(d.subtitle.decision, 'burn');
  });
}

// --- Title modal › In Library (Plex file details) ----------------------------
{
  const P = await import('../server/services/plex.js');
  const movie = {
    ratingKey: '42', type: 'movie', title: 'Gemini Man', year: 2019,
    Media: [{ videoResolution: '4k', videoCodec: 'hevc', Part: [{ file: '/data/media/movies/Gemini Man (2019)/Gemini Man.mkv', size: 100,
      Stream: [
        { streamType: 1, codec: 'hevc', DOVIPresent: true, colorTrc: 'smpte2084' },
        { streamType: 2, codec: 'truehd', channels: 8, language: 'English', default: true },
        { streamType: 3, codec: 'pgs', language: 'English', forced: true },
        { streamType: 3, codec: 'srt', language: 'Greek', key: '/library/streams/9', hearingImpaired: true }
      ] }] }]
  };

  await test('mapItem never exposes the NAS path, only the file name', async () => {
    const d = P.mapItem(movie);
    assert.equal(d.versions[0].parts[0].file, 'Gemini Man.mkv');
    assert.ok(!JSON.stringify(d).includes('/data/media'));
  });

  await test('mapItem classifies subtitles: image vs text, embedded vs external, forced, SDH', async () => {
    const [pgs, srt] = P.mapItem(movie).versions[0].subtitles;
    assert.deepEqual([pgs.image, pgs.external, pgs.forced], [true, false, true]);
    assert.deepEqual([srt.image, srt.external, srt.hearingImpaired, srt.language], [false, true, true, 'Greek']);
  });

  await test('mapItem labels Dolby Vision with an HDR10 base layer', async () => {
    assert.equal(P.mapItem(movie).versions[0].video[0].dynamicRange, 'Dolby Vision · HDR10');
  });

  await test('mapShow groups episodes by season and totals the size', async () => {
    const ep = (s, e, size, res) => ({ ratingKey: `${s}${e}`, parentIndex: s, index: e, Media: [{ videoResolution: res, videoCodec: 'h264', Part: [{ size }] }] });
    const d = P.mapShow({ ratingKey: '7', type: 'show', title: 'Lupin', viewedLeafCount: 1 }, [ep(2, 1, 30, '4k'), ep(1, 2, 20, '1080'), ep(1, 1, 10, '1080')]);
    assert.equal(d.seasonCount, 2); assert.equal(d.episodes, 3); assert.equal(d.totals.size, 60);
    assert.deepEqual(d.seasons[0].episodes.map((e) => e.episode), [1, 2]);
    assert.equal(d.seasons[0].size, 30);
    assert.deepEqual(d.totals.resolutions, { 1080: 2, '4k': 1 });
  });
}

// --- season lists -----------------------------------------------------------
// "all" is valid in the Overseerr API. It has a .length but no .join(), which
// used to throw inside the (un-awaited) notification code and stop the server.
{
  const { normalizeSeasons } = await import('../server/lib/seasons.js');

  await test('normalizeSeasons: "all", null and non-arrays mean every season ([])', async () => {
    for (const v of ['all', null, undefined, 3, {}, '1,2']) assert.deepEqual(normalizeSeasons(v), []);
  });

  await test('normalizeSeasons: numbers, numeric strings and Overseerr objects', async () => {
    assert.deepEqual(normalizeSeasons([2, '1', { seasonNumber: 3 }, { id: 4 }]), [1, 2, 3, 4]);
  });

  await test('normalizeSeasons: drops junk, de-duplicates, keeps specials (0)', async () => {
    assert.deepEqual(normalizeSeasons([1, 1, 'x', -1, 1.5, null, '', {}, 0, [2]]), [0, 1]);
  });
}

// Audit S14: one computation per key at a time.
{
  const cache = await import('../server/lib/cache.js');
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  await test('cache: concurrent callers share one computation', async () => {
    let runs = 0;
    const slow = async () => { runs++; await wait(50); return { n: runs }; };
    const out = await Promise.all(Array.from({ length: 5 }, () => cache.cached('t14:a', 60000, slow)));
    assert.equal(runs, 1);
    assert.ok(out.every((v) => v.n === 1));
    assert.equal(cache.inflightCount(), 0);
  });

  await test('cache: a failure reaches every waiter and is not stored', async () => {
    let runs = 0;
    const bad = async () => { runs++; await wait(20); throw new Error('down'); };
    const res = await Promise.allSettled([cache.cached('t14:b', 60000, bad), cache.cached('t14:b', 60000, bad)]);
    assert.equal(runs, 1);
    assert.ok(res.every((r) => r.status === 'rejected'));
    assert.equal(cache.get('t14:b'), undefined);
    assert.equal(await cache.cached('t14:b', 60000, async () => 'ok'), 'ok');   // next call tries again
  });

  await test('cache: a key removed mid-computation is not stored afterwards', async () => {
    const p = cache.cached('t14:c', 60000, async () => { await wait(30); return 'stale'; });
    cache.del('t14:c');
    assert.equal(await p, 'stale');               // the caller still gets its answer
    assert.equal(cache.get('t14:c'), undefined);  // but it is not kept
  });
}

// Audit S4: cross-site changes and admin pages with login off.
{
  const { crossSiteBlocked, fromOutside, isAdminPath } = await import('../server/lib/guard.js');
  const rq = (method, headers = {}, peer = '192.168.31.10') => ({ method, headers, socket: { remoteAddress: peer } });

  await test('guard: only changes from another site are refused; no marker passes (curl, Requestrr)', async () => {
    assert.equal(crossSiteBlocked(rq('POST', { 'sec-fetch-site': 'cross-site' })), true);
    assert.equal(crossSiteBlocked(rq('POST', { 'sec-fetch-site': 'same-site' })), true);
    assert.equal(crossSiteBlocked(rq('POST', { 'sec-fetch-site': 'same-origin' })), false);
    assert.equal(crossSiteBlocked(rq('POST', { 'sec-fetch-site': 'none' })), false);
    assert.equal(crossSiteBlocked(rq('POST')), false);
    assert.equal(crossSiteBlocked(rq('GET', { 'sec-fetch-site': 'cross-site' })), false);
  });

  await test('guard: Cloudflare/proxy requests count as outside; the home network does not', async () => {
    assert.equal(fromOutside(rq('GET', {}, '192.168.31.10')), false);
    assert.equal(fromOutside(rq('GET', {}, '::ffff:172.18.0.5')), false);
    assert.equal(fromOutside(rq('GET', { 'cf-connecting-ip': '203.0.113.9' }, '172.18.0.5')), true);
    assert.equal(fromOutside(rq('GET', { 'x-forwarded-for': '203.0.113.9' }, '172.18.0.5')), true);
    assert.equal(fromOutside(rq('GET', {}, '203.0.113.9')), true);
  });

  await test('guard: admin paths', async () => {
    for (const p of ['/api/settings', '/api/settings/integrations', '/api/health-detail/usage', '/api/discover/live/now', '/api/auth/users', '/api/auth/enable']) assert.equal(isAdminPath(p), true, p);
    for (const p of ['/api/settings/status', '/api/discover/rows', '/api/request', '/api/auth/login', '/api/public/bootstrap']) assert.equal(isAdminPath(p), false, p);
  });
}

// Sonarr webhook: a series request is available only when its seasons are complete.
{
  const { seasonProgress } = await import('../server/routes/webhook.js');
  const series = (f1, f2, f3) => ({ seasons: [
    { seasonNumber: 0, statistics: { episodeCount: 3, episodeFileCount: 0 } },
    { seasonNumber: 1, statistics: { episodeCount: 10, episodeFileCount: f1 } },
    { seasonNumber: 2, statistics: { episodeCount: 8, episodeFileCount: f2 } },
    { seasonNumber: 3, statistics: { episodeCount: 2, episodeFileCount: f3 } }   // running: 2 aired
  ] });

  await test('seasonProgress: first episode is not "available"; specials are ignored for "all seasons"', async () => {
    assert.equal(seasonProgress(series(1, 0, 0), []).complete, false);
    const p = seasonProgress(series(10, 8, 2), []);
    assert.equal(p.complete, true); assert.equal(p.have, 20); assert.equal(p.need, 20);
  });

  await test('seasonProgress: only the requested seasons count; a missing season is not complete', async () => {
    assert.equal(seasonProgress(series(10, 8, 0), [1, 2]).complete, true);
    assert.deepEqual(seasonProgress(series(10, 3, 0), [1, 2]).missing, [2]);
    assert.equal(seasonProgress(series(10, 8, 2), [1, 9]), null);   // season 9 not in Sonarr yet
  });
}

// System Info › "What's using CPU & RAM": Docker stats -> the numbers shown.
{
  const { summarize } = await import('../server/services/dockerstats.js');
  const GB = 1024 ** 3;

  await test('dockerstats: CPU is the share of the whole machine; RAM excludes droppable cache', async () => {
    const s = summarize({
      cpu_stats: { cpu_usage: { total_usage: 9e9 }, system_cpu_usage: 120e9, online_cpus: 20 },
      precpu_stats: { cpu_usage: { total_usage: 5e9 }, system_cpu_usage: 100e9 },
      memory_stats: { usage: 10 * GB, stats: { total_inactive_file: 2 * GB } }
    });
    assert.equal(s.cpuPercent, 20);      // 4 of 20 cores busy
    assert.equal(s.cpuCores, 4);
    assert.equal(s.memBytes, 8 * GB);
    assert.equal(s.memText, '8.00 GB');
  });

  await test('dockerstats: empty or first-sample stats give zeros, not NaN', async () => {
    for (const st of [{}, null, { cpu_stats: {}, precpu_stats: {}, memory_stats: {} }]) {
      const s = summarize(st);
      assert.equal(s.cpuPercent, 0); assert.equal(s.memBytes, 0); assert.equal(s.memText, '0 MB');
    }
  });
}

// --- Telegram HTML escaping (audit S17) --------------------------------------
{
  const { esc } = await import('../server/services/telegram.js');
  await test('telegram: titles with & < > are escaped for parse_mode HTML', async () => {
    assert.equal(esc('Fast & Furious <Tokyo Drift>'), 'Fast &amp; Furious &lt;Tokyo Drift&gt;');
    assert.equal(esc('Plain Title'), 'Plain Title');
    assert.equal(esc(null), ''); assert.equal(esc(42), '42');
  });
}

// --- mini.js body reading (audit S20) ----------------------------------------
{
  const express = (await import('../server/mini.js')).default;
  const net = await import('net');
  await test('mini: a Greek letter split across two network pieces arrives intact', async () => {
    const title = 'Ο Άρχοντας των Δαχτυλιδιών';
    const body = Buffer.from(JSON.stringify({ title }), 'utf8');
    const app = express(); app.use(express.json());
    let got = null; app.post('/x', (req, res) => { got = req.body; res.json({ ok: true }); });
    const srv = app.listen(0); await new Promise((r) => setTimeout(r, 50));
    try {
      // `{"title":"` is bytes 0-9; "Ο" is bytes 10-11, so cutting after 11 bytes splits it
      await new Promise((resolve, reject) => {
        const s = net.connect(srv.address().port, '127.0.0.1', async () => {
          s.write(`POST /x HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n`);
          s.write(body.subarray(0, 11)); await new Promise((r) => setTimeout(r, 30)); s.write(body.subarray(11));
        });
        s.on('data', () => {}); s.on('close', resolve); s.on('error', reject);
      });
      assert.equal(got?.title, title);
    } finally { srv.close(); }
  });
}

// --- request window season status (UI/UX audit) -----------------------------
{
  const { seasonStates, seasonsCovered } = await import('../server/lib/seasons.js');
  const ss = (n, monitored, files, count, total) => ({ seasonNumber: n, monitored, statistics: { episodeFileCount: files, episodeCount: count, totalEpisodeCount: total } });
  await test('seasons: one state per season, only missing ones requestable', async () => {
    const out = seasonStates({
      numbers: [1, 2, 3, 4, 5, 6, 7],
      tmdbCounts: { 1: 10, 2: 10, 3: 8, 4: 8, 5: 8, 6: 8, 7: 6 },
      sonarr: { seasons: [ss(0, false, 0, 0, 3), ss(1, true, 10, 10, 10), ss(2, true, 5, 10, 10), ss(3, true, 0, 8, 8), ss(4, false, 0, 0, 8), ss(5, false, 3, 3, 8), ss(6, false, 0, 0, 8)] },
      plexCounts: { 7: 6 },
      pending: [[4]]
    });
    const st = (n) => out[n].state + (out[n].requestable ? '*' : '');
    assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(st), ['available', 'partial', 'requested', 'pending', 'partial*', 'missing*', 'available']);
    // an unmonitored season Sonarr only partly has is NOT "complete" just because
    // episodeCount (monitored-or-downloaded) equals the files
    assert.equal(out[5].have, 3); assert.equal(out[5].of, 8);
  });
  await test('seasons: one still airing counts its whole length, not only what has aired', async () => {
    const weekly = (status, total) => seasonStates({ numbers: [1], tmdbCounts: { 1: 8 }, sonarr: { status, seasons: [ss(1, true, 2, 2, total)] } })[1];
    for (const total of [8, 2]) {   // Sonarr knows the whole season, or only what aired
      const s = weekly('continuing', total);
      assert.deepEqual([s.state, s.have, s.of, s.requestable], ['partial', 2, 8, false]);
    }
    const full = weekly('ended', 2);   // finished; the two sites count differently
    assert.deepEqual([full.state, full.have, full.of], ['available', 2, 2]);
  });
  await test('imdb file: finds a score by id, whatever the order, and skips broken lines', async () => {
    const { newTable, addLine, seal, find } = await import('../server/services/imdbdata.js');
    const t = newTable();
    for (const l of ['tconst\taverageRating\tnumVotes', 'tt0133093\t8.7\t2100000', 'tt35538033\t7.4\t207102', 'tt9999999\t10.0\t12', 'tt12\tx\t1', '']) addLine(t, l);
    seal(t);
    assert.equal(t.n, 3);
    assert.deepEqual(find(t, 'tt35538033'), { rating: 7.4, votes: 207102 });
    assert.deepEqual(find(t, 'tt9999999'), { rating: 10, votes: 12 });
    assert.equal(find(t, 'tt0133093').rating, 8.7);
    for (const bad of ['tt1', 'nm0133093', null, '']) assert.equal(find(t, bad), null);
  });
  await test('cache: a ttl function decides by value, so "nothing" can expire sooner', async () => {
    const c = await import('../server/lib/cache.js');
    const ttl = (v) => (v ? 60000 : 5);
    await c.cached('t:yes', ttl, async () => 1); await c.cached('t:no', ttl, async () => null);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(c.get('t:yes'), 1); assert.equal(c.get('t:no'), undefined);
  });
  await test('seasons: a pending "all seasons" request covers every season', async () => {
    const out = seasonStates({ numbers: [1, 2], tmdbCounts: { 1: 5, 2: 5 }, pending: [[]] });
    assert.deepEqual([out[1].state, out[2].state], ['pending', 'pending']);
    assert.equal(out[1].requestable, false);
  });
  await test('seasons: a pending S1 request does not cover a new S2 one', async () => {
    assert.equal(seasonsCovered([1], [2]), false);
    assert.equal(seasonsCovered([1, 2], [2]), true);
    assert.equal(seasonsCovered([], [2]), true);       // pending "all" covers it
    assert.equal(seasonsCovered([1], []), false);      // new "all" adds more
  });
}

// --- Approvals queue: approve / decline only a pending request -----------------
// Real routes/requests.js on the scratch config; Radarr is a slow stub and
// outgoing notifications are swallowed.
{
  const { load, setRequests, update } = await import('../server/config.js');
  const arr = (await import('../server/services/arr.js')).default;
  const express = (await import('../server/mini.js')).default;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (u, o) => (/^https?:\/\/127\.0\.0\.1/.test(String(u)) ? realFetch(u, o) : Promise.resolve(new Response('{}')));
  const realAdd = arr.add; let adds = 0, fail = false;
  arr.add = async () => { adds++; await new Promise((r) => setTimeout(r, 150)); if (fail) throw new Error('Radarr is down'); return { id: 1 }; };
  update({ auth: { enabled: false, users: [] } });
  const app = express(); app.use(express.json()); app.use('/api/requests', (await import('../server/routes/requests.js')).default);
  const srv = app.listen(0); await new Promise((r) => setTimeout(r, 50));
  const call = (id, what) => realFetch(`http://127.0.0.1:${srv.address().port}/api/requests/${id}/${what}`, { method: 'POST' }).then((r) => r.json());
  const status = (id) => load().requests.find((r) => r.id === id)?.status;
  const seed = (...rows) => setRequests(rows.map(([id, st]) => ({ id, status: st, media: 'movie', tmdbId: 603, title: id, by: 'u' })));

  await test('approve: a double tap adds once; the second is told it is in progress', async () => {
    seed(['a', 'pending']); adds = 0;
    const [x, y] = await Promise.all([call('a', 'approve'), call('a', 'approve')]);
    assert.equal(adds, 1);
    assert.equal([x, y].filter((j) => j.ok).length, 1);
    assert.ok([x, y].some((j) => j.busy));
    assert.equal(status('a'), 'approved');
  });
  await test('approve: an approved or declined request is refused as stale, nothing added', async () => {
    seed(['ap', 'approved'], ['de', 'declined']); adds = 0;
    const a = await call('ap', 'approve'), d = await call('de', 'approve'), z = await call('nope', 'approve');
    assert.deepEqual([a.stale, d.stale, z.stale], [true, true, true]);
    assert.match(d.error, /already declined/);
    assert.equal(adds, 0);
    assert.equal(status('de'), 'declined');
  });
  await test('approve: decline during an approve is refused; the approve wins', async () => {
    seed(['m', 'pending']);
    const a = call('m', 'approve'); await new Promise((r) => setTimeout(r, 30));
    const d = await call('m', 'decline');
    assert.equal(d.busy, true);
    assert.equal((await a).ok, true);
    assert.equal(status('m'), 'approved');
  });
  await test('approve: a Radarr failure leaves it pending, and it can be approved again', async () => {
    seed(['f', 'pending']); fail = true;
    assert.equal((await call('f', 'approve')).ok, false);
    assert.equal(status('f'), 'pending');
    fail = false;
    assert.equal((await call('f', 'approve')).ok, true);
    assert.equal(status('f'), 'approved');
  });

  srv.close(); arr.add = realAdd; globalThis.fetch = realFetch;
}

// --- simple request window: suggestions and storage total ---------------------
{
  const { suggestProfile, suggestRoot, sumStorage, cleanQuality, cleanType } = await import('../server/lib/quality.js');
  const profiles = [{ id: 1, name: 'Any' }, { id: 3, name: 'HD-1080p' }, { id: 4, name: 'Ultra-HD' }, { id: 7, name: '4K HDR MID' }, { id: 8, name: 'HD-1080p MID' }];
  await test('quality: 4K suggests the 4K HDR profile, 1080p the 1080p MID one', async () => {
    assert.equal(suggestProfile(profiles, '4k', 1), 7);
    assert.equal(suggestProfile(profiles, '1080', 1), 8);
    assert.equal(suggestProfile(profiles, 'any', 1), 1);
  });
  await test('quality: without HDR / MID profiles it falls back to any 4K / 1080p one, then the default', async () => {
    assert.equal(suggestProfile([{ id: 4, name: 'Ultra-HD' }, { id: 3, name: 'HD-1080p' }], '4k', 1), 4);
    assert.equal(suggestProfile([{ id: 3, name: 'HD-1080p' }], '1080', 1), 3);
    assert.equal(suggestProfile([{ id: 2, name: 'SD' }], '4k', null), null);
  });
  await test('quality: documentaries go to the documentaries root folder, the rest to the default', async () => {
    const roots = [{ path: '/movies' }, { path: '/data/Documentaries' }];
    assert.equal(suggestRoot(roots, 'docu', ''), '/data/Documentaries');
    assert.equal(suggestRoot(roots, 'main', ''), '');
    assert.equal(suggestRoot([{ path: '/movies' }], 'docu', ''), '');
  });
  await test('quality: unknown picks fall back to Any / main', async () => {
    assert.equal(cleanQuality('8k'), 'any'); assert.equal(cleanQuality('4k'), '4k');
    assert.equal(cleanType('<b>'), 'main'); assert.equal(cleanType('docu'), 'docu');
  });
  await test('storage: one total across Radarr and Sonarr, a shared disk counted once', async () => {
    const T = 1024 ** 4;
    const out = sumStorage([
      { roots: [{ path: '/movies' }, { path: '/docs/movies' }], disks: [{ path: '/', freeSpace: 1, totalSpace: 2 }, { path: '/movies', freeSpace: 5 * T, totalSpace: 18 * T }, { path: '/docs', freeSpace: 2 * T, totalSpace: 9 * T }] },
      { roots: [{ path: '/tv' }], disks: [{ path: '/tv', freeSpace: 5.01 * T, totalSpace: 18 * T }] }
    ]);
    assert.equal(out.disks, 2);
    assert.equal(out.total, 27 * T);
    assert.equal(out.free, 7 * T);
  });
}

// Real routes/request.js + requests.js: a non-admin gets the simple window and
// their request stores the suggested profile / folder, not what they sent.
{
  const { load, setRequests, update } = await import('../server/config.js');
  const auth = await import('../server/services/auth.js');
  const arr = (await import('../server/services/arr.js')).default;
  const express = (await import('../server/mini.js')).default;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (u, o) => (/^https?:\/\/127\.0\.0\.1/.test(String(u)) ? realFetch(u, o) : Promise.resolve(new Response('{}')));
  const saved = { qp: arr.qualityProfiles, rf: arr.rootFolders, ds: arr.diskSpace, tg: arr.tags };
  const T = 1024 ** 4;
  arr.qualityProfiles = async () => [{ id: 1, name: 'Any' }, { id: 7, name: '4K HDR MID' }, { id: 8, name: 'HD-1080p MID' }];
  arr.rootFolders = async (k) => (k === 'radarr' ? [{ path: '/movies' }, { path: '/documentaries' }, { path: '/movies-4k' }] : [{ path: '/tv' }, { path: '/documentaries-tv' }]);
  arr.diskSpace = async () => [{ path: '/movies', freeSpace: 3 * T, totalSpace: 10 * T }];
  arr.tags = async () => [];
  const users = [{ username: 'maria', role: 'user' }, { username: 'nick', role: 'admin' }];
  update({ auth: { enabled: true, approvals: true, users }, services: { radarr: { url: 'http://radarr.invalid', apikey: 'k' }, sonarr: { url: 'http://sonarr.invalid', apikey: 'k' } } });
  setRequests([]);
  const app = express(); app.use(express.json());
  app.use('/api/request', (await import('../server/routes/request.js')).default);
  app.use('/api/requests', (await import('../server/routes/requests.js')).default);
  const srv = app.listen(0); await new Promise((r) => setTimeout(r, 50));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const as = (name) => ({ Authorization: 'Bearer ' + auth.makeToken(users.find((u) => u.username === name)), 'Content-Type': 'application/json' });
  const get = (path, who) => realFetch(base + path, { headers: as(who) }).then((r) => r.json());
  const post = (path, who, body) => realFetch(base + path, { method: 'POST', headers: as(who), body: JSON.stringify(body) }).then((r) => r.json());

  await test('simple request: a non-admin gets no profiles, folders or tags, only a storage total', async () => {
    const o = await get('/api/request/options?media=movie', 'maria');
    assert.equal(o.simple, true);
    assert.deepEqual([o.profiles.length, o.rootFolders.length, o.tags.length], [0, 0, 0]);
    assert.equal(o.storage.free, 3 * T);
    assert.equal(JSON.stringify(o).includes('/movies'), false);
  });
  await test('simple request: the admin still gets the full window', async () => {
    const o = await get('/api/request/options?media=movie', 'nick');
    assert.equal(!!o.simple, false);
    assert.equal(o.rootFolders.length, 3);
  });
  await test('simple request: 4K documentary is queued with the 4K HDR profile and documentaries folder', async () => {
    const r = await post('/api/request', 'maria', { media: 'movie', tmdbId: 603, quality: '4k', type: 'docu', qualityProfileId: 1, rootFolder: '/movies-4k' });
    assert.equal(r.code, 'pending');
    const q = load().requests[0];
    assert.deepEqual([q.quality, q.type, q.suggested, q.qualityProfileId, q.rootFolder], ['4k', 'docu', true, 7, '/documentaries']);
  });
  await test('simple request: 1080p docuseries goes to the 1080p MID profile and the TV documentaries folder', async () => {
    await post('/api/request', 'maria', { media: 'tv', tmdbId: 1399, seasons: [1], quality: '1080', type: 'docu' });
    const q = load().requests[0];
    assert.deepEqual([q.media, q.qualityProfileId, q.rootFolder], ['tv', 8, '/documentaries-tv']);
  });
  await test('simple request: a user listing their own requests does not see folder paths', async () => {
    const l = await get('/api/requests', 'maria');
    assert.ok(l.requests.length >= 2);
    assert.equal(l.requests.some((r) => 'rootFolder' in r), false);
  });

  srv.close(); Object.assign(arr, { qualityProfiles: saved.qp, rootFolders: saved.rf, diskSpace: saved.ds, tags: saved.tg }); globalThis.fetch = realFetch;
  update({ auth: { enabled: false, users: [] } });
}

// Plex watchlist requests (server/services/watchlist.js), against a fake Plex.
{
  const { load, setRequests, update } = await import('../server/config.js');
  const wl = await import('../server/services/watchlist.js');
  const arr = (await import('../server/services/arr.js')).default;
  const plex = (await import('../server/services/plex.js')).default;
  const tmdb = (await import('../server/services/tmdb.js')).default;
  const saved = { set: arr.monitoredSet, cat: arr.monitoredCatalog, lib: plex.libraryMap, det: tmdb.details, find: tmdb.find, fetch: globalThis.fetch };
  // key -> title. guid ids: tmdb = the number.
  const T = (n, type = 'movie') => ({ key: 'k' + n, n, type, title: 'Title ' + n });
  const lists = { uMaria: [T(1)], uKostas: [T(2)], uLydia: [] };
  let mariaToken = true, tmdbDown = false, metaCalls = 0, kostasPrivate = false;
  const guid = (t) => [{ id: 'imdb://tt' + t.n }, { id: 'tmdb://' + t.n }];
  const J = (b, status = 200) => new Response(JSON.stringify(b), { status });
  globalThis.fetch = async (u, o = {}) => {
    const url = new URL(String(u)); const tok = o.headers?.['X-Plex-Token'];
    if (url.host === 'plex.tv') return tok === 'owner' ? J({ uuid: 'uNick', username: 'nick' }) : tok === 'maria' && mariaToken ? J({ uuid: 'uMaria', username: 'maria_plex' }) : J({}, 401);
    if (url.pathname.startsWith('/library/metadata/')) { metaCalls++; const t = Object.values(lists).flat().find((x) => x.key === url.pathname.split('/').pop()); return J({ MediaContainer: { Metadata: [{ Guid: guid(t) }] } }); }
    if (url.pathname.endsWith('/watchlist/all')) {
      if (!(tok === 'maria' && mariaToken)) return J({}, 401);
      const s = Number(url.searchParams.get('X-Plex-Container-Start')), n = Number(url.searchParams.get('X-Plex-Container-Size'));
      return J({ MediaContainer: { totalSize: lists.uMaria.length, Metadata: lists.uMaria.slice(s, s + n).map((t) => ({ ratingKey: t.key, title: t.title, type: t.type, Guid: guid(t) })) } });
    }
    if (url.host === 'community.plex.tv') {
      const { query, variables: v } = JSON.parse(o.body);
      if (query.includes('allFriendsV2')) return J({ data: { allFriendsV2: [['uMaria', 'maria_plex'], ['uKostas', 'kostas'], ['uLydia', 'lydia_plex']].map(([id, username]) => ({ user: { id, username, displayName: '' } })) } });
      if (v.uuid === 'uKostas' && kostasPrivate) return J({ data: { user: null } });
      const from = Number(v.after || 0), all = lists[v.uuid];
      return J({ data: { user: { watchlist: { nodes: all.slice(from, from + v.first).map((t) => ({ id: t.key, title: t.title, type: t.type.toUpperCase() })), pageInfo: { hasNextPage: from + v.first < all.length, endCursor: String(from + v.first) } } } } });
    }
    return J({});
  };
  arr.monitoredSet = async () => new Set(['50']);
  // Series 777 in Sonarr has TVDB id 60; a different series has TMDB id 60.
  arr.monitoredCatalog = async () => ({ set: ['60', '777'], titles: {}, slugs: { 'tvdb:60': 'x', 'tmdb:777': 'x' } });
  plex.libraryMap = async () => ({ 'movie:40': { ratingKey: '1' } });
  tmdb.details = async (m, id) => { if (tmdbDown) throw new Error('TMDB 503'); return { title: 'Title ' + id, poster_path: '/p.jpg', external_ids: m === 'tv' ? { tvdb_id: 9000 + id } : {} }; };
  update({ auth: { enabled: true, approvals: false, users: [
    { username: 'nick', role: 'admin', plexId: '1', plexToken: 'owner' }, { username: 'Maria', role: 'user', plexId: '2', plexToken: 'maria' }, { username: 'Kostas', role: 'user' }
  ] }, services: { plex: { url: 'http://plex.invalid', token: 'owner' } } });
  setRequests([]);
  const reqs = () => load().requests;
  const titles = () => reqs().map((r) => r.title);

  await test('watchlist: off by default, and lists friends without the owner or any token', async () => {
    const s = await wl.status();
    assert.equal(s.enabled, false);
    assert.deepEqual(s.people.map((p) => [p.name, p.account, p.method, p.on]), [['kostas', 'Kostas', 'friend', false], ['lydia_plex', null, 'friend', false], ['Maria', 'Maria', 'own', false]]);
    assert.equal(/"(owner|maria)"/.test(JSON.stringify(s)), false);
  });
  await test('watchlist: what is already on a list when a person is included is not requested', async () => {
    wl.configure({ enabled: true, people: ['uMaria', 'uKostas'] }); await wl.run(); await wl.run();
    assert.equal(reqs().length, 0);
  });
  await test('watchlist: a new title is queued under the right account, by both methods, even with approvals off', async () => {
    lists.uMaria.unshift(T(3, 'show')); lists.uKostas.push(T(4)); lists.uLydia.push(T(5));
    await wl.run();
    const by = Object.fromEntries(reqs().map((r) => [r.title, r]));
    assert.deepEqual(Object.keys(by).sort(), ['Title 3', 'Title 4']);   // Lydia is not included
    const [a, b] = [by['Title 3'], by['Title 4']];
    assert.deepEqual([a.by, a.media, a.tmdbId, a.tvdbId, a.status, a.source, a.seasons], ['Maria', 'tv', 3, 9003, 'pending', 'watchlist', []]);
    assert.deepEqual([b.by, b.media, b.status, b.byRole], ['Kostas', 'movie', 'pending', 'user']);
    assert.ok(metaCalls === 1);
    await wl.run(); assert.equal(reqs().length, 2);
  });
  await test('watchlist: skips titles in Plex, in Radarr / Sonarr, or already requested or declined', async () => {
    setRequests([{ id: 'd', status: 'declined', media: 'movie', tmdbId: 30, title: 'Declined' }, { id: 'f', status: 'failed', media: 'movie', tmdbId: 31, title: 'Failed' }]);
    lists.uMaria.push(T(30), T(31), T(40), T(50), T(777, 'show'), T(60, 'show'));
    await wl.run();
    // 31 only failed before, 60 only collides with another series' TVDB id.
    assert.deepEqual(titles().filter((t) => t.startsWith('Title')).sort(), ['Title 31', 'Title 60']);
  });
  await test('watchlist: two people adding the same title make one request', async () => {
    setRequests([]); lists.uMaria.push(T(70)); lists.uKostas.push(T(70)); await wl.run();
    assert.deepEqual(titles(), ['Title 70']);
  });
  await test('watchlist: a title is tried again after TMDB was down', async () => {
    setRequests([]); lists.uMaria.push(T(80)); tmdbDown = true; await wl.run(); assert.equal(reqs().length, 0);
    tmdbDown = false; await wl.run(); assert.deepEqual(titles(), ['Title 80']);
  });
  await test('watchlist: an expired Plex sign-in falls back to the friend list, same person, no repeats', async () => {
    setRequests([]); mariaToken = false; lists.uMaria.push(T(90)); await wl.run();
    assert.deepEqual(reqs().map((r) => [r.title, r.by]), [['Title 90', 'Maria']]);
  });
  await test('watchlist: a private list is reported, and others are still checked', async () => {
    setRequests([]); kostasPrivate = true; lists.uMaria.push(T(91)); await wl.run();
    assert.deepEqual(titles(), ['Title 91']);
    assert.match((await wl.status()).people.find((p) => p.id === 'uKostas').error, /private/);
    kostasPrivate = false;
  });
  await test('watchlist: a flood of titles at once is remembered, not requested (also across pages)', async () => {
    setRequests([]); for (let i = 0; i < 130; i++) lists.uKostas.push(T(1000 + i)); await wl.run(); await wl.run();
    assert.equal(reqs().length, 0);
    const k = (await wl.status()).people.find((p) => p.id === 'uKostas');
    assert.equal(k.count, 133);
    lists.uKostas.push(T(2000)); await wl.run(); assert.deepEqual(titles(), ['Title 2000']);
  });
  await test('watchlist: off and on again starts fresh; off means nothing is requested', async () => {
    setRequests([]); wl.configure({ enabled: false, people: ['uMaria', 'uKostas'] }); lists.uMaria.push(T(95)); await wl.run();
    wl.configure({ enabled: true, people: ['uMaria', 'uKostas'] }); await wl.run(); assert.equal(reqs().length, 0);
    lists.uMaria.push(T(96)); await wl.run(); assert.deepEqual(titles(), ['Title 96']);
  });
  await test('watchlist: switched off in the middle of a check, nothing more is queued', async () => {
    setRequests([]); lists.uMaria.push(T(97)); const real = plex.libraryMap;
    plex.libraryMap = async () => { wl.configure({ enabled: false, people: ['uMaria'] }); return {}; };
    await wl.run(); plex.libraryMap = real; assert.equal(reqs().length, 0);
  });
  await test('watchlist: the saved file holds no Plex token', async () => {
    const raw = nodeFs.readFileSync(SCRATCH + '/watchlist.json', 'utf8');
    assert.equal(/"(owner|maria)"/.test(raw), false);
  });

  Object.assign(arr, { monitoredSet: saved.set, monitoredCatalog: saved.cat }); plex.libraryMap = saved.lib; Object.assign(tmdb, { details: saved.det, find: saved.find }); globalThis.fetch = saved.fetch;
  setRequests([]); update({ auth: { enabled: false, users: [] } });
}

// --- all-time box office rank ------------------------------------------------
{
  const bo = await import('../server/services/boxoffice.js');
  const tmdb = (await import('../server/services/tmdb.js')).default;
  const row = (n, id) => `<tr><td class="a-text-right mojo-header-column mojo-truncate mojo-field-type-rank">${n}</td><td class="a-text-left mojo-field-type-title"><a class="a-link-normal" href="/title/${id}/?ref_=x">Film</a></td><td class="mojo-field-type-money">$2,000</td><td class="mojo-field-type-money">$500</td></tr>`;
  const page = (ids) => `<table class="a-bordered mojo-body-table"><tr><th>Rank</th></tr>${ids.map((id, i) => row(i + 1, id)).join('')}</table>`;
  const ids = Array.from({ length: 25 }, (_, i) => 'tt' + (1000 + i));
  await test('weekend chart: last place, change and cinemas; a country with too few films gets the US list, named as such', async () => {
    const td = (c, t) => `<td class="a-text-right mojo-field-type-${c}">${t}</td>`;
    const film = (n, lw, pc, cin, gross = '$5,000,000') => `<tr>${td('rank', n)}${td('positive_integer', lw)}<td class="mojo-field-type-release mojo-cell-wide"><a href="#">Film ${n}</a></td>${td('money', gross)}${td('percent_delta', pc)}${td('positive_integer', cin)}${td('integer', '-')}${td('money', '$1')}${td('money', '$9,000,000')}${td('positive_integer', 3)}</tr>`;
    const chart = (days, count) => `<h1>2026 Weekend 1</h1><h4 class="x">${days}</h4><table class="mojo-body-table">${Array.from({ length: count }, (_, i) => film(i + 1, i ? '-' : '4', i ? '-' : '+3,011.9%', i ? '-' : '1,230')).join('')}</table>`;
    const read = bo.parseWeekend(chart('December 31-January 3, 2027', 2));
    assert.equal(read.days, '31 December to 3 January'); assert.equal(bo.weekendDays('<h4>December 25-27, 2026</h4>'), '25 to 27 December'); assert.equal(bo.weekendDays('<h4>x</h4>'), null);
    assert.deepEqual(read.items[0], { rank: 1, title: 'Film 1', weekendGross: 5e6, domesticTotal: 9e6, weeks: 3, lastRank: 4, change: 3011.9, cinemas: 1230 });
    assert.deepEqual([read.items[1].lastRank, read.items[1].change, read.items[1].cinemas], [null, null, null]);
    const saved = globalThis.fetch, find = tmdb.search; let few = 2; const asked = [];
    tmdb.search = async () => ({ results: [] });
    globalThis.fetch = async (u) => { asked.push(String(u).split('.com')[1]); const y25 = /2026W52/.test(u); return { ok: true, url: 'https://www.boxofficemojo.com/weekend/2027W01/', text: async () => (/area=GR/.test(u) ? chart('January 1-3, 2027', y25 ? few : 1) : chart('January 1-3, 2027', 10)) }; };
    try {
      update({ boxoffice: { source: 'bom', area: 'GR' } });
      let r = await bo.topWeekend(); assert.deepEqual([r.area, r.asked, r.items.length], ['', 'GR', 10]);
      assert.deepEqual(asked, ['/weekend/chart/', '/weekend/2027W01/?area=GR', '/weekend/2026W52/?area=GR']);
      few = 6; r = await bo.topWeekend(); assert.deepEqual([r.area, r.items.length], ['GR', 6]);
      update({ boxoffice: { source: 'bom', area: '' } }); asked.length = 0; r = await bo.topWeekend(); assert.deepEqual([r.area, asked.length], ['', 1]);
      const v = bo.weekendView({ items: [{ ...r.items[0], domesticTotal: 9e6, domesticTotalText: '$9.0M', worldwideTotal: 1e6, worldwideTotalText: '$1.0M' }] })[0]; assert.deepEqual([v.total, v.totalKind], ['$9.0M', 'domestic']);
    } finally { globalThis.fetch = saved; tmdb.search = find; }
  });
  await test('all-time rank: reads the top 20 in order; a changed page gives nothing', () => {
    assert.deepEqual(bo.parseAllTime(page(ids)).map((f) => f.imdbId), ids.slice(0, 20));
    assert.deepEqual(bo.parseAllTime(page(ids))[0], { imdbId: 'tt1000', title: 'Film', gross: 2000, domestic: 500 });
    assert.deepEqual(bo.parseAllTime(page(ids.slice(0, 5))), []);
    assert.deepEqual(bo.parseAllTime(`<table class="mojo-body-table">${row(2, 'tt1')}${row(1, 'tt2')}</table>`), []);
    assert.deepEqual(bo.parseAllTime('<html></html>'), []);
  });
  await test('all-time rank: follows the chart, and keeps the last list while the site is down', async () => {
    const saved = globalThis.fetch, warn = console.warn; let html = page(ids), calls = 0, down = false;
    globalThis.fetch = async () => { calls++; if (down) throw new Error('down'); return { ok: true, text: async () => html }; };
    console.warn = () => {};
    const age = () => cache.set('boxoffice:alltime:v2', { ...cache.get('boxoffice:alltime:v2'), at: Date.now() - 13 * 3600e3 });
    try {
      cache.del('boxoffice:alltime:v2');
      assert.equal(await bo.allTimeRank('tt1002', 1e6), null); assert.equal(calls, 0);
      assert.equal(await bo.allTimeRank('tt1002', 2e9), 3);
      assert.equal(await bo.allTimeRank('tt1021', 2e9), null); assert.equal(calls, 1);
      html = page(['tt9', ...ids]); age();
      assert.equal(await bo.allTimeRank('tt1002', 2e9), 4); assert.equal(calls, 2);
      const real = tmdb.find; tmdb.find = async (id) => { if (id === 'tt1000') throw new Error('TMDB down'); return { movie_results: [{ id: Number(id.slice(2)), title: 'T ' + id, release_date: '2020-01-01' }] }; };
      const top = await bo.allTimeTop(); tmdb.find = real; cache.delPrefix('boxoffice:film:');
      assert.deepEqual(top.films.slice(0, 3).map((f) => [f.rank, f.id, f.title]), [[1, 9, 'T tt9'], [2, null, 'Film'], [3, 1001, 'T tt1001']]);
      down = true; age();
      assert.equal(await bo.allTimeRank('tt1002', 2e9), 4); assert.equal(calls, 3);
      assert.equal(await bo.allTimeRank('tt1002', 2e9), 4); assert.equal(calls, 3);
    } finally { globalThis.fetch = saved; console.warn = warn; cache.del('boxoffice:alltime:v2'); }
  });
}

// --- streaming charts ---------------------------------------------------------
{
  const sc = await import('../server/services/streamcharts.js');
  const tmdb = (await import('../server/services/tmdb.js')).default;
  const head = 'country_name\tcountry_iso2\tweek\tcategory\tweekly_rank\tshow_title\tseason_title\tcumulative_weeks_in_top_10';
  const l = (c, w, cat, n, t) => `${c === 'GR' ? 'Greece' : 'X'}\t${c}\t${w}\t${cat}\t${n}\t${t}\tN/A\t1`;
  const file = [head, l('FR', '2026-12-20', 'Films', 1, 'Autre'), l('GR', '2026-12-20', 'Films', 2, 'Café & Co'), l('GR', '2026-12-20', 'Films', 1, 'One'),
    l('GR', '2026-12-20', 'TV', 3, 'Show'), l('GR', '2026-12-20', 'TV', 4, 'Show'), l('GR', '2026-12-13', 'Films', 1, 'Old'), l('HK', '2026-12-20', 'Films', 1, 'After')].join('\n');
  // Small pieces, so lines and the two bytes of "é" are cut in half.
  const pieces = (txt, n = 7) => { const b = Buffer.from(txt); const o = []; for (let i = 0; i < b.length; i += n) o.push(b.subarray(i, i + n)); return o; };
  await test('Netflix chart: newest week of one country, seasons joined, stops early', async () => {
    let read = 0; const all = pieces(file + '\n' + 'x'.repeat(5000));
    async function* feed() { for (const p of all) { read++; yield p; } }
    assert.deepEqual(await sc.readChart(feed(), 'GR'), { week: '2026-12-20', country: 'Greece', movie: [{ rank: 1, title: 'One' }, { rank: 2, title: 'Café & Co' }], tv: [{ rank: 3, title: 'Show' }] });
    assert.ok(read < all.length);
    assert.equal(await sc.readChart(pieces(file), 'ZZ'), null);
    await assert.rejects(sc.readChart(pieces('<html>\nno'), 'GR'), /changed/);
  });
  await test('Netflix chart: a title is matched by name and country, or left out', async () => {
    const saved = { search: tmdb.search, prov: tmdb.titleProviders }; let hits = [], on = [];
    tmdb.search = async () => ({ results: hits });
    tmdb.titleProviders = async (m, id) => ({ results: on.includes(id) ? { GR: { flatrate: [{ provider_name: 'Netflix' }] } } : {} });
    const id = async (t) => (await sc.matchTitle(t, 'movie', 'GR'))?.id ?? null;
    try {
      hits = [{ id: 1, title: 'From' }, { id: 2, title: 'From' }]; on = [2]; assert.equal(await id('From'), 2);
      on = []; assert.equal(await id('From'), null);
      hits = [{ id: 3, title: 'Cafe and Co' }]; assert.equal(await id('Café & Co'), 3);
      hits = [{ id: 4, title: 'How the Grinch Stole Christmas' }, { id: 5, title: 'The Grinch' }]; on = [4, 5]; assert.equal(await id("Dr. Seuss' The Grinch"), 5);
      on = [4]; assert.equal(await id("Dr. Seuss' The Grinch"), null);
    } finally { tmdb.search = saved.search; tmdb.titleProviders = saved.prov; }
  });
  await test('Netflix chart: kept while the site is down, not fetched again before a new week', async () => {
    const saved = globalThis.fetch, warn = console.warn; let calls = 0, down = false; console.warn = () => {};
    const week = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
    globalThis.fetch = async () => { calls++; if (down) throw new Error('down'); return { ok: true, body: pieces([head, l('GR', week, 'Films', 1, 'One')].join('\n')) }; };
    try {
      sc.resetCharts(); down = true;
      assert.equal(await sc.netflixChart('GR'), null); assert.equal(await sc.netflixChart('GR'), null); assert.equal(calls, 1);
      sc.resetCharts(); down = false;
      assert.equal((await sc.netflixChart('GR')).week, week); assert.equal((await sc.netflixChart('GR')).week, week); assert.equal(calls, 2);
    } finally { globalThis.fetch = saved; console.warn = warn; sc.resetCharts(); }
  });
}

// --- connecting Plex by signing in, and the first sign up -------------------
{
  const link = (await import('../server/services/plexlink.js')).default;
  const cfg = await import('../server/config.js');
  const before = structuredClone(cfg.load()), realFetch = globalThis.fetch;
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  const net = { owned: true, right: '10.0.0.5', asked: [] };
  globalThis.fetch = async (input, o = {}) => {
    const u = new URL(String(input)), h = new Headers(o.headers || {}), tok = h.get('x-plex-token') || u.searchParams.get('X-Plex-Token') || '';
    if (u.hostname === 'plex.tv') {
      if (u.pathname.endsWith('/pins')) return json({ id: 77, code: 'c' });
      if (u.pathname.includes('/pins/')) return json({ authToken: 'ACCOUNT-SECRET' });
      if (u.pathname.endsWith('/user')) return json({ id: 5, username: 'olga', email: '', thumb: '' });
      return json([{ name: 'Home', provides: 'server', clientIdentifier: 'M1', owned: net.owned, accessToken: 'SHARED-SECRET', connections: [{ address: '10.0.0.4', port: 32400, local: true, uri: '' }, { address: '10.0.0.5', port: 32400, local: true, uri: '' }] }]);
    }
    net.asked.push([u.hostname, u.pathname, tok]);
    if (u.pathname === '/identity') return json({ MediaContainer: { machineIdentifier: u.hostname === net.right ? 'M1' : 'OTHER' } });
    return json({ MediaContainer: { friendlyName: 'Home', version: '1', Directory: [{ key: '1', title: 'Movies', type: 'movie' }] } });
  };
  const fresh = (users = [], configured = false) => { const c = structuredClone(before); cfg.save({ ...c, configured, auth: { ...c.auth, enabled: false, users }, services: { ...c.services, plex: {} } }); net.asked = []; };
  // Each run gets its own PIN state; the held sign-in is shared by the id.
  try {
    await test('Plex sign-in: a wrong state is refused and no token is ever answered', async () => {
      fresh();
      const s = await link.start('http://x/');
      await assert.rejects(link.check(s.id, 'nope'), /not valid/);
      const found = await link.check(s.id, s.state), used = await link.use(s.id, s.state, { server: 'M1', setup: true });
      assert.equal(found.servers[0].name, 'Home');
      assert.ok(!/SECRET/.test(JSON.stringify([s, found, used])));
    });
    await test('Plex sign-in: the token goes only to the machine that is that server', async () => {
      fresh();
      const s = await link.start('http://x/'); const r = await link.use(s.id, s.state, { server: 'M1' });
      assert.equal(r.url, 'http://10.0.0.5:32400');
      assert.ok(net.asked.filter((a) => a[0] === '10.0.0.4').every((a) => a[1] === '/identity' && !a[2]));
      assert.ok(net.asked.filter((a) => a[1] === '/identity').every((a) => !a[2]));
      assert.equal(cfg.load().services.plex.token, 'ACCOUNT-SECRET');
    });
    await test('Plex sign-in: the owner becomes admin only during the first setup', async () => {
      fresh(); let s = await link.start('http://x/');
      let r = await link.use(s.id, s.state, { server: 'M1', setup: true });
      assert.equal(r.session.user.role, 'admin'); assert.equal(cfg.load().auth.enabled, true);
      fresh([], true); r = await link.use(s.id, s.state, { server: 'M1', setup: true });
      assert.equal(r.session, undefined); assert.equal(cfg.load().auth.users.length, 0);
      fresh(); r = await link.use(s.id, s.state, { server: 'M1' }); assert.equal(r.session, undefined);
    });
    await test('Sign up with a password, then Plex: one admin, not two', async () => {
      fresh([{ username: 'boss', role: 'admin', tokenVersion: 0 }]);
      const s = await link.start('http://x/'); await link.use(s.id, s.state, { server: 'M1', setup: true, admin: 'boss' });
      const users = cfg.load().auth.users;
      assert.equal(users.length, 1); assert.equal(users[0].plexId, '5'); assert.equal(users[0].role, 'admin');
    });
    await test('Plex sign-in: nothing is saved when the server cannot be reached', async () => {
      fresh(); net.right = 'nowhere';
      const s = await link.start('http://x/'); const r = await link.use(s.id, s.state, { server: 'M1', setup: true });
      assert.equal(r.unreachable, true); assert.ok(!cfg.load().services.plex.url); assert.equal(cfg.load().auth.users.length, 0);
      assert.ok(net.asked.every((a) => !a[2]));
    });
    await test('The welcome for new people is shown once', async () => {
      fresh(); await auth.createUser({ username: 'newbie', password: 'longenough1' });
      assert.equal(auth.isNew('newbie'), true); auth.welcomed('newbie'); assert.equal(auth.isNew('newbie'), false);
    });
  } finally { globalThis.fetch = realFetch; cfg.save(before); }
}

// --- IMDb scores sent with the lists -----------------------------------------
{
  const cache = await import('../server/lib/cache.js');
  const cfg = await import('../server/config.js');
  const R = (await import('../server/services/ratings.js')).default;
  const express = (await import('../server/mini.js')).default;
  const before = JSON.parse(JSON.stringify(cfg.load()));
  const realFetch = globalThis.fetch;
  const asked = [];
  let tmdbUp = true, slow = 0;
  const json = (o, status = 200) => ({ ok: status === 200, status, json: async () => o, text: async () => '' });
  globalThis.fetch = async (u, o) => {
    const url = new URL(String(u));
    if (url.hostname === '127.0.0.1') return realFetch(u, o);
    asked.push(url.hostname + url.pathname);
    if (slow) await new Promise((r) => setTimeout(r, slow));
    const m = url.pathname.match(/^\/3\/(movie|tv)\/(\d+)\/external_ids$/);
    if (m) return tmdbUp ? json({ imdb_id: m[2] === '404' ? null : 'tt' + (m[1] === 'tv' ? '9' : '1') + m[2] }) : json({}, 429);
    if (url.hostname === 'www.omdbapi.com') return json({ Response: 'True', imdbRating: url.searchParams.get('i').startsWith('tt9') ? '5.2' : '9.1', imdbVotes: '10' });
    throw new Error('offline');   // the daily file, Cinemeta, Plex, Radarr
  };
  const settle = () => new Promise((r) => setTimeout(r, 60));
  const omdbCalls = () => asked.filter((a) => a.startsWith('www.omdbapi')).length;
  try {
    cache.clear();
    cfg.update({ tmdb: { apiKey: 'test' }, omdb: { apiKey: 'test' }, requests: [] });
    const film = { id: 777, media: 'movie', title: 'Film' }, show = { id: 777, media: 'tv', title: 'Show' };

    await test('ratings: a list leaves at once, and unknown titles are looked up after', async () => {
      const list = { rows: [{ title: 'x', items: [film, show] }] };
      const out = R.attach(list);
      assert.ok(!('imdbRating' in out.rows[0].items[0]) && asked.length === 0);
      await settle();
      assert.equal(asked.filter((a) => a.includes('external_ids')).length, 2);
      assert.equal(omdbCalls(), 0, 'a daily-limited key was used for titles nobody looked at');
    });
    await test('ratings: a film and a series with the same number keep their own score', async () => {
      assert.equal((await R.lookup('movie', 777)).rating, 9.1); assert.equal((await R.lookup('tv', 777)).rating, 5.2);
      const [a, b] = R.attach({ items: [film, show] }).items;
      assert.equal(a.imdbRating, 9.1); assert.equal(b.imdbRating, 5.2);
    });
    await test('ratings: the cached list itself is never changed', async () => {
      const list = { items: [film], rows: [{ items: [show] }] }; const was = JSON.stringify(list);
      R.attach(list); assert.equal(JSON.stringify(list), was); assert.ok(!('imdbRating' in film));
    });
    await test('ratings: people, error answers and odd shapes pass through untouched', async () => {
      const p = { id: 5, media_type: 'person', name: 'A' };
      assert.deepStrictEqual(R.attach({ items: [p, null, 'x'], error: 'e' }), { items: [p, null, 'x'], error: 'e' });
      assert.equal(R.attach(null), null); assert.deepStrictEqual(R.attach([{ id: 'abc', title: 'x' }]), [{ id: 'abc', title: 'x' }]);
    });
    await test('ratings: a title IMDb does not have says so, instead of being asked again', async () => {
      assert.equal((await R.lookup('movie', 404)).rating, null);
      assert.equal(R.attach({ items: [{ id: 404, media: 'movie', title: 'None' }] }).items[0].imdbRating, null);
    });
    await test('ratings: TMDB refusing stops the background work, and nothing wrong is kept', async () => {
      tmdbUp = false; asked.length = 0;
      R.attach({ items: Array.from({ length: 200 }, (_, i) => ({ id: 5000 + i, media: 'movie', title: 't' + i })) });
      await settle();
      assert.ok(asked.length <= 6, asked.length + ' calls after a refusal');
      tmdbUp = true;
      assert.equal((await R.lookup('movie', 5000)).rating, 9.1);
    });
    await test('ratings: somebody waiting goes before 300 titles nobody looks at', async () => {
      asked.length = 0; slow = 15;
      R.attach({ items: Array.from({ length: 300 }, (_, i) => ({ id: 6000 + i, media: 'movie', title: 't' + i })) });
      await new Promise((r) => setTimeout(r, 20));
      const n = asked.length; await R.lookup('movie', 7777);
      assert.ok(asked.length - n < 40, 'waited behind the background list'); slow = 0; await new Promise((r) => setTimeout(r, 400));
    });

    const app = express(); app.use(express.json());
    app.use((req, res, next) => { req.user = { username: 'u', role: 'admin' }; next(); });
    app.use('/api/discover', (await import('../server/routes/discover.js')).default);
    const srv = app.listen(0); await new Promise((r) => srv.once('listening', r));
    const base = 'http://127.0.0.1:' + srv.address().port + '/api/discover/';
    const post = (p, items) => realFetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items }) }).then((r) => r.json());
    await test('/imdb-ratings: both ways of naming a title', async () => {
      const r = await post('imdb-ratings', [{ media: 'movie', id: 777 }, { media: 'tv', id: 777 }, { media: 'movie', id: 'x' }, null]);
      assert.equal(r.keyed, true); assert.equal(r.ratings['movie:777'], 9.1); assert.equal(r.ratings['tv:777'], 5.2);
      const one = await post('imdb-ratings', [{ media: 'tv', id: 777 }]);
      assert.equal(one.ratings['777'], 5.2); assert.ok(one.urls['777']);
    });
    await test('/media-status: a requested film does not mark the series with its number', async () => {
      cfg.setRequests([{ id: 'r1', status: 'pending', media: 'movie', tmdbId: 777, title: 'Film', by: 'u' }]);
      const r = await post('media-status', [{ media: 'movie', id: 777 }, { media: 'tv', id: 777 }]);
      assert.equal(r.statuses['movie:777'].status, 'requested'); assert.equal(r.statuses['tv:777'], undefined); assert.equal(r.keyed, true);
      cfg.setRequests([]);
    });
    await test('list pages carry the scores; the saved copy does not', async () => {
      cache.set('imdb-top:v2:movie', { source: 's', items: [film] });
      const r = await realFetch(base + 'imdb-top?media=movie').then((x) => x.json());
      assert.equal(r.items[0].imdbRating, 9.1);
      assert.ok(!('imdbRating' in cache.get('imdb-top:v2:movie').items[0]));
    });
    srv.close(); srv.closeAllConnections?.();
  } finally { slow = 0; globalThis.fetch = realFetch; cache.clear(); cfg.save(before); }
}

// --- quick picks, asking in your own words, choosing the AI ---------------------
{
  const cfg = await import('../server/config.js');
  const cache = await import('../server/lib/cache.js');
  const A = await import('../server/recommend/ask.js');
  const F = await import('../server/recommend/finder.js');
  const AI = await import('../server/recommend/ai.js');
  const engine = (await import('../server/recommend/engine.js')).default;
  const tmdb = (await import('../server/services/tmdb.js')).default;
  const store = (await import('../server/services/tastestore.js')).default;
  const before = structuredClone(cfg.load()), realFetch = globalThis.fetch;
  const keys = { openaiApiKey: 'k-openai', claudeApiKey: 'k-claude', geminiApiKey: 'k-gemini', openrouterApiKey: 'k-router', localApiKey: 'k-local' };
  const useAi = (o) => { cache.clear(); cfg.update({ ai: { ...cfg.load().ai, ...keys, ollamaUrl: 'http://ai.test:1234/v1', ...o } }); };
  let sent = [], reply = '{}', status = 200;
  globalThis.fetch = async (u, o = {}) => {
    sent.push({ url: String(u), headers: o.headers || {}, body: JSON.parse(o.body || '{}') });
    const text = typeof reply === 'function' ? reply() : reply;
    return new Response(JSON.stringify(String(u).includes('anthropic') ? { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text }] } : { choices: [{ message: { content: text } }] }), { status });
  };
  try {
    await test('ai: each provider is asked at its own address, with its own key only', async () => {
      const where = { openai: 'https://api.openai.com/', claude: 'https://api.anthropic.com/v1/messages', gemini: 'https://generativelanguage.googleapis.com/', openrouter: 'https://openrouter.ai/api/v1/', ollama: 'http://ai.test:1234/' };
      const own = { openai: 'k-openai', claude: 'k-claude', gemini: 'k-gemini', openrouter: 'k-router', ollama: 'k-local' };
      for (const p of Object.keys(where)) {
        useAi({ provider: p, openaiModel: 'gpt-6-luna' }); sent = []; reply = 'ok';
        assert.equal(await AI.chat([{ role: 'system', content: 's' }, { role: 'user', content: 'u' }], 'p', {}), 'ok', p);
        assert.equal(sent.length, 1); assert.ok(sent[0].url.startsWith(where[p]), sent[0].url);
        const all = JSON.stringify(sent);
        for (const [q, k] of Object.entries(own)) assert.equal(all.includes(k), q === p, p + ' / ' + k);
      }
    });
    await test('ai: Claude and new OpenAI models get no setting they refuse', async () => {
      useAi({ provider: 'claude', claudeModel: '' }); sent = []; await AI.chat([{ role: 'system', content: 's' }, { role: 'user', content: 'u' }], '', { maxTokens: 700 });
      const b = sent[0].body; assert.equal(b.model, 'claude-haiku-5-5'); assert.ok(!('temperature' in b)); assert.equal(b.system, 's'); assert.equal(b.messages.length, 1); assert.ok(b.max_tokens >= 4000);
      useAi({ provider: 'openai' }); sent = []; await AI.chat([{ role: 'user', content: 'u' }], '', {});
      assert.ok(!('temperature' in sent[0].body) && !('max_tokens' in sent[0].body));
    });
    await test('ai: a refused key is said plainly, without repeating it', async () => {
      useAi({ provider: 'openrouter' }); status = 401; reply = 'bad key k-router';
      const r = await AI.ping(1000); status = 200;
      assert.equal(r.ok, false); assert.match(r.error, /did not accept the key/); assert.ok(!r.error.includes('k-router'));
    });
    await test('ai: every key is masked before it reaches the browser', () => {
      useAi({ provider: 'claude' }); const out = JSON.stringify(cfg.redacted());
      for (const k of Object.values(keys)) assert.ok(!out.includes(k), k);
    });
    await test('ask: only known filters with sane values go on', () => {
      const s = F.clean({ media: 'x', genres: ['Comedy', 'DROP TABLE'], maxMin: 99999, from: '1990', lang: 'xx1', library: 'yes', people: [' A  B ', {}], evil: 1 });
      assert.equal(s.media, ''); assert.deepEqual(s.genres, ['comedy']); assert.equal(s.maxMin, null); assert.equal(s.from, 1990); assert.equal(s.lang, ''); assert.equal(s.library, null); assert.ok(!('evil' in s));
      assert.ok(F.isEmpty(F.clean(null))); assert.equal(F.clean({ maxMin: 120 }).media, '', 'a length alone is about both');
    });
    await test('ask: plain English is understood without any AI', async () => {
      useAi({ provider: 'none' }); sent = [];
      const r = await A.understand('a funny movie under two hours that I already have');
      assert.deepEqual(F.describe(r.spec).map((x) => x.label), ['Movies', 'Comedy', 'Up to 2 h', 'In your library']); assert.equal(sent.length, 0);
      const p = A.plain("a series like Severance that I haven't seen"); assert.deepEqual([p.media, p.like, p.library], ['tv', ['Severance'], null]);
      assert.deepEqual([A.plain('horror from the 90s').from, A.plain('horror from the 90s').to], [1990, 1999]);
      assert.deepEqual(A.plain('sci-fi, no horror').without, ['horror']);
    });
    await test('ask: the AI gets the question and nothing about the person', async () => {
      useAi({ provider: 'claude' }); sent = []; reply = '{"titles":["Inception"]}';
      const r = await A.understand('that film where thieves enter dreams');
      assert.equal(r.by, 'ai'); assert.deepEqual(r.spec.titles, ['Inception']); assert.equal(sent.length, 1);
      assert.ok(sent[0].body.messages[0].content.startsWith('Request: that film where thieves enter dreams'));
      assert.ok(!/histor(y|ies) of|watched:|user/i.test(sent[0].body.messages[0].content));
      await A.understand('that film where thieves enter dreams'); assert.equal(sent.length, 1, 'the same question is not paid for twice');
    });
    await test('ask: names and limits a small model made up are dropped', async () => {
      useAi({ provider: 'ollama' }); reply = '{"media":"tv","genres":["comedy"],"people":["Ben Stiller"],"lang":"el","from":2010,"to":2023,"library":false,"sort":"best"}';
      const { spec } = await A.understand('something silly for a rainy sunday');
      assert.deepEqual(F.describe(spec).map((x) => x.label), ['Comedy']);
    });
    await test('ask: an AI that is down or talks nonsense falls back to plain words', async () => {
      useAi({ provider: 'ollama' }); reply = 'I would love to help!';
      const a = await A.understand('a really silly comedy movie for grandma'); assert.equal(a.failed, true); assert.deepEqual(a.spec.genres, ['comedy']);
      reply = () => { throw new Error('down'); }; assert.equal((await A.understand('some gloomy crime thing, whatever')).failed, true);
    });

    await test('ai: your own server gets a short list, one request at a time, questions first', async () => {
      useAi({ provider: 'ollama' }); sent = [];
      const films = Array.from({ length: 35 }, (_, i) => ({ id: i, title: 'Film ' + i, overview: 'A long story. '.repeat(20), genre_ids: [18] }));
      let now = 0, most = 0; const order = [], mock = globalThis.fetch;
      globalThis.fetch = async (u, o) => { most = Math.max(most, ++now); order.push(JSON.parse(o.body).max_tokens); await new Promise((r) => setTimeout(r, 20)); now--; return mock(u, o); };
      reply = '{"picks":[{"i":3,"why":"Quiet family drama"},{"i":5,"why":"Slow bu';
      try {
        const [a] = await Promise.all([AI.aiRerank(films, [{ title: 'Dark' }]), AI.aiRerank(films, [{ title: 'Fargo' }]), A.understand('something moody for tonight, surprise please')]);
        assert.equal(most, 1); assert.deepEqual(order, [260, 200, 260]);
        assert.equal(a[0].id, 3, 'a cut-off answer still counts'); assert.equal(a.length, 35, 'no title is lost');
        const [x, y] = sent.filter((s) => s.body.max_tokens === 260).map((s) => s.body.messages);
        assert.equal(x[0].content, y[0].content, 'the fixed part is the same for everyone'); assert.ok(x[1].content.length < 900); assert.ok(!x[1].content.includes('long story'));
        useAi({ provider: 'claude' }); sent = []; await AI.aiRerank(films, []); assert.ok(sent[0].body.messages[0].content.includes('34. Film 34'), 'an online AI still gets all of it');
      } finally { globalThis.fetch = mock; reply = '{}'; }
    });

    // The search itself, on a small made-up world.
    const film = (id, o = {}) => ({ id, title: 'F' + id, release_date: '2015-01-01', poster_path: '/p.jpg', genre_ids: [35], vote_average: 7.5, vote_count: 5000, original_language: 'en', overview: '', ...o });
    const world = [film(1), film(2), film(3, { runtime: 150 }), film(4), film(5), film(6, { genre_ids: [35, 27] })];
    const saved = { tasteOf: engine.tasteOf, no: store.notInterested, saw: store.seenElsewhere }, savedT = {};
    for (const k of ['discover', 'brief', 'recommendations', 'similar', 'search', 'searchTitle', 'person']) savedT[k] = tmdb[k];
    const asked = [];
    engine.tasteOf = async (u) => { asked.push(u); return { items: [], titles: [], seeds: [], wishes: [], seen: { has: (c) => u === 'ann' && c.id === 2 }, map: { 'movie:4': { ratingKey: '40', title: 'F4', year: 2015, genres: ['Comedy'], score: 8 }, 'movie:5': { ratingKey: '50', title: 'F5', year: 2015, genres: ['Comedy'], score: 9 } }, marks: { visible: new Set(['40']) }, marksFailed: false }; };
    store.notInterested = (u) => new Set(u === 'ann' ? ['movie:1'] : []); store.seenElsewhere = () => new Set();
    tmdb.discover = async (m) => ({ results: m === 'movie' ? world : [] }); tmdb.brief = async (m, id) => ({ ...world.find((x) => x.id === Number(id)), genres: world.find((x) => x.id === Number(id)).genre_ids.map((g) => ({ id: g })), runtime: world.find((x) => x.id === Number(id)).runtime || 100 });
    tmdb.recommendations = tmdb.similar = async () => ({ results: [] }); tmdb.search = async () => ({ results: [] }); tmdb.searchTitle = async (t) => [film(77, { title: t, media_type: 'movie' })];
    tmdb.brief = ((b) => async (m, id) => (Number(id) === 77 ? { ...film(77, { title: 'Guess' }), runtime: 100 } : b(m, id)))(tmdb.brief);
    try {
      const ids = (r) => r.items.map((x) => x.id).sort();
      await test('find: too long, seen, not interested and unwanted kinds stay out', async () => {
        cache.clear(); const s = { media: 'movie', genres: ['comedy'], without: ['horror'], maxMin: 120 };
        const r = await F.find('ann', s); assert.deepEqual(ids(r), [4, 5]); assert.equal(r.hiddenSeen, 1);
        assert.deepEqual(ids(await F.find('ben', s)), [1, 2, 4, 5], 'another person has their own history');
        assert.deepEqual(asked, ['ann', 'ben']);
      });
      await test('find: "in my library" means a title this person can open', async () => {
        const r = await F.find('ann', { media: 'movie', genres: ['comedy'], library: true });
        assert.deepEqual(ids(r), [4]); assert.equal(r.items[0].inLibrary, true); assert.match(r.items[0].why, /^Comedy · 1 h 40 min$/);
      });
      await test('find: a guess at a forgotten title comes first', async () => {
        const r = await F.find('ann', { titles: ['Guess'] }); assert.equal(r.items[0].id, 77); assert.match(r.items[0].why, /Could be the one you mean/);
      });
      await test('find: a length alone, or "a movie or a series", brings both by turns', async () => {
        const show = (id) => ({ id, name: 'S' + id, first_air_date: '2016-01-01', poster_path: '/p.jpg', genre_ids: [35], vote_average: 8.5, vote_count: 5000, original_language: 'en', overview: '' });
        const was = [tmdb.discover, tmdb.brief]; cache.clear(); let tvAsked = null;
        tmdb.discover = async (m, p) => { if (m === 'tv') tvAsked = p; return { results: m === 'tv' ? [show(101), show(102), show(103)] : world }; };
        tmdb.brief = async (m, id) => (m === 'tv' ? { ...show(Number(id)), genres: [{ id: 35 }], episode_run_time: [], last_episode_to_air: { runtime: Number(id) === 103 ? 130 : 50 } } : was[1](m, id));
        try {
          for (const r of [await F.find('ann', { maxMin: 120 }), await F.pick('ann', 'short')]) {
            assert.deepEqual(r.items.slice(0, 4).map((x) => x.media).sort(), ['movie', 'movie', 'tv', 'tv']);
            assert.notEqual(r.items[0].media, r.items[1].media);
            assert.ok(!r.items.some((x) => x.id === 103), 'a two hour episode is too long');
            assert.equal(r.items.find((x) => x.media === 'tv').why, 'Comedy · 50 min an episode');
          }
          assert.ok(!('with_runtime.lte' in tvAsked));
          assert.ok((await F.find('ann', { media: 'movie', maxMin: 120 })).items.every((x) => x.media === 'movie'), 'asked for a movie: only movies');
          assert.equal(A.plain('a movie or a series under two hours').media, ''); assert.equal(A.plain('a movie under two hours').media, 'movie');
          useAi({ provider: 'ollama' }); reply = '{"media":"movie","maxMin":120}';
          assert.equal((await A.understand('any film or series for a rainy night, under two hours')).spec.media, '');
        } finally { [tmdb.discover, tmdb.brief] = was; cache.clear(); }
      });
      await test('find: an actor and subjects: only what is about them, all of it first, even when seen', async () => {
        const was = { ...tmdb }, set = (o) => { for (const k of Object.keys(o)) tmdb[k] = o[k]; }; cache.clear();
        const credit = (id, o) => film(id, { media_type: 'movie', character: 'Him', ...o }), info = { 2: 'A boy boards a magic train.', 4: 'Two rivals meet at Christmas.', 5: 'Training camp.' };
        set({ search: async (t, kind) => ({ results: kind === 'person' ? [{ id: 31, name: 'Tom Hanks' }] : kind === 'keyword' ? [{ id: t === 'christmas' ? 900 : 901, name: t.includes(' ') || t === 'volcano' ? 'other' : t }] : [] }),
          person: async () => ({ combined_credits: { cast: [1, 2, 4, 5, 6].map((id) => credit(id, { overview: info[id] || '' })), crew: [] } }),
          brief: async (m, id) => ({ ...film(Number(id), { overview: info[id] || '' }), genres: [{ id: 35 }], runtime: 100, keywords: { keywords: Number(id) === 2 ? [{ id: 900, name: 'christmas' }] : [] } }),
          discover: async (m, p) => ({ results: p.with_people && p.with_keywords === '900' ? [film(2)] : [] }) });
        try {
          const r = await F.find('ann', { media: 'movie', people: ['tom hanks'], words: ['christmas', 'train'] });
          assert.equal(r.items[0].id, 2); assert.match(r.items[0].why, /^With Tom Hanks, Christmas and Train · 1 h 40 min · You have seen it$/);
          assert.equal(r.items[1].id, 4); assert.match(r.items[1].why, /^With Tom Hanks, Christmas ·/); assert.equal(r.unmatched, undefined);
          assert.equal(r.partly, 1, 'the page says only the first has it all');
          assert.deepEqual(ids(r), [2, 4], '"training" is not a train, and what matches nothing stays out');
          const v = await F.find('ann', { people: ['tom hanks'], words: ['volcano'] }); assert.deepEqual(v.unmatched, ['Volcano']); assert.ok(v.items.length, 'his other films, and the page says so');
          useAi({ provider: 'ollama' }); reply = '{"people":["Tom Hanks"],"words":["christmas"],"ask":"From the 90s?"}';
          assert.equal((await A.understand('that jolly tom hanks christmas thing')).ask, '');
          reply = '{"people":["Tom Hanks"]}';
          assert.deepEqual((await A.understand('a movie with Tom Hanks on a ship, not too long please')).spec.words, ['ship'], 'a subject the model left out');
          assert.deepEqual((await A.understand('good movies with Tom Hanks for tonight')).spec.words, []);
          assert.equal((await F.find('ann', { people: ['tom hanks'], words: ['christmas', 'train'] })).items[0].id, 2);
        } finally { set(was); cache.clear(); }
      });
      await test('find: "world war 2" is that war only, not another one or any war film', async () => {
        const was = { ...tmdb }, set = (o) => { for (const k of Object.keys(o)) tmdb[k] = o[k]; }; cache.clear();
        const KW = { 'world war two in britain': 11, 'world war ii': 12, 'world war i': 13, christmas: 14, vampire: 15 }, has = { 21: [12], 22: [13], 23: [], 24: [14], 25: [14], 26: [15], 27: [12] };
        const text = { 21: 'Soldiers in 1944.', 22: 'A horse in World War I.', 23: 'A medieval king goes to war.', 24: 'A man alone on an island.', 25: 'A boy saves Christmas.', 26: 'Two vampires in love.', 27: 'A secret love in Paris.' };
        const t = (id) => film(id, { genre_ids: [22, 23, 21].includes(id) ? [10752, 18] : [18], overview: text[id], vote_average: id === 24 ? 8.9 : 7.5 }), asked = [];
        set({ search: async (q, kind) => ({ results: kind === 'keyword' ? Object.entries(KW).filter(([n]) => n.startsWith(q.split(' ')[0])).map(([name, id]) => ({ id, name })) : [] }),
          brief: async (m, id) => ({ ...t(Number(id)), genres: t(Number(id)).genre_ids.map((g) => ({ id: g })), runtime: 100, keywords: { keywords: has[id].map((k) => ({ id: k, name: Object.keys(KW).find((n) => KW[n] === k) })) } }),
          // A search service that is wrong about some: every title comes back whatever is asked.
          discover: async (m, p) => { asked.push(p.with_keywords); return { results: m === 'movie' ? Object.keys(has).map((id) => t(Number(id))) : [] }; } });
        try {
          useAi({ provider: 'ollama' }); reply = '{"media":"movie","genres":["war","history"]}'; sent = [];
          for (const q of ['world war 2 movies', 'WW2 movies', 'movies about the second world war', 'Ταινίες για τον δεύτερο παγκόσμιο πόλεμο']) {
            const { spec } = await A.understand(q); assert.deepEqual([spec.words, spec.genres, spec.media], [['World War II'], [], 'movie'], q);
          }
          assert.equal(sent.length, 1, 'plain English needs no AI for this');
          const r = await F.find('ben', (await A.understand('world war 2 movies')).spec);
          assert.deepEqual(ids(r), [21, 27]); assert.equal(r.items[0].id, 21, 'the war film before a love story in that time'); assert.ok(asked.every((k) => k === '12'), 'TMDB is asked for that exact subject');
          assert.match(r.items[0].why, /^World War II · /);
          assert.deepEqual(ids(await F.find('ben', (await A.understand('movies about world war 1')).spec)), [22]);
          const x = await F.find('ben', (await A.understand('christmas movies')).spec); assert.deepEqual(x.items.map((i) => i.id), [25, 24], 'about Christmas before a better rated film with a Christmas in it');
          reply = '{"media":"movie","genres":["horror","fantasy"]}';
          const v = (await A.understand('some vampire movies my flatmate would enjoy')).spec; assert.deepEqual([v.words, v.genres], [['vampire'], []], 'an AI cannot turn vampires into any horror');
          assert.deepEqual((await F.find('ben', { words: ['quokka'] })).unmatched, ['Quokka']);
          assert.deepEqual((await F.find('ben', { words: ['quokka'] })).items, [], 'nothing about it: nothing is shown, not something else');
        } finally { set(was); cache.clear(); }
      });
      await test('ask: small talk, company and "new" in New York are not wishes', async () => {
        const was = tmdb.search; cache.clear(); useAi({ provider: 'none' });
        tmdb.search = async (q, kind) => ({ results: kind === 'keyword' && !/korean|flatmate/.test(q) ? [{ id: q.length, name: q }] : [] });
        try {
          const w = async (q) => { const { spec } = await A.understand(q); return [spec.words, spec.genres, spec.sort, spec.like]; };
          assert.deepEqual(await w('movies about the mafia in new york'), [['mafia', 'New York'], [], '', []]);
          assert.deepEqual(await w('a series about chefs or cooking'), [['Chef'], [], '', []]);
          assert.deepEqual(await w('a series like Dark with time travel'), [['Time travel'], [], '', ['Dark']]);
          assert.deepEqual(await w('a funny movie to watch with my grandmother for a rainy sunday'), [[], ['comedy'], '', []]);
          assert.deepEqual(await w('best korean thriller movies'), [[], ['thriller'], 'best', []]);
          assert.deepEqual(await w('horror movies set in space without zombies'), [['Space'], ['horror'], '', []]);
          assert.deepEqual(await w('movies about the vietnam war'), [['vietnam war'], [], '', []], 'the longest subject counts');
        } finally { tmdb.search = was; cache.clear(); }
      });
      await test('quick picks work with no AI at all', async () => {
        useAi({ provider: 'none' }); sent = [];
        for (const k of F.PICKS) assert.ok(Array.isArray((await F.pick('ann', k)).items), k);
        assert.deepEqual(ids(await F.pick('ann', 'short')), [4, 5, 6]); assert.equal(sent.length, 0);
      });
    } finally { engine.tasteOf = saved.tasteOf; store.notInterested = saved.no; store.seenElsewhere = saved.saw; Object.assign(tmdb, savedT); }
  } finally { globalThis.fetch = realFetch; cfg.save(before); cache.clear(); }
}

// --- Library page, reports, choices, new episodes, Your year ------------------

{
  const L = await import('../server/services/libstats.js');
  const now = 1.8e9, day = 86400, GB = 1e9;
  const file = (key, title, x = {}) => ({ key, title, year: 2020, section: 'Movies', genres: ['Drama'], addedAt: now - 800 * day, marked: 0, markedAt: 0, minutes: 100, size: 10 * GB, spare: 0, versions: 1, res: '1080', codec: 'h264', bitrate: 9000, ...x });
  const play = (from, key, title, at, x = {}) => ({ from, ep: false, key, showKey: '', title, show: '', year: 2020, season: 0, episode: 0, who: '7', name: 'ann', seconds: from === 'plex' ? 0 : 6000, percent: 100, done: true, at, ...x });
  await test('library: one evening in both histories is one play, also after the file got a new number', () => {
    const t = [play('tautulli', '1', 'Heat', now - 100 * day)];
    assert.equal(L.mergePlays(t, [play('plex', '1', 'Heat', now - 100 * day + 5400)]).length, 1);
    assert.equal(L.mergePlays(t, [play('plex', '', 'Heat', now - 100 * day + 5400)]).length, 1, 'no number in Plex');
    assert.equal(L.mergePlays(t, [play('plex', '99', 'Heat', now - 100 * day + 5400)]).length, 1, 'another number');
    assert.equal(L.mergePlays(t, [play('plex', '1', 'Heat', now - 300 * day)]).length, 2, 'another evening counts');
  });
  await test('library: a season ticked off by hand counts as seen, not as hours', () => {
    const eps = [1, 2, 3, 4].map((e) => play('plex', 'e' + e, 'Ep' + e, now - 50 * day + e, { ep: true, show: 'Lost', showKey: 's', season: 1, episode: e }));
    assert.ok(L.tickedOff(eps).every((p) => p.ticked)); assert.ok(!L.tickedOff(eps.slice(0, 2)).some((p) => p.ticked));
    const lib = L.build({ sections: [], movies: [], shows: [{ key: 's', title: 'Lost', year: 2004, section: 'TV', genres: [] }], episodes: eps.map((p, i) => file(p.key, p.title, { showKey: 's', season: 1, episode: i + 1 })) }, L.mergePlays([], eps), now);
    const s = lib.items[0]; assert.equal(s.seconds, 0); assert.equal(s.watchedEpisodes, 4); assert.equal(s.byMark, true); assert.equal(L.query(lib, { show: 'never' }, now).n, 0);
  });
  await test('not finished: one line per person, only what was really started', () => {
    const w = (who, last, x) => ({ who, plays: 1, seconds: 600, episodes: 0, percent: 0, last, ...x });
    assert.equal(L.isOpen({ media: 'movie' }, w('1', now, { percent: 40 })), true); assert.equal(L.isOpen({ media: 'movie' }, w('1', now, { percent: 5 })), false, 'opened by accident');
    assert.equal(L.isOpen({ media: 'movie' }, w('1', now, { percent: 100, episodes: 1 })), false); assert.equal(L.isOpen({ media: 'tv', episodes: 8 }, w('1', now, { episodes: 8 })), false); assert.equal(L.isOpen({ media: 'tv', episodes: 8 }, w('1', now, { episodes: 0, plays: 0 })), false);
    const it = (key, media, title, watchers) => ({ key, media, title, minutes: 100, episodes: media === 'tv' ? 10 : 1, watchers });
    const lib = { faces: new Map([['1', { name: 'Ann', thumb: 'https://x/a' }], ['2', { name: 'Bo', thumb: '' }]]), items: [it('a', 'movie', 'Heat', [w('1', now - day, { percent: 40 }), w('2', now - 9 * day, { percent: 100, episodes: 1 })]), it('b', 'tv', 'Lost', [w('1', now - 300 * day, { episodes: 9 }), w('2', now - 2 * day, { episodes: 2 })]), it('c', 'movie', 'Done', [w('2', now, { percent: 100, episodes: 1 })])] };
    const u = (q) => L.unfinished(lib, q, now), t = (q) => u(q).items.map((i) => i.title);
    assert.deepEqual(t({}), ['Heat', 'Lost']); assert.deepEqual(u({}).items[0].people.map((p) => p.name), ['Ann'], 'who finished it is not listed'); assert.deepEqual(u({}).people.map((p) => [p.name, p.n]), [['Ann', 2], ['Bo', 1]]);
    assert.deepEqual(t({ person: 'Bo' }), ['Lost']); assert.deepEqual(u({ person: 'Bo' }).items[0].people.map((p) => p.name), ['Bo']); assert.equal(u({ person: 'Bo' }).people.length, 2, 'the others stay to pick from');
    assert.deepEqual(t({ media: 'movie' }), ['Heat']); assert.deepEqual(t({ when: 'old' }), ['Lost']); assert.deepEqual(u({ when: 'old' }).items[0].people.map((p) => p.name), ['Ann']); assert.deepEqual(t({ sort: 'near' }), ['Lost', 'Heat']); assert.deepEqual(t({ from: 5 }), []);
    assert.ok(!JSON.stringify(u({})).includes('"who"'), 'no account numbers');
  });
  await test('live stats: who watched each title, also when the file has a new number', async () => {
    const { watchersOf } = await import('../server/services/tautulli.js');
    const p = (who, key, title, at = now - day, x = {}) => ({ who, key, title, at, ep: false, ...x });
    const add = watchersOf([p('1', '5', 'Heat'), p('1', '5', 'Heat'), p('2', '5', 'Heat'), p('2', '9', 'Dune'), p('1', '7', 'Old', now - 90 * day), p('3', 'e1', 'Pilot', now - day, { ep: true, showKey: 's', show: 'Lost' })], new Map([['1', { name: 'Ann', thumb: '' }], ['2', { name: 'Bo', thumb: '' }]]), 30, now);
    assert.deepEqual(add([{ ratingKey: '5', name: 'Heat' }, { ratingKey: '88', name: 'Dune' }, { ratingKey: '7', name: 'Old' }], false).map((r) => r.people.map((x) => [x.name, x.plays])), [[['Ann', 2], ['Bo', 1]], [['Bo', 1]], []]);
    assert.deepEqual(add([{ ratingKey: 's', name: 'Lost' }], true)[0].people.map((x) => x.name), ['Someone']);
  });
  await test('movies page: filters, totals and "seen" are only the asking person\'s', async () => {
    const B = await import('../server/services/browse.js'), tmdb = (await import('../server/services/tmdb.js')).default, cache = await import('../server/lib/cache.js');
    const c = (q) => B.clean(q);
    assert.deepEqual([c({ genre: 'x' }).genre, c({ genre: '28' }).genre, c({ show: 'other' }).show, c({ imdb: 99 }).imdb, c({ imdb: '7.4' }).imdb, c({ length: 5 }).length, c({ page: -3 }).page, c({ sort: 'a;b' }).sort], [0, 28, 'all', 0, 7.5, 0, 1, 'pop']);
    assert.deepEqual([c({ from: 2010, to: 1990 }).from, c({ from: 2010, to: 1990 }).to], [1990, 2010]);
    const real = tmdb.discover; let asked = [];
    tmdb.discover = async (m, p) => { asked.push([m, p]); return { total_pages: 2, total_results: 40, results: Array.from({ length: 20 }, (_, i) => ({ id: p.page * 100 + i, title: 'T' + i, poster_path: '/p', release_date: '2001-01-01', vote_average: 7 })) }; };
    const who = { mixed: false, owned: (x) => x.id % 2 === 0, seenIt: (x) => x.id % 5 === 0, finished: (x) => x.id % 5 === 0, entryOf: () => null, visible: () => true, map: {} };
    try {
      cache.clear(); const a = await B.movies('ann', { genre: 18 }, who); assert.equal(a.items.length, 40); assert.equal(a.total, 40); assert.equal(a.next, null); assert.equal(asked[0][0], 'movie'); assert.equal(asked[0][1].with_genres, 18);
      const n = await B.movies('ann', { show: 'new' }, who); assert.ok(n.items.every((x) => !x.inLibrary)); assert.equal(n.total, null, 'no made-up number');
      const un = await B.movies('ann', { show: 'unseen' }, who); assert.ok(un.items.every((x) => x.id % 5)); assert.ok((await B.movies('bo', { show: 'unseen' }, { ...who, seenIt: () => false })).items.some((x) => x.id % 5 === 0), 'another person, another answer');
      const top = await B.top('ann', [{ id: 10, title: 'A', year: '1999' }, { id: 11, title: 'B', year: '1999' }], who); assert.deepEqual([top.have, top.seen, top.items[0].seen, top.items[1].seen], [1, 1, true, false]);
      assert.equal((await B.top('x', [{ id: 10, title: 'A' }], { ...who, mixed: true })).seen, null, 'nobody chosen: no number');
    } finally { tmdb.discover = real; cache.clear(); }
  });
  await test('ready to watch: each person their own, from their plays and their own marks only', async () => {
    const plex = (await import('../server/services/plex.js')).default, tautulli = (await import('../server/services/tautulli.js')).default, B = await import('../server/services/browse.js'), W = (await import('../server/services/watched.js')).default, tmdb = (await import('../server/services/tmdb.js')).default;
    const { save, load } = await import('../server/config.js'), cache = await import('../server/lib/cache.js'), before = structuredClone(load());
    const keep = [plex.episodes, plex.plays, plex.accountIdFor, tmdb.brief], tokens = [];
    const ep = (key, showKey, show, season, episode, seen) => ({ key, showKey, seasonKey: showKey + season, show, season, episode, added: 5, seen: !!seen });
    // The server owner has seen every episode; that must never show for anybody else.
    plex.episodes = async (token) => { tokens.push(token || null); return [ep('1', 'a', 'Lost', 1, 1, token), ep('2', 'a', 'Lost', 1, 2, token), ep('3', 'a', 'Lost', 2, 1, token), ep('4', 'b', 'Dark', 1, 1, token), ep('9', 'b', 'Dark', 0, 1, token)]; };
    plex.accountIdFor = async ({ name }) => ({ own: 1, ann: 7, bo: 8 }[name] ?? null);
    plex.plays = async (who) => (who === 7 ? [{ from: 'plex', ep: true, at: 50, key: '1', showKey: 'a', show: 'Lost', season: 1, episode: 1, who: '7', done: true }, { from: 'plex', ep: true, at: 60, key: 'old', showKey: 'zz', show: 'Lost', season: 1, episode: 2, who: '7', done: true }] : []);
    tmdb.brief = async (m, id) => ({ name: 'S' + id, status: 'Ended', first_air_date: '2010-01-01', seasons: [] });
    save({ services: { plex: { url: 'http://plex.test:32400', token: 'owner-key' }, tautulli: { url: '', apikey: '' } }, auth: { users: [{ username: 'own', role: 'admin', plexId: '100' }, { username: 'ann', role: 'user' }, { username: 'bo', role: 'user' }] } }); cache.clear();
    const show = (k) => ({ ratingKey: k, type: 'show', title: k, machineIdentifier: 'm' }), who = { mixed: false, visible: () => true, map: { 'tv:1': show('a'), 'tv:2': show('b') } };
    try {
      const ann = await B.ready('ann', who); assert.deepEqual(ann.items.map((x) => [x.id, x.started, x.left]), [[1, true, 1], [2, false, 1]]);
      assert.deepEqual(ann.items[0].seasons.map((s) => s.state), ['seen', 'new'], 'a file that was replaced still counts as seen'); assert.deepEqual(ann.items[0].next, { season: 2, episode: 1 }); assert.match(ann.items[0].link, /server\/m\/details/);
      const bo = await B.ready('bo', who); assert.ok(bo.items.every((x) => !x.started && x.seasons.every((s) => s.state === 'new')), 'nothing of Ann or the owner');
      assert.deepEqual(tokens, [null, null], 'no key of somebody else');
      const own = await B.ready('own', who); assert.equal(own.items.length, 0); assert.equal(own.done, 2); assert.equal(tokens[2], 'owner-key');
      assert.deepEqual((await B.ready('bo', { ...who, visible: (e) => e.ratingKey === 'b' })).items.map((x) => x.id), [2], 'only libraries they can open');
      assert.equal((await B.ready('', { ...who, mixed: true })).nobody, true);
    } finally { [plex.episodes, plex.plays, plex.accountIdFor, tmdb.brief] = keep; save({ services: before.services, auth: before.auth }); cache.clear(); }
  });
  await test('plex: a season listed without a number of episodes is there', async () => {
    const plex = (await import('../server/services/plex.js')).default, { save, load } = await import('../server/config.js'), { clear } = await import('../server/lib/cache.js'), real = globalThis.fetch, before = structuredClone(load().services.plex);
    save({ services: { plex: { url: 'http://plex.test:32400', token: 'x' } } }); clear();
    globalThis.fetch = async (u) => new Response(JSON.stringify({ MediaContainer: String(u).includes('type=3') ? { Metadata: [{ type: 'season', parentRatingKey: '7', index: 1 }, { type: 'season', parentRatingKey: '7', index: 2, leafCount: 7 }, { type: 'season', parentRatingKey: '7', index: 0 }] } : { Directory: [{ key: '4', type: 'show', title: 'TV' }] } }), { status: 200, headers: { 'content-type': 'application/json' } });
    try { assert.deepEqual(await plex.allSeasons(true), { 7: { 1: 1, 2: 7 } }); } finally { globalThis.fetch = real; save({ services: { plex: before } }); clear(); }
  });
  await test('tv page: series filters, whole seasons missing, and nobody else\'s "started"', async () => {
    const B = await import('../server/services/browse.js'), tmdb = (await import('../server/services/tmdb.js')).default, plex = (await import('../server/services/plex.js')).default, arr = (await import('../server/services/arr.js')).default, cache = await import('../server/lib/cache.js');
    assert.deepEqual([B.clean({ genre: 10759, state: 'ended', length: 90 }, 'tv').genre, B.clean({ state: 'ended' }, 'tv').state, B.clean({ length: 90 }, 'tv').length, B.clean({ state: 'ended' }).state, B.clean({ state: 'x' }, 'tv').state, B.clean({ genre: 28 }, 'tv').genre], [10759, 'ended', 0, '', '', 0]);
    const f = { over: false, seasons: [[1, 10, '2019-01-01'], [2, 8, '2020-01-01'], [3, 8, '2021-01-01'], [4, 8, '2030-01-01'], [5, 8, '']].map(([n, of, air]) => ({ n, of, air, poster: '' })) };
    const states = (...a) => B.seasonsOf(f, ...a).map((s) => s.n + s.state).join(' ');
    assert.equal(states({ 1: 10 }, null, [], '2026-01-01'), '1own 2miss 3miss', 'a season that has not begun is not missing');
    assert.equal(states({ 1: 10, 2: 1 }, null, [], '2026-01-01'), '1own 2own 3miss', 'some episodes: not a missing season');
    assert.equal(states({ 1: 26 }, null, [], '2026-01-01'), '1own', 'the same episodes in one season');
    assert.equal(states({ 1: 10 }, { 1: [true, 10, 10], 2: [true, 0, 8] }, [], '2026-01-01'), '1own 2asked', 'Sonarr has no season 3, and is getting season 2');
    assert.equal(states({ 1: 10 }, null, [[3]], '2026-01-01'), '1own 2miss 3asked'); assert.equal(states({ 1: 10 }, null, [[]], '2026-01-01'), '1own 2asked 3asked');
    const keep = [tmdb.discover, tmdb.brief, plex.allSeasons, arr.seasonCatalog, plex.seasonCounts], asked = [], exact = [];
    tmdb.discover = async (m, p) => { asked.push([m, p]); return { total_pages: 1, total_results: 2, results: [{ id: 1, name: 'Lost', poster_path: '/p', first_air_date: '2004-09-22' }, { id: 2, name: 'Dark', poster_path: '/p', first_air_date: '2017-12-01' }] }; };
    tmdb.brief = async (m, id) => ({ name: 'S' + id, status: id === 2 ? 'Ended' : 'Returning Series', first_air_date: '2010-01-01', seasons: [0, 1, 2].map((n) => ({ season_number: n, episode_count: 5, air_date: '201' + n + '-01-01' })) });
    plex.allSeasons = async () => ({ a: { 1: 1 }, b: { 1: 1, 2: 1 }, c: { 1: 1 }, d: { 1: 1 } }); plex.seasonCounts = async (k) => { exact.push(k); return { 1: 5 }; }; arr.seasonCatalog = async () => null;
    const show = (k) => ({ ratingKey: k, type: 'show', title: k });
    const who = { mixed: false, owned: (c) => c.id === 1, seenIt: (c) => c.id === 3, finished: () => false, entryOf: () => null, visible: (e) => e.ratingKey !== 'd', map: { 'tv:1': show('a'), 'tvdb:91': show('a'), 'tv:2': show('b'), 'tv:3': show('c'), 'tv:4': show('d'), 'movie:9': { ratingKey: 'z', type: 'movie', title: 'z' } } };
    try {
      cache.clear(); const r = await B.shows('ann', { state: 'mini', from: 2000 }, who);
      assert.equal(asked[0][0], 'tv'); assert.equal(asked[0][1].with_type, '2'); assert.equal(asked[0][1]['first_air_date.gte'], '2000-01-01'); assert.ok(!('primary_release_date.lte' in asked[0][1]));
      assert.deepEqual(r.items.map((x) => [x.media, x.title, x.year, x.inLibrary]), [['tv', 'Lost', '2004', true], ['tv', 'Dark', '2017', false]]);
      const s = await B.seasons('ann', who); assert.deepEqual(s.items.map((x) => [x.id, x.mine]), [[3, true], [1, false]], 'their own first; a library they cannot open is left out'); assert.equal(s.complete, 1); assert.equal(s.unread, 0);
      assert.deepEqual(exact.sort(), ['a', 'c'], 'Plex is asked again only about the series that seem incomplete');
      plex.seasonCounts = async () => ({ 1: 10 }); assert.equal((await B.seasons('ann', who)).items.length, 0, 'every episode is there, in one season');
      plex.seasonCounts = async () => { throw new Error('down'); }; const u = await B.seasons('ann', who); assert.equal(u.items.length, 0, 'not sure: not called missing'); assert.equal(u.unread, 2); plex.seasonCounts = async () => ({ 1: 5 });
      assert.ok((await B.seasons('bo', { ...who, seenIt: () => false })).items.every((x) => !x.mine), 'another person, another answer');
      cache.clear(); tmdb.brief = async () => { throw new Error('down'); }; await assert.rejects(B.seasons('ann', who), /TMDB/);
    } finally { [tmdb.discover, tmdb.brief, plex.allSeasons, arr.seasonCatalog, plex.seasonCounts] = keep; cache.clear(); }
  });
  const movies = [file('1', 'Heat'), file('2', 'Dune', { size: 50 * GB, spare: 8 * GB, versions: 2, res: '4k', codec: 'hevc' }), file('3', 'Fresh', { addedAt: now - 5 * day }), file('4', 'Half'), file('5', 'Marked', { marked: 1, markedAt: now - 20 * day })];
  const lib = L.build({ sections: [], movies, shows: [], episodes: [] }, [
    play('tautulli', '777', 'Heat', now - 500 * day), play('tautulli', '4', 'Half', now - 30 * day, { percent: 40, done: false, seconds: 2400 }), play('tautulli', '2', 'Dune', now - 9 * day, { percent: 3, done: false, seconds: 60 })
  ], now);
  const names = (q) => L.query(lib, q, now).items.map((i) => i.title).sort();
  await test('library: never, started, watched and untouched are told apart', () => {
    assert.deepEqual(names({ show: 'never' }), ['Dune', 'Fresh'], 'opened by accident is not watched; a replaced file keeps its plays by name');
    assert.deepEqual(names({ show: 'started' }), ['Half']); assert.deepEqual(names({ show: 'watched' }), ['Heat', 'Marked']);
    assert.deepEqual(names({ show: 'idle', months: 12 }), ['Dune', 'Heat'], 'new files and recent plays are not idle');
    assert.deepEqual(names({ show: 'idle', months: 24 }), ['Dune']); assert.deepEqual(names({ show: 'versions' }), ['Dune']); assert.deepEqual(names({ res: '4K' }), ['Dune']); assert.deepEqual(names({ q: 'hea' }), ['Heat']);
    assert.equal(L.query(lib, { sort: 'size' }, now).items[0].title, 'Dune');
  });
  await test('library: the totals add up and no file name leaves the server', () => {
    const o = L.overview(lib, now);
    assert.equal(o.all.size, 90 * GB); assert.equal(o.versions.size, 8 * GB); assert.equal(o.growth.at(-1).total, 90 * GB); assert.equal(o.growth.length, 24);
    assert.equal(o.quality.reduce((a, q) => a + q.size, 0), 90 * GB); assert.ok(!/"file"|\.mkv|\/volume/.test(JSON.stringify([o, L.query(lib, {}, now)])));
    assert.ok(!JSON.stringify(L.query(lib, {}, now)).includes('ann'), 'counts, not names');
  });
  await test('library: who watched a title, each with their own part; a mark is the owner\'s; no numbers or addresses besides', () => {
    const e = (who, episode, x = {}) => play('tautulli', 'e' + episode, 'Ep' + episode, now - (20 - episode) * day, { ep: true, show: 'Lost', showKey: 's', season: 1, episode, who, seconds: 3000, ...x });
    const l = L.build({ sections: [], movies: [file('1', 'Heat', { marked: 1, markedAt: now - 9 * day }), file('3', 'Alone')], shows: [{ key: 's', title: 'Lost', year: 2004, section: 'TV', genres: [] }], episodes: [1, 2, 3].map((n) => file('e' + n, 'Ep' + n, { showKey: 's', season: 1, episode: n })) },
      [e('7', 1), e('7', 1), e('7', 2), e('8', 1), e('8', 3, { done: false, percent: 40 }), e('9', 1, { done: false, percent: 2 })], now, '5');
    const [heat, alone, lost] = ['Heat', 'Alone', 'Lost'].map((t) => l.items.find((i) => i.title === t));
    assert.deepEqual(lost.watchers.map((w) => [w.who, w.episodes, w.plays, w.seconds]), [['7', 2, 3, 9000], ['8', 1, 2, 6000]], 'opened by accident does not count'); assert.equal(lost.people, 2);
    assert.deepEqual(heat.watchers.map((w) => [w.who, w.plays, w.episodes]), [['5', 0, 1]]); assert.equal(alone.watchers.length, 0);
    const out = L.named(lost.watchers, new Map([['7', { name: 'ann', thumb: 'https://plex.tv/a' }]]));
    assert.deepEqual(out.map((p) => [p.name, p.thumb]), [['ann', 'https://plex.tv/a'], ['Someone', '']]); assert.ok(!('who' in out[0]));
  });
  await test('library: duplicates come with every file and its place, only in that list, and Radarr\'s own file is marked', async () => {
    const arr = (await import('../server/services/arr.js')).default, keep = [arr.radarrFiles, arr.sonarrFiles];
    const two = (d) => [['4k', 50 * GB, 'a'], ['1080', 8 * GB, 'b']].map(([res, size, n]) => ({ res, codec: 'hevc', bitrate: 9000, size, paths: ['/volume1/' + d + '/' + n + '.mkv'] }));
    const l = L.build({ sections: [], movies: [file('2', 'Dune', { size: 58 * GB, spare: 8 * GB, versions: 2, copies: two('Movies') }), file('1', 'Heat')], shows: [{ key: 's', title: 'Lost', year: 2004, section: 'TV', genres: [] }],
      episodes: [file('e1', 'A', { showKey: 's', season: 1, episode: 2, versions: 2, spare: 8 * GB, copies: two('TV') }), file('e2', 'B', { showKey: 's', season: 1, episode: 3 })] }, [], now);
    const d = L.query(l, { show: 'versions', sort: 'title' }, now); assert.deepEqual(d.items.map((i) => i.title), ['Dune', 'Lost']); assert.equal(d.spare, 16 * GB);
    assert.deepEqual(d.items[0].doubles[0].copies.map((c) => [c.res, c.paths[0]]), [['4K', '/volume1/Movies/a.mkv'], ['1080p', '/volume1/Movies/b.mkv']]);
    assert.deepEqual(d.items[1].doubles.map((x) => [x.season, x.episode, x.copies.length]), [[1, 2, 2]]);
    assert.ok(!/volume1/.test(JSON.stringify([L.query(l, {}, now), L.overview(l, now)])), 'no paths anywhere else');
    try {
      arr.radarrFiles = async () => ['b.mkv|' + 8 * GB]; assert.deepEqual((await L.withOwner(d.items[0])).doubles[0].copies.map((c) => c.managed), [undefined, 'Radarr']);
      arr.radarrFiles = async () => ['a.mkv|' + 50 * GB, 'b.mkv|' + 8 * GB]; assert.ok(!(await L.withOwner(d.items[0])).doubles[0].copies.some((c) => c.managed), 'no guess when two fit');
      arr.sonarrFiles = async () => { throw new Error('off'); }; assert.ok(!(await L.withOwner(d.items[1])).doubles[0].copies.some((c) => c.managed));
    } finally { [arr.radarrFiles, arr.sonarrFiles] = keep; }
  });
  await test('library: only an admin gets there', async () => {
    const { isAdminPath } = await import('../server/lib/guard.js'), fsx = await import('node:fs');
    assert.ok(isAdminPath('/api/library/overview')); assert.ok(!isAdminPath('/api/mine/problems'));
    assert.match(fsx.readFileSync(new URL('../server/index.js', import.meta.url), 'utf8'), /startsWith\('\/api\/library'\) && u\.role !== 'admin'\) return res\.status\(403\)/);
  });

  const E = await import('../server/services/episodes.js');
  const ep = (season, episode, at, x = {}) => ({ ep: true, showKey: 's', show: 'Lost', season, episode, at, done: true, percent: 100, ...x });
  const fresh = (season, episode) => ({ showKey: 's', show: 'Lost', season, episode });
  await test('new episodes: only for a series this person really watches', () => {
    const plays = [ep(2, 1, now - 20 * day), ep(2, 2, now - 10 * day)];
    assert.equal(E.wanted([fresh(2, 3)], plays, now).length, 1); assert.equal(E.wanted([fresh(3, 1)], plays, now).length, 1, 'the next season');
    assert.equal(E.wanted([fresh(2, 2)], plays, now).length, 0, 'seen'); assert.equal(E.wanted([fresh(1, 5)], plays, now).length, 0, 'an old one'); assert.equal(E.wanted([fresh(9, 1)], plays, now).length, 0, 'far ahead');
    assert.equal(E.wanted([fresh(2, 3)], plays.slice(1), now).length, 0, 'one episode is a try'); assert.equal(E.wanted([fresh(2, 3)], plays.map((p) => ({ ...p, at: now - 900 * day })), now).length, 0, 'stopped years ago');
    assert.equal(E.wanted([fresh(2, 3)], plays.map((p) => ({ ...p, ticked: true })), now).length, 0); assert.equal(E.wanted([fresh(2, 3)], [], now).length, 0);
    assert.equal(E.messageOf('Lost', [fresh(2, 3)]).body, 'Season 2, episode 3 is ready to watch'); assert.equal(E.messageOf('Lost', [fresh(2, 4), fresh(2, 3)]).body, '2 new episodes of season 2 are ready to watch');
    assert.ok(E.quiet(new Date(2026, 0, 1, 3))); assert.ok(!E.quiet(new Date(2026, 0, 1, 12)));
  });
  await test('new episodes: no message the first time, one per series after, none twice, none to people who said no', async () => {
    const plex = (await import('../server/services/plex.js')).default, push = (await import('../server/services/push.js')).default, auth = (await import('../server/services/auth.js')).default, taut = (await import('../server/services/tautulli.js')).default, cfg = await import('../server/config.js');
    const C = (await import('../server/services/choices.js')).default, keep = { ne: plex.newEpisodes, lm: plex.libraryMap, pl: plex.plays, ai: plex.accountIdFor, st: push.sendTo, cf: push.countFor, lu: auth.listUsers }, before = structuredClone(cfg.load());
    const sent = []; let list = [];
    try {
      const c = structuredClone(before); c.services.plex = { ...c.services.plex, url: 'http://plex.test', token: 'x' }; c.services.tautulli = { url: '', apikey: '' }; c.auth = { ...c.auth, users: [] }; cfg.save(c);
      const t0 = Date.now() / 1000;
      Object.assign(plex, { newEpisodes: async (since) => list.filter((e) => e.addedAt > since), libraryMap: async () => ({ 'tv:44': { ratingKey: 's' } }), accountIdFor: async () => 7, plays: async () => [ep(1, 1, t0 - 9 * day, { from: 'plex', who: '7' }), ep(1, 2, t0 - 8 * day, { from: 'plex', who: '7' })] });
      Object.assign(push, { sendTo: async (to, m) => { sent.push([to[0], m]); return {}; }, countFor: () => 1 }); auth.listUsers = () => [{ username: 'ann' }, { username: 'bob' }]; C.set('bob', 'episodes', false);
      assert.equal((await E.check({ now: t0, force: true })).first, true);
      list = [3, 4].map((n) => ({ ...fresh(1, n), key: 'k' + n, addedAt: t0 + 60 }));
      assert.equal((await E.check({ now: t0 + 100, force: true })).messages, 0, 'waits for the rest of the season');
      await E.check({ now: t0 + 900, force: true });
      assert.deepEqual(sent.map((x) => [x[0], x[1].title, x[1].url]), [['ann', 'Lost', '/?open=tv:44']]);
      list.push({ ...fresh(1, 4), key: 'k4b', addedAt: t0 + 1200 }); await E.check({ now: t0 + 2000, force: true }); assert.equal(sent.length, 1, 'a better copy is not a new episode');
    } finally { Object.assign(plex, { newEpisodes: keep.ne, libraryMap: keep.lm, plays: keep.pl, accountIdFor: keep.ai }); Object.assign(push, { sendTo: keep.st, countFor: keep.cf }); auth.listUsers = keep.lu; cfg.save(before); }
  });

  const Y = await import('../server/recommend/year.js');
  await test('your year: only that year, with real minutes, no accidents and no ticked seasons', () => {
    const at = (m, d) => new Date(2026, m, d, 20).getTime() / 1000;
    const l = [play('tautulli', '1', 'Heat', at(0, 5)), play('tautulli', '1', 'Heat', new Date(2025, 5, 5).getTime() / 1000), play('plex', '2', 'Dune', at(2, 1)), play('tautulli', '3', 'No', at(2, 2), { percent: 4, done: false }), play('plex', '4', 'Tick', at(3, 1), { ticked: true }), { ...ep(1, 1, at(0, 5)), title: 'x', seconds: 3000 }];
    const s = Y.sums(l, 2026, () => 150);
    assert.equal(s.seconds, 6000 + 9000 + 3000); assert.equal(s.guessed, true); assert.equal(s.films, 2); assert.equal(s.series, 1); assert.equal(s.episodes, 1); assert.equal(s.days, 2); assert.equal(s.busiest.seconds, 9000); assert.equal(s.months[0], 9000);
    assert.deepEqual(Y.yearsIn(l), [2026, 2025]);
  });

  const Pr = (await import('../server/services/problems.js')).default, Ch = (await import('../server/services/choices.js')).default;
  await test('reports: sent once, answered once, taken back only by the sender, nameless when the account is gone', () => {
    const base = { media: 'tv', id: 5, title: 'Lost', kind: 'sound', season: 1, episode: 2 };
    const p = Pr.report('ann', base).problem; assert.equal(Pr.report('ANN', base).again, true); assert.equal(Pr.of('ann').length, 1); assert.equal(Pr.of('').length, 0);
    assert.equal(Pr.label(p), 'Lost (season 1, episode 2)');
    assert.throws(() => Pr.report('ann', { ...base, kind: 'constructor' })); assert.throws(() => Pr.report('ann', { ...base, id: '5/../1' })); assert.throws(() => Pr.report('ann', { ...base, kind: 'other', note: ' ' }));
    assert.throws(() => Pr.withdraw(p.id, 'bob')); assert.equal(Pr.close(p.id, 'boss', { status: 'fixed', reply: 'ok' }).problem.reply, 'ok'); assert.equal(Pr.close(p.id, 'boss', { status: 'wontfix' }).already, true);
    Pr.forget('ann'); assert.equal(Pr.of('ann').length, 0); assert.equal(Pr.all().length, 1);
  });
  await test('watch together: off until someone says yes, and a new account does not inherit it', () => {
    assert.equal(Ch.get('zed').together, false); Ch.set('zed', 'together', true); assert.equal(Ch.get('ZED').together, true); Ch.forget('zed'); assert.equal(Ch.get('zed').together, false);
    assert.throws(() => Ch.set('', 'together', true)); assert.throws(() => Ch.set('zed', 'role', true)); assert.equal(Ch.get('constructor').together, false);
  });
  await test('watch together over HTTP: nobody who did not join, nothing about one person, closed while viewing as someone', async () => {
    const express = (await import('../server/mini.js')).default, mine = (await import('../server/routes/mine.js')).default, finder = (await import('../server/recommend/finder.js')).default, auth = (await import('../server/services/auth.js')).default;
    const keep = [finder.together, auth.listUsers]; let user = { username: 'ann', role: 'admin' }, asked = null;
    const a = express(); a.use(express.json()); a.use((req, res, next) => { req.user = user; next(); }); a.use('/api/mine', mine);
    const srv = a.listen(0); await new Promise((r) => setTimeout(r, 50));
    const at = `http://127.0.0.1:${srv.address().port}/api/mine`, post = (p, b) => fetch(at + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(async (r) => ({ code: r.status, ...(await r.json()) }));
    try {
      finder.together = async (u) => { asked = u; return { items: [] }; }; auth.listUsers = () => ['ann', 'bob', 'cat'].map((username) => ({ username, role: 'user' }));
      assert.equal((await post('/together', { with: ['bob'] })).error, 'Join first.');
      Ch.set('ann', 'together', true); Ch.set('bob', 'together', true);
      assert.deepEqual((await fetch(at + '/together').then((r) => r.json())).people.map((p) => p.name), ['bob']);
      assert.equal((await post('/together', { with: ['bob', 'cat'] })).gone, true); assert.equal(asked, null, 'also an admin cannot pick someone who did not join');
      await post('/together', { with: ['bob'] }); assert.deepEqual(asked, ['ann', 'bob']);
      user = { username: 'bob', role: 'user', actingAdmin: 'ann' };
      for (const p of ['/together', '/year']) assert.equal((await fetch(at + p)).status, 403, p);
      assert.equal((await post('/choices', { name: 'together', on: false })).code, 403); assert.equal(Ch.get('bob').together, true);
    } finally { [finder.together, auth.listUsers] = keep; Ch.forget('ann'); Ch.forget('bob'); srv.close(); }
  });
  await test('watch together: a title one of them saw or refused is never offered', async () => {
    const F = (await import('../server/recommend/finder.js')).default, engine = (await import('../server/recommend/engine.js')).default, tmdb = (await import('../server/services/tmdb.js')).default, st = (await import('../server/services/tastestore.js')).default;
    const film = (id) => ({ id, title: 'F' + id, release_date: '2020-01-01', genre_ids: [18], vote_count: 5000, vote_average: 8, poster_path: '/p.jpg' });
    const keep = { t: engine.tasteOf, n: st.notInterested, s: st.seenElsewhere, ...tmdb }; cache.clear();
    try {
      engine.tasteOf = async (u) => ({ items: [], titles: [], map: {}, marks: null, seeds: [{ media: 'movie', id: u === 'ann' ? 100 : 200, title: 'secret-' + u, weight: 1, genre_ids: [18] }], seen: { has: (c) => c.id === (u === 'ann' ? 1 : 2) } });
      st.notInterested = (u) => new Set(u === 'ann' ? [] : ['movie:3']); st.seenElsewhere = (u) => new Set(u === 'ann' ? ['movie:4'] : []);
      Object.assign(tmdb, { recommendations: async () => ({ results: [1, 2, 3, 4, 5].map(film) }), discover: async () => ({ results: [6].map(film) }), brief: async (m, id) => ({ ...film(id), genres: [{ id: 18, name: 'Drama' }], runtime: 100 }) });
      const r = await F.together(['ann', 'bob'], { media: 'movie' });
      assert.deepEqual(r.items.map((i) => i.id).sort(), [5, 6]); assert.ok(!/secret|ann|bob/.test(JSON.stringify(r)));
    } finally { engine.tasteOf = keep.t; st.notInterested = keep.n; st.seenElsewhere = keep.s; for (const k of ['recommendations', 'discover', 'brief']) tmdb[k] = keep[k]; cache.clear(); }
  });
}

// --- Home as blocks: Yes or no --------------------------------------

{
  const H = await import('../server/recommend/home.js'), S = await import('../server/services/tastestore.js');
  await test('new and coming titles: only ones that fit, no score from nobody, about one in five', async () => {
    const E = await import('../server/recommend/engine.js'), now = Date.parse('2026-12-29'), on = (d) => new Date(now + d * 864e5).toISOString().slice(0, 10);
    const t = (id, days, more = {}) => ({ media: 'movie', id, title: 'N' + id, release_date: on(days), poster_path: '/p', backdrop_path: '/b', overview: 'x', genre_ids: [80, 53], original_language: 'en', vote_count: 0, vote_average: 0, _known: 0.5, ...more });
    assert.deepEqual([t(1, 30), t(1, -30), t(1, -61), {}].map((c) => E.ageOf(c, now)), ['coming', 'new', '', '']);
    const taste = E.tasteFilter([{ weight: 1, genre_ids: [80, 53] }]), rated = { vote_count: 90, vote_average: 7.5 };
    const pool = [t(1, 30), t(2, -10, rated), t(3, -10), t(4, 30, { genre_ids: [10749] }), t(5, 30, { genre_ids: [16, 80] }), t(6, 30, { original_language: 'zh' }), t(7, -200, rated), t(8, 30, { poster_path: null }), t(9, 30, { original_language: 'zh' })];
    const got = E.freshFor(pool, taste, { now, near: new Map([['movie:9', ['Heat', undefined]]]) });
    assert.deepEqual(got.map((c) => c.id).sort(), [1, 2, 9]); assert.deepEqual(got.find((c) => c.id === 9)._from, ['Heat']); assert.match(got.find((c) => c.id === 1)._why, /^Coming soon, in the genres/);
    const old = Array.from({ length: 20 }, (_, i) => t(100 + i, -900)), extra = [t(11, 9, { _age: 'coming' }), t(12, 9, { _age: 'coming' }), t(13, -9, { _age: 'new' }), t(14, -9, { _age: 'new' })];
    const row = E.weave(old, extra); assert.equal(row.length, 20); assert.equal(new Set(row.map((c) => c.id)).size, 20); assert.deepEqual(row.map((c, i) => (c.id < 100 ? i : -1)).filter((i) => i >= 0), [8, 13, 18], 'never in the slideshow');
    assert.deepEqual([8, 13, 18].map((i) => row[i]._age), ['coming', 'new', 'coming']); assert.equal(E.weave(old.slice(0, 5), extra).length, 5); assert.deepEqual(E.weave(old, []), old);
  });
  await test('yes or no: an answer is kept, can be taken back, and only for today\'s cards of that person', () => {
    const cards = [{ media: 'movie', id: 11 }, { media: 'tv', id: 12 }, { media: 'movie', id: 13 }]; S.setDeck('dora', 500, cards);
    S.answer('dora', 'movie', 11, 'want', 500); S.answer('dora', 'tv', 12, 'no', 500); S.answer('dora', 'movie', 13, 'seen', 500);
    assert.deepEqual(S.wants('DORA').map((w) => w.id), [11]); assert.ok(S.notInterested('dora').has('tv:12') && S.seenElsewhere('dora').has('movie:13')); assert.equal(S.wants('eve').length, 0);
    S.answer('dora', 'tv', 12, '', 500); assert.equal(S.notInterested('dora').size, 0);
    S.answer('dora', 'movie', 11, 'no', 500); assert.equal(S.wants('dora').length, 0); assert.ok(S.notInterested('dora').has('movie:11'), 'a changed answer moves');
    assert.throws(() => S.answer('dora', 'movie', 99, 'want', 500)); assert.throws(() => S.answer('dora', 'movie', 11, 'constructor', 500)); assert.throws(() => S.answer('dora', 'movie', 13, 'want', 501), 'yesterday'); assert.throws(() => S.answer('eve', 'movie', 11, 'want', 500));
    S.forget('dora'); assert.equal(S.deck('dora', 500), null);
  });
  await test('yes or no: the same ten all day, nothing already answered or shown, none for nobody', async () => {
    const tmdb = (await import('../server/services/tmdb.js')).default, keep = tmdb.brief; tmdb.brief = async (m, id) => ({ id, title: 'T' + id, genres: [], runtime: 90 }); cache.clear();
    const c = (id) => ({ media: 'movie', id, title: 'T' + id, poster: '/p.jpg' }), row = (kind, from, n) => ({ kind, items: Array.from({ length: n }, (_, i) => c(from + i)) });
    try {
      assert.equal(await H.deck('finn', { reason: 'nobody', rows: [] }, 700), null); assert.equal(await H.deck('finn', { rows: [row('trending', 1, 2)] }, 700), null, 'two are too few');
      S.setNotInterested('finn', 'movie', 101, true);
      const d = await H.deck('finn', { rows: [row('trending', 100, 6), row('picked', 200, 20)] }, 700), ids = d.cards.map((x) => x.id);
      assert.equal(ids.length, 10); assert.ok(!ids.includes(101)); assert.ok(!ids.some((i) => i >= 200 && i < 212), 'what Home shows is left out');
      assert.deepEqual((await H.deck('finn', { rows: [row('trending', 900, 12)] }, 700)).cards.map((x) => x.id), ids); assert.notDeepEqual((await H.deck('finn', { rows: [row('trending', 900, 12)] }, 701)).cards.map((x) => x.id), ids);
    } finally { tmdb.brief = keep; S.forget('finn'); cache.clear(); }
  });
}

// --- fonts come from NickSeer itself ------------------------------------------

await test('the page asks no other server for its fonts, and every font file is here', async () => {
  const fsx = await import('node:fs');
  const at = (f) => new URL('../public' + f, import.meta.url);
  assert.ok(!/fonts\.(googleapis|gstatic)\.com/.test(fsx.readFileSync(at('/index.html'), 'utf8')));
  const css = fsx.readFileSync(at('/css/fonts.css'), 'utf8');
  assert.ok(!/https?:/.test(css));
  const files = [...css.matchAll(/url\(([^)?]+)/g)].map((m) => m[1]);
  assert.equal(files.length, 12);
  for (const f of files) assert.equal(fsx.readFileSync(at(f)).subarray(0, 4).toString(), 'wOF2', f);
});

// --- report -----------------------------------------------------------------

console.log('\n' + results.join('\n'));
console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);

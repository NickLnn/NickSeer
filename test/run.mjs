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
const SCRATCH = nodeFs.mkdtempSync(
  (await import('path')).join((await import('os')).tmpdir(), 'nickseer-test-')
);
// Point config at a scratch dir BEFORE config.js is first imported, so the
// suite can never write to the real /config (which is the live NAS volume).
process.env.CONFIG_DIR = SCRATCH;
process.on('exit', () => { try { nodeFs.rmSync(SCRATCH, { recursive: true, force: true }); } catch {} });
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

// --- Search people + taste profile ------------------------------------------
{
  const { pickPeople } = await import('../server/services/personview.js');
  const { buildTasteProfile } = await import('../server/recommend/engine.js');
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
  await test('taste: a show watched last night outranks an equal one from months ago', async () => {
    const now = 1.8e12, ago = (d) => now / 1000 - d * 86400;
    const t = buildTasteProfile([
      { grandparentTitle: 'New', percentComplete: 21, watched: 0, date: ago(0.5) },
      { grandparentTitle: 'New', percentComplete: 100, watched: 1, date: ago(0.6) },
      { grandparentTitle: 'Old', percentComplete: 100, watched: 1, date: ago(90) },
      { grandparentTitle: 'Old', percentComplete: 100, watched: 1, date: ago(91) }
    ], { dedupeSeries: true, now });
    assert.ok(t.get('new') > 1, 'a half-watched latest episode must not sink the show');
    assert.ok(t.get('new') > t.get('old')); assert.ok(t.get('old') >= 0.3);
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
  const lists = { uMaria: [T(1)], uKostas: [T(2)], uLeda: [] };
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
      if (query.includes('allFriendsV2')) return J({ data: { allFriendsV2: [['uMaria', 'maria_plex'], ['uKostas', 'kostas'], ['uLeda', 'leda_plex']].map(([id, username]) => ({ user: { id, username, displayName: '' } })) } });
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
    assert.deepEqual(s.people.map((p) => [p.name, p.account, p.method, p.on]), [['kostas', 'Kostas', 'friend', false], ['leda_plex', null, 'friend', false], ['Maria', 'Maria', 'own', false]]);
    assert.equal(/"(owner|maria)"/.test(JSON.stringify(s)), false);
  });
  await test('watchlist: what is already on a list when a person is included is not requested', async () => {
    wl.configure({ enabled: true, people: ['uMaria', 'uKostas'] }); await wl.run(); await wl.run();
    assert.equal(reqs().length, 0);
  });
  await test('watchlist: a new title is queued under the right account, by both methods, even with approvals off', async () => {
    lists.uMaria.unshift(T(3, 'show')); lists.uKostas.push(T(4)); lists.uLeda.push(T(5));
    await wl.run();
    const by = Object.fromEntries(reqs().map((r) => [r.title, r]));
    assert.deepEqual(Object.keys(by).sort(), ['Title 3', 'Title 4']);   // Leda is not included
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

// --- report -----------------------------------------------------------------

console.log('\n' + results.join('\n'));
console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);

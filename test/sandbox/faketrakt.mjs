// A pretend trakt.tv, made from the definitions in github.com/trakt/trakt-api.
// It is as careless as the real one: it takes duplicates, a renewal key works
// once, and removing a title takes out every time it was watched.
export function fakeTrakt({ watched = { movies: [], shows: [] }, episodes = 3, pageSize = 250 } = {}) {
  const t = { log: [], down: false, expired: false, approve: true, deny: false, keys: new Map(), renewals: new Map(), codes: new Map(), history: [], made: 0, next: 5000, unknown: new Set() };
  const addTo = (type, tmdb, at) => { for (let i = 0; i < (type === 'movie' ? 1 : episodes); i++) t.history.push({ id: t.next++, type, tmdb, watched_at: at }); };
  watched.movies.forEach((id) => addTo('movie', id, '2024-01-01T00:00:00.000Z')); watched.shows.forEach((id) => addTo('show', id, '2024-01-01T00:00:00.000Z'));
  const json = (status, body, headers = {}) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers });
  const keys = () => { const n = ++t.made, a = `access-${n}`, r = `renew-${n}`; t.keys.set(a, true); t.renewals.set(r, true); return { access_token: a, token_type: 'bearer', expires_in: 604800, refresh_token: r, scope: 'public', created_at: 1 }; };
  const paged = (u, l) => { const p = Number(u.searchParams.get('page')) || 1, n = Math.min(pageSize, Number(u.searchParams.get('limit')) || 10); return json(200, l.slice((p - 1) * n, p * n), { 'x-pagination-page-count': String(Math.max(1, Math.ceil(l.length / n))) }); };
  t.fetch = async (url, o = {}) => {
    const u = new URL(url), body = o.body ? JSON.parse(o.body) : null, path = u.pathname;
    t.log.push({ path, body, key: o.headers?.Authorization || '' });
    if (t.down) throw new TypeError('fetch failed');
    if (u.hostname === 'auth.trakt.tv') {
      if (body.client_id !== 'good-id') return json(403);
      if (path === '/oauth/device/code') { const c = 'dev' + t.codes.size; t.codes.set(c, true); return json(200, { device_code: c, user_code: 'K7QM2XPA', verification_url: 'https://auth.trakt.tv/activate', expires_in: 600, interval: t.interval ?? 1 }); }
      if (path === '/oauth/device/token') return !t.codes.has(body.code) ? json(404) : t.deny ? json(418) : t.approve ? json(200, keys()) : json(400);
      if (path === '/oauth/token') { if (!t.renewals.delete(body.refresh_token)) return json(400, { error: 'invalid_grant' }); return json(200, keys()); }
      if (path === '/oauth/revoke') { t.keys.delete(body.token); return json(200, {}); }
    }
    if (o.headers['trakt-api-key'] !== 'good-id' || o.headers['trakt-api-version'] !== '2') return json(403);
    if (path === '/movies/trending') return json(200, []);
    if (!t.keys.has((o.headers.Authorization || '').slice(7))) return json(401);
    const of = (type) => [...new Set(t.history.filter((h) => h.type === type).map((h) => h.tmdb))];
    if (path === '/users/settings') return json(200, { user: { username: 'anna_films', vip: false }, limits: {} });
    if (path === '/sync/watched/movies') return paged(u, of('movie').map((id) => ({ plays: 1, movie: { title: 'x', ids: { trakt: id + 1e6, tmdb: id } } })));
    if (path === '/sync/watched/shows') return paged(u, of('show').map((id) => ({ plays: 3, show: { title: 'x', ids: { trakt: id + 1e6, tmdb: id } } })));
    let m = /^\/search\/tmdb\/(\d+)$/.exec(path); if (m) { const ty = u.searchParams.get('type'); return json(200, [{ type: ty, score: 1, [ty]: { ids: { trakt: Number(m[1]) + 1e6, tmdb: Number(m[1]) } } }]); }
    m = /^\/sync\/history\/(movies|shows)\/(\d+)$/.exec(path); if (m) return paged(u, t.history.filter((h) => h.type === (m[1] === 'movies' ? 'movie' : 'show') && h.tmdb === m[2] - 1e6).map(({ id, watched_at, type }) => ({ id, watched_at, action: 'watch', type })));
    if (path === '/sync/history') { const a = { movies: 0, episodes: 0 }; for (const [l, ty, n] of [['movies', 'movie', 'movies'], ['shows', 'show', 'episodes']]) for (const x of body[l] || []) if (!t.unknown.has(x.ids.tmdb)) { addTo(ty, x.ids.tmdb, x.watched_at); a[n] += ty === 'movie' ? 1 : episodes; } return json(201, { added: a, updated: { movies: 0, episodes: 0 }, not_found: {} }); }
    if (path === '/sync/history/remove') { const gone = new Set(body.ids || []), by = new Set([...(body.movies || []), ...(body.shows || [])].map((x) => x.ids.tmdb)); t.history = t.history.filter((h) => !gone.has(h.id) && !by.has(h.tmdb)); return json(200, { deleted: {}, not_found: {} }); }
    return json(404);
  };
  return t;
}

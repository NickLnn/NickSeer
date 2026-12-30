// personview.js — turns TMDB's raw person record into what the person sheet shows.
// Pure (no I/O) so it can be tested against real records without the server.
//
// The old route sorted every acting credit by TMDB "popularity". For almost any
// working actor that puts talk shows first: The Graham Norton Show, The Tonight
// Show and friends are on air every week, so they are permanently "popular",
// and a single guest spot counted the same as a lead role. Reported by Nick
// 2026-11-13 (Richard Madden: El Hormiguero, Graham Norton, Actors on Actors).
//
// What counts as "known for" now:
//   * not an appearance as themselves (character "Self", "Himself", "Self - Guest"…)
//   * not a Talk or News programme
//   * weighted by how many people rated the title, how well, how high the
//     person is billed (films) and how many episodes they were in (series)

const TALK = 10767, NEWS = 10763;
const SELF_RE = /(^|[\s(\-/])(self|himself|herself|themselves|themself)([\s)\-/,]|$)|archive footage|uncredited/i;
const CREW_KEEP = ['Director', 'Writer', 'Screenplay', 'Producer', 'Executive Producer', 'Creator', 'Story', 'Novel', 'Original Music Composer', 'Director of Photography'];

// Directing comes first in the text under a title and counts most in "known
// for": Spielberg is known for Jaws before the films he only produced.
const JOB_ORDER = ['Director', 'Creator', 'Writer', 'Screenplay', 'Story', 'Novel', 'Original Music Composer', 'Director of Photography', 'Producer', 'Executive Producer'];
const jobWeight = (jobs) => Math.max(...jobs.map((j) => (j === 'Executive Producer' ? 0.4 : j === 'Producer' ? 0.6 : j === 'Story' || j === 'Novel' ? 0.9 : 1)));

const yearOf = (c) => String(c.release_date || c.first_air_date || '').slice(0, 4);
const dateOf = (c) => String(c.release_date || c.first_air_date || '');

function isAppearance(c) {
  // A host is known for their own show: 20+ episodes is a job, not a guest spot.
  if (c.media_type === 'tv' && (c.episode_count || 0) >= 20) return false;
  const g = c.genre_ids || [];
  if (g.includes(TALK) || g.includes(NEWS)) return true;
  return SELF_RE.test(c.character || '');
}

function score(c) {
  const votes = Math.log10(1 + (c.vote_count || 0));           // 0 … ~4.5
  const quality = c.vote_average || 5;
  let weight = 1;
  if (c.media_type === 'tv') {
    const eps = c.episode_count || 0;
    weight = eps >= 10 ? 1 : eps >= 4 ? 0.8 : eps >= 2 ? 0.45 : 0.2;   // a one-episode guest spot barely counts
  } else if (typeof c.order === 'number') {
    weight = c.order <= 2 ? 1 : c.order <= 5 ? 0.8 : c.order <= 10 ? 0.55 : 0.35;   // billing position
  }
  return votes * quality * weight;
}

// People worth showing in search results. TMDB matches any part of any name, so
// "war" or "batman" returns pages of unknown namesakes; keep people with a photo
// who are actually known for something. TMDB also matches other spellings
// ("The Rock", "Λάνθιμος"), which the name itself cannot confirm: those are
// trusted only near the top of TMDB's own ranking.
const fold = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export function pickPeople(results, query, { img = (x) => x, limit = 12 } = {}) {
  const q = fold(query);
  if (q.length < 2) return [];
  const words = q.split(' ');
  return (results || []).map((p, i) => {
    const name = fold(p.name);
    const parts = name.split(' ');
    return { p, exact: name === q, named: words.every((w) => parts.some((n) => n.startsWith(w))), rank: i };
  }).filter(({ p, exact, named, rank }) => {
    if (p.adult || !p.profile_path) return false;
    const pop = p.popularity || 0;
    const votes = (p.known_for || []).reduce((a, k) => a + (k.vote_count || 0), 0);
    if (exact) return votes > 0;
    return votes >= 1000 && (named ? pop >= 0.8 : rank < 3 && pop >= 2);
  }).sort((a, b) => (b.exact - a.exact) || ((b.p.popularity || 0) - (a.p.popularity || 0)))
    .slice(0, limit)
    .map(({ p }) => ({
      id: p.id, name: p.name, department: p.known_for_department || '', photo: img(p.profile_path, 'w342'),
      knownFor: (p.known_for || []).map((k) => k.title || k.name).filter(Boolean).slice(0, 2)
    }));
}

// Directors of one series from TMDB's aggregate_credits (its plain credits only
// name the regular crew): how many episodes each made, most first.
export function seriesDirectors(aggregate) {
  return (aggregate?.crew || []).map((c) => ({
    id: c.id, name: c.name, profile_path: c.profile_path || null,
    episodes: (c.jobs || []).filter((j) => j.job === 'Director').reduce((n, j) => n + (j.episode_count || 0), 0)
  })).filter((c) => c.episodes > 0).sort((a, b) => b.episodes - a.episodes);
}

// The "Director" row under the cast. A film: everyone credited as Director.
// A series: its creators, then the people who directed most of the episodes.
export function pickMakers(d, media, { img = (x) => x } = {}) {
  const out = new Map();
  const add = (c, character) => {
    const prev = out.get(c.id);
    if (prev) { if (character !== prev.character) prev.character += ', ' + character.toLowerCase(); }
    else out.set(c.id, { id: c.id, name: c.name, character, photo: img(c.profile_path, 'w185') });
  };
  if (media === 'tv') {
    (d.created_by || []).slice(0, 4).forEach((c) => add(c, 'Creator'));
    (d.series_directors || []).slice(0, 4).forEach((c) => add(c, `${c.episodes} episode${c.episodes === 1 ? '' : 's'}`));
  } else {
    (d.credits?.crew || []).filter((c) => c.job === 'Director').slice(0, 16).forEach((c) => add(c, 'Director'));
  }
  return [...out.values()];
}

export function buildPersonView(p, { isOwned = () => false, img = (x) => x, today = new Date().toISOString().slice(0, 10) } = {}) {
  const shape = (c, extra = {}) => {
    const media = c.media_type === 'tv' ? 'tv' : 'movie';
    return {
      id: c.id, media, title: c.title || c.name || '', year: yearOf(c), date: dateOf(c),
      poster: img(c.poster_path), backdrop: img(c.backdrop_path, 'w1280'),
      rating: c.vote_average || 0, popularity: c.popularity || 0,
      owned: isOwned(media + ':' + String(c.id)), ...extra
    };
  };

  // ---- acting, one entry per title (a series can list several roles) -------
  const cast = new Map();
  for (const c of (p.combined_credits?.cast || [])) {
    if (c.adult) continue;
    const key = (c.media_type === 'tv' ? 'tv' : 'movie') + ':' + c.id;
    const prev = cast.get(key);
    const entry = { raw: c, appearance: isAppearance(c), score: score(c), episodes: c.episode_count || 0 };
    // Keep the most substantial role for the title.
    if (!prev || (prev.appearance && !entry.appearance) || (prev.appearance === entry.appearance && entry.score > prev.score)) {
      if (prev) entry.episodes = Math.max(entry.episodes, prev.episodes);
      cast.set(key, entry);
    }
  }
  const acting = [...cast.values()];
  const roles = acting.filter((e) => !e.appearance);
  const item = (e) => shape(e.raw, { character: e.raw.character || '', episodes: e.episodes || 0, appearance: e.appearance });

  const released = (e) => { const d = dateOf(e.raw); return d && d <= today; };
  let knownFor = roles.filter((e) => e.raw.poster_path && released(e)).sort((a, b) => b.score - a.score).slice(0, 20).map(item);
  // Someone credited almost only as themselves (a presenter, a documentary
  // subject) still gets a row. Directors and writers do not: their work is in
  // the crew list, which the sheet then leads with.
  const actor = (p.known_for_department || 'Acting') === 'Acting';
  if (knownFor.length < 4 && actor) {
    const have = new Set(knownFor.map((k) => k.media + ':' + k.id));
    const extra = acting.filter((e) => e.raw.poster_path && released(e)).sort((a, b) => (b.episodes - a.episodes) || (b.score - a.score)).map(item).filter((k) => !have.has(k.media + ':' + k.id));
    knownFor = knownFor.concat(extra).slice(0, 20);
  }

  // ---- behind the camera ---------------------------------------------------
  const crewMap = new Map();
  for (const c of (p.combined_credits?.crew || [])) {
    if (c.adult || !CREW_KEEP.includes(c.job)) continue;
    const key = (c.media_type === 'tv' ? 'tv' : 'movie') + ':' + c.id;
    const prev = crewMap.get(key);
    if (prev) { if (!prev.jobs.includes(c.job)) prev.jobs.push(c.job); }
    else crewMap.set(key, { raw: c, jobs: [c.job] });
  }
  const crewAll = [...crewMap.values()];
  for (const e of crewAll) {
    e.jobs.sort((a, b) => JOB_ORDER.indexOf(a) - JOB_ORDER.indexOf(b));
    e.score = Math.log10(1 + (e.raw.vote_count || 0)) * (e.raw.vote_average || 5) * jobWeight(e.jobs);
  }
  const crewItem = (e) => shape(e.raw, { job: e.jobs.slice(0, 2).join(' · ') });
  const crewKnownFor = crewAll.filter((e) => e.raw.poster_path).sort((a, b) => b.score - a.score).slice(0, 20).map(crewItem);

  // ---- in the library: anything they worked on -------------------------------
  const libSeen = new Set(); const inLibrary = [];
  // Same set as the filmography (real roles and crew jobs), so the header
  // count, this row and the "In library" filter below always agree.
  for (const it of [...roles.map(item), ...crewAll.map(crewItem)]) {
    const k = it.media + ':' + it.id;
    if (!it.owned || libSeen.has(k)) continue;
    libSeen.add(k); inLibrary.push(it);
  }
  inLibrary.sort((a, b) => b.popularity - a.popularity);

  // ---- every real role and crew job, one entry per title ---------------------
  const filmSeen = new Map();
  for (const e of roles) { const it = item(e); filmSeen.set(it.media + ':' + it.id, { ...it, role: it.character ? `as ${it.character}` : '' }); }
  for (const e of crewAll) {
    const it = crewItem(e); const k = it.media + ':' + it.id; const prev = filmSeen.get(k);
    if (prev) prev.role = [prev.role, it.job].filter(Boolean).join(' · ');
    else filmSeen.set(k, { ...it, role: it.job });
  }
  // …split three ways by where the title is in its life. They used to be one
  // list with the undated ones on top, so a filmography opened on a row of
  // blank "TBA" tiles (Nick, 2026-11-13):
  //   filmography  released — what the person has actually made
  //   upcoming     has a release date in the future
  //   announced    no date yet (in development; usually no poster either)
  const slim = ({ backdrop, appearance, ...keep }) => keep;
  const everything = [...filmSeen.values()];
  const filmography = everything.filter((f) => f.date && f.date <= today)
    .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 400).map(slim);
  const upcoming = everything.filter((f) => f.date && f.date > today)
    .sort((a, b) => a.date.localeCompare(b.date)).slice(0, 30).map(slim);
  const announced = everything.filter((f) => !f.date)
    .sort((a, b) => (b.popularity - a.popularity) || a.title.localeCompare(b.title)).slice(0, 40).map(slim);

  // What they directed and has come out, for the "Directed" tab.
  const directedKeys = new Set(crewAll.filter((e) => e.jobs.includes('Director')).map((e) => (e.raw.media_type === 'tv' ? 'tv' : 'movie') + ':' + e.raw.id));
  const directed = filmography.filter((f) => directedKeys.has(f.media + ':' + f.id));

  // ---- facts -------------------------------------------------------------------
  // From every credit (the list above is capped), ignoring anything dated before
  // the person could plausibly have worked — archive footage in documentaries.
  const born = p.birthday ? Number(p.birthday.slice(0, 4)) : 0;
  const years = [...filmSeen.values()].map((f) => Number(f.year)).filter((y) => y > 1880 && y >= born + 3 && String(y) <= today.slice(0, 4));
  const age = (() => {
    if (!p.birthday) return null;
    const end = p.deathday || today;
    let a = Number(end.slice(0, 4)) - Number(p.birthday.slice(0, 4));
    if (end.slice(5) < p.birthday.slice(5)) a--;
    return a >= 0 && a < 130 ? a : null;
  })();
  const hero = knownFor.find((k) => k.backdrop) || crewKnownFor.find((k) => k.backdrop) || null;
  const imdbId = p.external_ids?.imdb_id || null;

  return {
    id: p.id, name: p.name, department: p.known_for_department || '',
    // Which list is this person's main body of work.
    primary: !actor && crewKnownFor.length >= 3 ? 'crew' : 'acting',
    photo: img(p.profile_path, 'h632'), backdrop: hero ? hero.backdrop : null,
    biography: p.biography || '', birthday: p.birthday || null, deathday: p.deathday || null, age, place: p.place_of_birth || '',
    imdbId, imdbUrl: imdbId ? `https://www.imdb.com/name/${imdbId}/` : null,
    counts: {
      library: inLibrary.length,
      total: filmography.length,
      movies: filmography.filter((f) => f.media === 'movie').length,
      series: filmography.filter((f) => f.media === 'tv').length,
      crew: crewAll.length,
      appearances: acting.length - roles.length,
      upcoming: upcoming.length,
      announced: announced.length,
      from: years.length ? Math.min(...years) : null,
      to: years.length ? Math.max(...years) : null
    },
    inLibrary, knownFor, upcoming, announced, crewKnownFor, directed, filmography
  };
}

export default { buildPersonView };

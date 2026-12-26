// Season lists arrive in several shapes and every consumer used to assume one.
//
//   [1, 2]                         the NickSeer web UI, Requestrr
//   ["1", "2"]                     some Overseerr clients
//   [{ seasonNumber: 1 }, ...]     Overseerr's own response shape, echoed back
//   "all"                          valid in the Overseerr API
//   undefined / null               movies, or "no selection"
//
// A string has a .length but no .join()/.map(), so "all" passed the
// `seasons.length > 0` guards and then threw — in the notification code that
// was an unhandled rejection, which stopped the server.
//
// Returns a sorted, de-duplicated array of non-negative integers. An EMPTY
// array means "every season": arr.add() only narrows monitoring when it is
// given a non-empty list, so "all" and "nothing specified" behave the same.
export function normalizeSeasons(input) {
  if (!Array.isArray(input)) return [];
  const out = new Set();
  for (const s of input) {
    const raw = (s && typeof s === 'object') ? (s.seasonNumber ?? s.season_number ?? s.id) : s;
    if (raw === null || raw === undefined || raw === '') continue;
    const n = Number(raw);
    if (Number.isInteger(n) && n >= 0 && n < 1000) out.add(n);
  }
  return [...out].sort((a, b) => a - b);
}

// What the request window shows per season (UI/UX audit: every row used to say
// "Not Requested" and start ticked). One state per season, strongest first:
//
//   available   every episode of the season is there (Sonarr files, or Plex)
//   partial     some are there, including a season still airing of which
//               every episode so far is there
//   requested   Sonarr is monitoring it (no files yet)
//   pending     waiting in NickSeer's approval queue
//   missing     nothing yet — the only kind that starts ticked
//
// `requestable` is false for seasons a new request would not change: complete,
// already monitored by Sonarr, or already waiting for approval.
//
//   numbers      season numbers to report (> 0)
//   tmdbCounts   { n: episodes TMDB lists for the season }
//   sonarr       the Sonarr series (seasons[].monitored / .statistics) or null
//   plexCounts   { n: episodes Plex has } or null
//   pending      normalizeSeasons() lists of pending requests ([] = all)
export function seasonStates({ numbers = [], tmdbCounts = {}, sonarr = null, plexCounts = null, pending = [] } = {}) {
  const bySonarr = new Map((sonarr?.seasons || []).map((s) => [Number(s.seasonNumber), s]));
  const pendAll = pending.some((p) => !p.length);
  const pendSet = new Set(pending.flat());
  const out = {};
  const last = Math.max(0, ...numbers);
  for (const n of numbers) {
    const ss = bySonarr.get(n);
    const st = ss?.statistics || {};
    const monitored = !!ss?.monitored;
    const files = Number(st.episodeFileCount) || 0;
    // Sonarr counts only monitored episodes in episodeCount; for a season it is
    // not monitoring, compare against every episode it knows.
    // episodeCount also leaves out episodes that have not aired: a weekly show
    // with 2 of 8 out has episodeCount 2. `total` is the whole season, and while
    // the show runs, TMDB may know of more of the newest season than Sonarr.
    const sonarrOf = monitored ? (Number(st.episodeCount) || 0) : (Number(st.totalEpisodeCount) || 0);
    const plexHave = plexCounts ? (Number(plexCounts[n]) || 0) : 0;
    const tmdbOf = Number(tmdbCounts[n]) || 0;
    const running = n === last && !!sonarr?.status && sonarr.status !== 'ended';
    const total = Math.max(sonarrOf, Number(st.totalEpisodeCount) || 0, running ? tmdbOf : 0);
    const sonarrDone = sonarrOf > 0 && files >= total;
    const plexDone = plexHave > 0 && tmdbOf > 0 && plexHave >= tmdbOf;
    const have = Math.max(files, plexHave);
    let of = Math.max(total, tmdbOf);
    let state;
    if (sonarrDone || plexDone) state = 'available';
    else if (monitored) state = have > 0 ? 'partial' : 'requested';
    else if (pendAll || pendSet.has(n)) state = 'pending';
    else state = have > 0 ? 'partial' : 'missing';
    // Sonarr and TMDB may number a finished season differently; complete is complete.
    if (state === 'available') of = have;
    const requestable = state === 'missing' || (state === 'partial' && !monitored);
    out[n] = { state, requestable, have, of, monitored };
  }
  return out;
}

// Does a pending request for `had` seasons already cover a new one for `want`?
// [] means every season.
export function seasonsCovered(had, want) {
  if (!had.length) return true;
  if (!want.length) return false;
  return want.every((n) => had.includes(n));
}

export default { normalizeSeasons, seasonStates, seasonsCovered };

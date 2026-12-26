/**
 * Season predictions: the pure parts.
 *
 * Each fan makes one set of picks per club per season at
 * groups/{g}/seasons/{s}/seasonPicks/{uid}:
 *   { position: 1-20, topScorer: playerId, playerOfSeason: playerId }
 * The onSeasonPickWrite trigger keeps seasonPicksTotals/current, and once the
 * season ends resolveSeasonPicks writes seasonPicksResult/current with the
 * real answers. The nightly reconcile scores picks against that result and
 * adds the points to the fan's Prediction Points.
 *
 * Keep POINTS and MAX_POSITION in step with src/lib/seasonPicks/picks.ts and
 * the seasonPicks rule in firestore.rules.
 */

const MAX_POSITION = 20;
const ID = /^[A-Za-z0-9_-]{1,24}$/;

const POINTS = {
  exactPosition: 50,
  nearPosition: 20, // one place out
  topScorer: 40,
  playerOfSeason: 30,
};

/**
 * A pick doc with anything invalid dropped.
 * @param {object|null} doc - Raw doc.
 * @return {object} `{ position, topScorer, playerOfSeason }`, nulls for none.
 */
function cleanPick(doc) {
  const position = Number.isInteger(doc?.position) && doc.position >= 1 && doc.position <= MAX_POSITION ?
    doc.position :
    null;
  const id = (v) => (v != null && ID.test(String(v)) && !String(v).startsWith("coach_") ? String(v) : null);
  return { position, topScorer: id(doc?.topScorer), playerOfSeason: id(doc?.playerOfSeason) };
}

const hasAny = (p) => p.position !== null || p.topScorer !== null || p.playerOfSeason !== null;

/**
 * What one pick doc's change does to the totals, as dotted paths.
 * @param {object|null} before - Doc before.
 * @param {object|null} after - Doc after.
 * @return {Map<string, number>} Path -> delta.
 */
function pickDelta(before, after) {
  const out = new Map();
  const bump = (path, by) => {
    const next = (out.get(path) || 0) + by;
    if (next === 0) out.delete(path);
    else out.set(path, next);
  };
  const a = cleanPick(before);
  const b = cleanPick(after);
  for (const field of ["position", "topScorer", "playerOfSeason"]) {
    if (a[field] === b[field]) continue;
    if (a[field] !== null) bump(`${field}.${a[field]}`, -1);
    if (b[field] !== null) bump(`${field}.${b[field]}`, 1);
  }
  if (!hasAny(a) && hasAny(b)) bump("total", 1);
  if (hasAny(a) && !hasAny(b)) bump("total", -1);
  return out;
}

/**
 * Points for one fan's picks against the season's result.
 * @param {object|null} doc - The fan's pick doc.
 * @param {object|null} result - `{ position, topScorers: string[], playerOfSeason }`.
 * @return {object} `{ points, breakdown }`.
 */
function scorePicks(doc, result) {
  const pick = cleanPick(doc);
  const breakdown = { position: 0, topScorer: 0, playerOfSeason: 0 };
  if (!result) return { points: 0, breakdown };
  if (pick.position !== null && Number.isInteger(result.position)) {
    const off = Math.abs(pick.position - result.position);
    breakdown.position = off === 0 ? POINTS.exactPosition : off === 1 ? POINTS.nearPosition : 0;
  }
  if (pick.topScorer && (result.topScorers ?? []).map(String).includes(pick.topScorer)) {
    breakdown.topScorer = POINTS.topScorer;
  }
  if (pick.playerOfSeason && String(result.playerOfSeason) === pick.playerOfSeason) {
    breakdown.playerOfSeason = POINTS.playerOfSeason;
  }
  return {
    points: breakdown.position + breakdown.topScorer + breakdown.playerOfSeason,
    breakdown,
  };
}

/**
 * The club's league top scorer(s) from stored fixtures. Ties all count.
 * Own goals and missed penalties are not goals for the scorer.
 * @param {object[]} fixtures - Fixture docs (flat: leagueId, events).
 * @param {string|number} clubId - API team id.
 * @param {number} leagueId - League to count.
 * @return {object} `{ ids: string[], goals }`.
 */
function topScorersFrom(fixtures, clubId, leagueId) {
  const goals = new Map();
  for (const fixture of fixtures) {
    const league = Number(fixture?.leagueId ?? fixture?.league?.id);
    if (league !== Number(leagueId)) continue;
    for (const event of fixture?.events ?? []) {
      if (event?.type !== "Goal") continue;
      if (/own goal|missed/i.test(String(event?.detail ?? ""))) continue;
      if (String(event?.team?.id) !== String(clubId)) continue;
      const id = event?.player?.id;
      if (!id) continue;
      goals.set(String(id), (goals.get(String(id)) || 0) + 1);
    }
  }
  const most = Math.max(0, ...goals.values());
  if (most === 0) return { ids: [], goals: 0 };
  return { ids: [...goals].filter(([, n]) => n === most).map(([id]) => id), goals: most };
}

/** Matches the minimum Season Wrapped uses for Player of the Season. */
const POTS_MIN_VOTES = 10;

/**
 * The fans' Player of the Season: highest season average with enough votes.
 * Same rule as Season Wrapped (src/lib/wrapped/wrapped.ts).
 * @param {Object<string, object>} players - playerId -> season totals.
 * @param {Set<string>} [squadIds] - Only these players, if given.
 * @return {string|null} Player id.
 */
function playerOfSeasonFrom(players, squadIds) {
  let best = null;
  for (const [id, doc] of Object.entries(players ?? {})) {
    if (id.startsWith("coach_")) continue;
    if (squadIds && !squadIds.has(id)) continue;
    const votes = Number(doc?.totalSubmits) || 0;
    if (votes < POTS_MIN_VOTES) continue;
    const avg = (Number(doc?.totalRating) || 0) / votes;
    if (!best || avg > best.avg || (avg === best.avg && votes > best.votes)) best = { id, avg, votes };
  }
  return best?.id ?? null;
}

module.exports = {
  MAX_POSITION,
  POINTS,
  POTS_MIN_VOTES,
  cleanPick,
  pickDelta,
  scorePicks,
  topScorersFrom,
  playerOfSeasonFrom,
};

/**
 * Season predictions: the Firestore side. Pure rules in ./picks.js.
 */
const { FieldValue, Filter } = require("firebase-admin/firestore");

const { hasGroupRole } = require("../gamification/predictionStore");
const { toNested } = require("../gamification/predictionAggregate");
const { activeClubHubs } = require("../transfers/pollStore");
const { standingsDocRef } = require("../standings");
const { pickDelta, playerOfSeasonFrom, topScorersFrom } = require("./picks");

const seasonRef = (db, groupId, season) =>
  db.collection("groups").doc(String(groupId)).collection("seasons").doc(String(season));

/**
 * One fan's picks changed: move the crowd totals.
 * @param {object} args - `{ db, uid, groupId, season, before, after }`.
 * @return {Promise<object>} `{ applied, reason? }`.
 */
async function applySeasonPickWrite({ db, uid, groupId, season, before, after }) {
  const delta = pickDelta(before, after);
  if (delta.size === 0) return { applied: false, reason: "no-change" };
  if (after && !(await hasGroupRole(db, groupId, uid))) {
    return { applied: false, reason: "not-member" };
  }
  await seasonRef(db, groupId, season)
    .collection("seasonPicksTotals").doc("current")
    .set(toNested(delta, (v) => FieldValue.increment(v)), { merge: true });
  return { applied: true };
}

/**
 * Writes each club's real answers once the season is over: final league
 * position, league top scorer(s) and the fans' Player of the Season.
 *
 * Runs daily; acts only after config/season.wrappedOpensAt (the final day)
 * and once per season (`seasonPicksResolvedFor`). The reconcile that night
 * scores everyone against it.
 *
 * @param {object} args - Arguments.
 * @param {FirebaseFirestore.Firestore} args.db - Admin Firestore.
 * @param {number} args.leagueId - The league whose table decides position.
 * @param {number} [args.nowMs] - Current time.
 * @param {boolean} [args.force] - Ignore the date and the done flag.
 * @param {object} [args.logger] - Functions logger.
 * @return {Promise<object>} `{ resolved, season?, clubs? }`.
 */
async function resolveSeasonPicks({ db, leagueId, nowMs = Date.now(), force = false, logger }) {
  const configRef = db.doc("config/season");
  const config = (await configRef.get()).data() ?? {};
  const season = String(config.current ?? "");
  const opensAt = Date.parse(config.wrappedOpensAt ?? "");
  if (!season) return { resolved: false };
  if (!force && (!Number.isFinite(opensAt) || nowMs < opensAt)) return { resolved: false };
  if (!force && config.seasonPicksResolvedFor === season) return { resolved: false };

  const table = (await standingsDocRef(db, season, leagueId).get()).data();
  const rows = (table?.groups ?? []).flatMap((g) => g.rows ?? []);
  const hubs = await activeClubHubs(db);
  let clubs = 0;

  for (const hub of hubs) {
    const clubId = Number(hub.clubId);
    const [fixturesSnap, playersSnap] = await Promise.all([
      db.collection(`fixtures/${season}/fixtures`)
        .where(Filter.or(Filter.where("homeTeamId", "==", clubId), Filter.where("awayTeamId", "==", clubId)))
        .get(),
      seasonRef(db, hub.id, season).collection("players").get(),
    ]);
    const row = rows.find((r) => String(r.teamId) === String(clubId));
    const scorers = topScorersFrom(fixturesSnap.docs.map((d) => d.data()), clubId, leagueId);
    const players = Object.fromEntries(playersSnap.docs.map((d) => [d.id, d.data()]));

    await seasonRef(db, hub.id, season).collection("seasonPicksResult").doc("current").set({
      position: Number.isInteger(row?.rank) ? row.rank : null,
      topScorers: scorers.ids,
      topScorerGoals: scorers.goals,
      playerOfSeason: playerOfSeasonFrom(players),
      resolvedAt: FieldValue.serverTimestamp(),
    });
    clubs += 1;
  }

  await configRef.set({ seasonPicksResolvedFor: season }, { merge: true });
  logger?.info?.(`[season picks] resolved ${season} for ${clubs} clubs`);
  return { resolved: true, season, clubs };
}

module.exports = { applySeasonPickWrite, resolveSeasonPicks };

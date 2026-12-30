const { FieldValue, Timestamp } = require("firebase-admin/firestore");

const { computeMatchXp } = require("./computeMatchXp");
const { computePredictionPoints } = require("./predictionPoints");
const { publishableName, writeSeasonRow, seasonRowId } = require("./progressStore");
const { applyReferralXp } = require("./referrals");
const { createMetricsAccumulator, metricsDateKey } = require("./metrics");
const { addContribution, predictionContribution } = require("./predictionAggregate");
const { rebuildMatchIds, writeRebuiltAggregates } = require("./predictionStore");
const { withVerifiedActivity } = require("./liveAggregate");
const { drainVoteQueues } = require("./voteQueue");
const { scorePicks } = require("../seasonPicks/picks");
const {
  ACTIVITY_SINCE,
  addRatingContribution,
  emptyRatingTotals,
  writeRebuiltRatings,
} = require("./liveStore");

/**
 * The weekly board's window: club matches that kicked off in the last seven
 * days. Rolling rather than a calendar week, so the board never resets to
 * empty on a Monday morning before anyone has played.
 */
const WEEK_SECONDS = 7 * 24 * 60 * 60;

/**
 * Match ids in the weekly window.
 *
 * @param {Map<string, object>} fixtures - Finished fixtures by match id.
 * @param {number} nowSeconds - Run time, unix seconds.
 * @return {Set<string>} Ids of fixtures that kicked off in the last week.
 */
function weekMatchIds(fixtures, nowSeconds) {
  const since = nowSeconds - WEEK_SECONDS;
  const ids = new Set();
  for (const [id, data] of fixtures) {
    const ts = Number(data.timestamp) || 0;
    if (ts >= since && ts <= nowSeconds) ids.add(id);
  }
  return ids;
}

/**
 * Fans rebuilt at once. One at a time, a club of 10,000 would outlast the
 * function; all at once would hold every fan's season in memory.
 */
const FANS_AT_ONCE = 25;

/**
 * Runs `fn` over every item, `size` at a time.
 *
 * @param {Iterable<*>} items - What to run over.
 * @param {number} size - How many run together.
 * @param {function(*): Promise<void>} fn - The work.
 * @return {Promise<void>}
 */
async function inBatches(items, size, fn) {
  const all = [...items];
  for (let i = 0; i < all.length; i += size) {
    await Promise.all(all.slice(i, i + size).map(fn));
  }
}

/** API-Football short codes that mean the result is final. */
const FINISHED_STATUSES = ["FT", "AET", "PEN"];

/**
 * A club's finished fixtures, oldest first.
 *
 * Streaks are counted over the matches the club actually played, not over the
 * docs the fan happens to have — a fan who missed three matches has no doc for
 * them at all, so counting their own docs would report an unbroken streak
 * through the games they skipped.
 *
 * @param {Map<string, object>} fixtures - Finished fixtures by match id.
 * @param {string} clubId - API team id of the club.
 * @return {Array<string>} Match ids in kickoff order.
 */
function clubFixturesInOrder(fixtures, clubId) {
  const target = String(clubId);

  return [...fixtures.entries()]
    .filter(
      ([, data]) =>
        String(data.homeTeamId) === target || String(data.awayTeamId) === target,
    )
    .sort((a, b) => (Number(a[1].timestamp) || 0) - (Number(b[1].timestamp) || 0))
    .map(([id]) => id);
}

/**
 * Current and best run of consecutive club matches the fan took part in.
 *
 * "Took part" is any XP at all, which is the same bar the participation
 * counter uses — one mood tap counts, and that is deliberate on an app about
 * turning up.
 *
 * The current streak is counted from the most recent match backwards, so it
 * reflects "am I on a run right now"; the best is the longest anywhere in the
 * season.
 *
 * @param {Array<string>} orderedMatchIds - Club fixtures, oldest first.
 * @param {Set<string>} participatedIds - Matches the fan earned XP in.
 * @return {object} `{ currentStreak, bestStreak }`.
 */
function computeStreaks(orderedMatchIds, participatedIds) {
  let best = 0;
  let running = 0;

  for (const matchId of orderedMatchIds) {
    running = participatedIds.has(matchId) ? running + 1 : 0;
    if (running > best) best = running;
  }

  // Walk back from the latest match; the first gap ends the current run.
  let current = 0;
  for (let i = orderedMatchIds.length - 1; i >= 0; i--) {
    if (!participatedIds.has(orderedMatchIds[i])) break;
    current++;
  }

  return { currentStreak: current, bestStreak: best };
}

/**
 * Every finished fixture of the season, keyed by match id.
 *
 * Loaded once and shared across every user, because prediction scoring needs
 * the result and the team sheet for each match — reading them per user would
 * multiply one collection read by the size of the membership.
 *
 * Finished only: an unplayed match cannot score anything, and the unfinished
 * majority is the bulk of the collection.
 *
 * @param {FirebaseFirestore.Firestore} db - Admin Firestore.
 * @param {string} season - Season key.
 * @return {Promise<Map<string, object>>} matchId -> fixture data.
 */
async function loadFinishedFixtures(db, season) {
  const snapshot = await db
    .collection(`fixtures/${season}/fixtures`)
    .where("status", "in", FINISHED_STATUSES)
    .get();

  return new Map(snapshot.docs.map((doc) => [doc.id, doc.data()]));
}

/**
 * Recomputes every user's season XP from source and corrects the leaderboard.
 *
 * The trigger that runs during a match applies XP as a delta, because
 * recomputing a season total on every rating tap would cost a read per match
 * played. Firestore triggers are at-least-once, so a retried delivery can
 * double-apply a delta and leave a row permanently inflated. This job is the
 * correction: it reads the per-user match docs — the same documents the client
 * writes and the trigger reacts to — and writes absolute values over the top.
 *
 * Absolute, never incremental. That is the whole point: an incremental fix
 * would compound the error it exists to remove.
 *
 * Reads are scoped by walking known members of known club groups rather than
 * scanning `users`, so cost tracks membership rather than total signups.
 *
 * @param {object} args - Job dependencies.
 * @param {FirebaseFirestore.Firestore} args.db - Admin Firestore.
 * @param {string|number} args.season - Season key to rebuild.
 * @param {object} [args.logger] - console-compatible logger.
 * @param {boolean} [args.dryRun] - Compute and report without writing.
 * @param {Date} [args.now] - Run time; injectable so tests can pin the
 *   trailing-week window the metrics count over.
 * @return {Promise<{users: number, rows: number, groups: number}>} Summary.
 */
async function runGamificationReconcile({
  db,
  season,
  logger = console,
  dryRun = false,
  now = new Date(),
}) {
  const seasonKey = String(season);

  // Same dry-run stub shape leagueCatalogue.js uses, so a rehearsal run costs
  // nothing and touches nothing.
  const writer = dryRun
    ? { set: () => {}, close: async () => {} }
    : db.bulkWriter();

  const summary = {
    users: 0,
    rows: 0,
    groups: 0,
    totalsFixed: 0,
    fixturesScored: 0,
    predictionAggregatesFixed: 0,
    ratingAggregatesFixed: 0,
  };

  const fixtures = await loadFinishedFixtures(db, seasonKey);
  summary.fixturesScored = fixtures.size;

  // Counted on the same pass as XP, so the core numbers cost no extra reads.
  const thisWeek = weekMatchIds(fixtures, Math.floor(now.getTime() / 1000));

  // The crowd's predictions for recent finished matches, rebuilt from the same
  // fan docs this pass already reads. `${groupId}|${matchId}` -> counts.
  const rebuildIds = rebuildMatchIds(fixtures, Math.floor(now.getTime() / 1000));
  const rebuiltPredictions = new Map();
  // Ratings and MOTM the same way, from the day they moved server-side.
  const rebuiltRatings = new Map();

  const metrics = createMetricsAccumulator({
    nowSeconds: Math.floor(now.getTime() / 1000),
    fixtures,
  });

  // Every uid touched this run, so the all-time totals pass below knows who to
  // rebuild without rescanning `users`.
  const seenUids = new Set();

  // Redacted names resolved this run, reused when refreshing the cached copy
  // on userProgress rather than re-reading every user doc a second time.
  const names = new Map();

  // For referral XP, applied once every row is written: the absolute XP per
  // row, and who took part in anything this season.
  const rowXp = new Map();
  const participants = new Set();

  // Votes still waiting to be published belong in the totals before they're
  // compared with the rebuilt ones, not added on top afterwards.
  if (!dryRun) summary.votesDrained = await drainVoteQueues({ db, logger });

  const groupsSnap = await db.collection("groups").get();

  for (const groupDoc of groupsSnap.docs) {
    const groupId = groupDoc.id;

    /*
     * The club whose XI this group's fans predict.
     *
     * NOT the group id. Auto-generated club groups live at groups/{teamId} so
     * the two match, but a community group does not: "The United Stand" is
     * groups/007 following club 33. Scoring its members' XI against team id 7
     * matches nothing in the feed and silently pays zero — and community
     * groups hold some of the most active fans.
     *
     * Every group carries groupClubId; the fallback is belt and braces.
     */
    const clubId = String(groupDoc.data()?.groupClubId ?? groupId);

    // Once per club, not once per fan — every member of a group streaks
    // against the same fixture list.
    const clubFixtureOrder = clubFixturesInOrder(fixtures, clubId);

    // Union of all three role collections. isGroupMemberServer only checks
    // `members` and misses staff, which would silently drop admins and owners
    // off their own club's leaderboard.
    const roleSnaps = await Promise.all(
      ["members", "admins", "owners"].map((role) =>
        db
          .collection("groupUsers")
          .doc(groupId)
          .collection(role)
          .get()
          .catch(() => null),
      ),
    );

    const uids = new Set();
    for (const snap of roleSnaps) {
      snap?.docs.forEach((doc) => uids.add(doc.id));
    }

    if (uids.size === 0) continue;
    summary.groups++;

    // Season predictions are scored only once the season has a result.
    const seasonDoc = db.collection("groups").doc(groupId).collection("seasons").doc(seasonKey);
    const pickResult = (await seasonDoc.collection("seasonPicksResult").doc("current").get()
      .catch(() => null))?.data() ?? null;

    // Every recent club match gets an entry, even with no votes, so a doc whose
    // votes were all withdrawn is still corrected.
    for (const matchId of clubFixtureOrder) {
      if (rebuildIds.has(matchId)) rebuiltPredictions.set(`${groupId}|${matchId}`, new Map());
      if (rebuildIds.has(matchId) && Number(fixtures.get(matchId)?.timestamp) >= ACTIVITY_SINCE) {
        rebuiltRatings.set(`${groupId}|${matchId}`, emptyRatingTotals());
      }
    }

    await inBatches(uids, FANS_AT_ONCE, async (uid) => {
      metrics.recordMember(groupId, uid);

      const matchesSnap = await db
        .collection("users")
        .doc(uid)
        .collection("groups")
        .doc(groupId)
        .collection("seasons")
        .doc(seasonKey)
        .collection("matches")
        .get()
        .catch(() => null);

      if (!matchesSnap) return;
      summary.users++;

      // What the fan verifiably did live, per match. The live counters on
      // their own docs are self-reported; XP uses these instead.
      const activitySnap = await db
        .collection("serverActivity").doc(uid)
        .collection("groups").doc(groupId)
        .collection("seasons").doc(seasonKey)
        .collection("matches")
        .get()
        .catch(() => null);
      const activity = new Map((activitySnap?.docs ?? []).map((d) => [d.id, d.data()]));

      let xp = 0;
      let matchesParticipated = 0;
      let predictionPoints = 0;
      let predictionsResolved = 0;
      // Accuracy for the predictors board: of the finished matches where the
      // fan called a winner, how many they got right.
      let resultsPredicted = 0;
      let resultsCorrect = 0;
      // The weekly board: the same XP, only from this week's matches.
      let weekXp = 0;
      let weekMatches = 0;
      const participatedIds = new Set();

      for (const matchDoc of matchesSnap.docs) {
        const data = matchDoc.data();

        const rebuilt = rebuiltPredictions.get(`${groupId}|${matchDoc.id}`);
        if (rebuilt) addContribution(rebuilt, predictionContribution(data));
        const ratingTotals = rebuiltRatings.get(`${groupId}|${matchDoc.id}`);
        if (ratingTotals) addRatingContribution(ratingTotals, data);

        const kickoff = fixtures.get(matchDoc.id)?.timestamp;
        const { xp: matchXp } = computeMatchXp(withVerifiedActivity(
          data,
          activity.get(matchDoc.id) ?? null,
          kickoff != null ? Number(kickoff) : null,
          ACTIVITY_SINCE,
        ));
        if (matchXp > 0) {
          xp += matchXp;
          matchesParticipated++;
          participatedIds.add(matchDoc.id);
          if (thisWeek.has(matchDoc.id)) {
            weekXp += matchXp;
            weekMatches++;
          }
          metrics.recordParticipation(groupId, uid, matchDoc.id);
        }

        // The second, separate ladder.
        const { points, resolved, breakdown } = computePredictionPoints(
          data,
          fixtures.get(matchDoc.id),
          clubId,
        );
        if (resolved && points > 0) {
          predictionPoints += points;
          predictionsResolved++;
        }
        if (resolved && data.result) {
          resultsPredicted++;
          if (breakdown.correctResult) resultsCorrect++;
        }
      }

      let seasonPickPoints = 0;
      if (pickResult) {
        const pick = await seasonDoc.collection("seasonPicks").doc(uid).get().catch(() => null);
        seasonPickPoints = scorePicks(pick?.data() ?? null, pickResult).points;
        predictionPoints += seasonPickPoints;
      }

      // Read from `users/{uid}`, not the cached copy on userProgress: this
      // nightly pass is what makes a rename — or a change of mind about
      // appearing anonymously — actually propagate to the leaderboard.
      const userSnap = await db
        .collection("users")
        .doc(uid)
        .get()
        .catch(() => null);

      const displayName = publishableName(userSnap?.data());
      names.set(uid, displayName);

      const { currentStreak, bestStreak } = computeStreaks(
        clubFixtureOrder,
        participatedIds,
      );

      // A user with a membership but no participation still gets a row at 0,
      // so joining a club shows you on the board rather than nowhere.
      writeSeasonRow({
        db,
        writer,
        uid,
        groupId,
        season: seasonKey,
        xp,
        matchesParticipated,
        predictionPoints,
        predictionsResolved,
        resultsPredicted,
        resultsCorrect,
        currentStreak,
        bestStreak,
        weekXp,
        weekMatches,
        seasonPickPoints,
        displayName,
      });
      summary.rows++;
      seenUids.add(uid);
      rowXp.set(seasonRowId(seasonKey, groupId, uid), xp);
      if (matchesParticipated > 0) participants.add(uid);
    });
  }

  // Season rows must land before the totals below are summed from them.
  await writer.close();

  // Referral XP on top of the rows just written, before the totals sum them.
  summary.referrals = await applyReferralXp({ db, season: seasonKey, rowXp, participants, dryRun })
    .catch((error) => {
      logger.error?.("[referrals] failed", error.message);
      return null;
    });

  summary.predictionAggregatesFixed = await writeRebuiltAggregates({
    db,
    season: seasonKey,
    rebuilt: rebuiltPredictions,
    dryRun,
  });
  summary.ratingAggregatesFixed = await writeRebuiltRatings({
    db,
    season: seasonKey,
    rebuilt: rebuiltRatings,
    dryRun,
  });

  // --- All-time totals --------------------------------------------------
  // `userProgress.totalXp` spans every season, so it cannot be rebuilt from
  // this season's numbers alone — a user's 2025 XP would vanish. Sum the user's
  // own season rows instead, which is a single-field query Firestore indexes
  // automatically.
  const totalsWriter = dryRun
    ? { set: () => {}, close: async () => {} }
    : db.bulkWriter();

  await inBatches(seenUids, FANS_AT_ONCE, async (uid) => {
    const rowsSnap = await db
      .collection("userSeasonProgress")
      .where("uid", "==", uid)
      .get()
      .catch(() => null);

    if (!rowsSnap) return;

    const totalXp = rowsSnap.docs.reduce(
      (sum, doc) => sum + (Number(doc.data().xp) || 0),
      0,
    );

    // Refresh the cached name alongside the total. Without re-stamping
    // `nameSyncedAt` the trigger would keep serving whatever it cached on the
    // very first write, and a rename would never reach a leaderboard.
    totalsWriter.set(
      db.collection("userProgress").doc(uid),
      {
        uid,
        totalXp,
        displayName: names.get(uid) ?? null,
        nameSyncedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    summary.totalsFixed++;
  });

  await totalsWriter.close();

  // --- Daily metrics ------------------------------------------------------
  summary.metrics = {
    ...metrics.summarise(),
    ...(await countSignups(db, now, logger)),
  };

  if (!dryRun) {
    // metricsDaily/{YYYY-MM-DD}. Admin-only: the rules' catch-all denies every
    // client, which is right for business numbers. Overwritten on a re-run of
    // the same day, so a manual retry never double-counts.
    await db
      .collection("metricsDaily")
      .doc(metricsDateKey(now))
      .set({
        ...summary.metrics,
        season: seasonKey,
        generatedAt: FieldValue.serverTimestamp(),
      })
      .catch((error) =>
        logger.error?.("[metrics] daily write failed", error.message),
      );
  }

  logger.info?.(
    `[gamification] reconcile ${dryRun ? "(dry run) " : ""}season ${seasonKey}: ` +
      `${summary.rows} rows across ${summary.groups} groups`,
  );

  return summary;
}

/**
 * Account totals, from count() aggregations rather than a scan of `users`.
 *
 * Covers fans the group walk above never sees: someone who signed up but never
 * picked a club is exactly the drop-off the activation work targets.
 *
 * @param {FirebaseFirestore.Firestore} db - Admin Firestore.
 * @param {Date} now - Run time.
 * @param {object} logger - console-compatible logger.
 * @return {Promise<object>} `{ registeredUsers, signupsLast24h, signupsLast7d }`,
 *   each null if its count failed.
 */
async function countSignups(db, now, logger) {
  const users = db.collection("users");
  const since = (hours) =>
    Timestamp.fromMillis(now.getTime() - hours * 60 * 60 * 1000);

  const count = async (query) => {
    try {
      const snap = await query.count().get();
      return snap.data().count;
    } catch (error) {
      logger.warn?.("[metrics] count failed", error.message);
      return null;
    }
  };

  const [registeredUsers, signupsLast24h, signupsLast7d] = await Promise.all([
    count(users),
    count(users.where("createdAt", ">=", since(24))),
    count(users.where("createdAt", ">=", since(24 * 7))),
  ]);

  return { registeredUsers, signupsLast24h, signupsLast7d };
}

module.exports = { runGamificationReconcile, weekMatchIds, WEEK_SECONDS };

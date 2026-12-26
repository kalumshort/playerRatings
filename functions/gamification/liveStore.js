/**
 * Applies the server-side totals in ./liveAggregate.js to Firestore, and keeps
 * each fan's verified live activity for the XP engine.
 */
const { FieldValue } = require("firebase-admin/firestore");

const { hasGroupRole } = require("./predictionStore");
const { toNested } = require("./predictionAggregate");
const { computeMatchXp } = require("./computeMatchXp");
const { applyXpDelta } = require("./progressStore");
const {
  activityCounts,
  liveVoterDelta,
  moodDelta,
  motmDelta,
  motmOf,
  ratingDelta,
  ratingsOf,
  reactionDelta,
  withVerifiedActivity,
} = require("./liveAggregate");

/**
 * Matches kicking off after this have their live XP counted from fans' own
 * server-counted docs. Before it, the self-reported counters stand.
 */
const ACTIVITY_SINCE = Date.parse("2026-12-27T00:00:00Z") / 1000;

const seasonRef = (db, groupId, season) =>
  db.collection("groups").doc(String(groupId)).collection("seasons").doc(String(season));

/**
 * Where a fan's verified activity for one match lives. Outside users/**, which
 * fans can write; nothing in the rules lets a client near this path.
 * @param {FirebaseFirestore.Firestore} db - Admin Firestore.
 * @param {object} k - `{ uid, groupId, season, matchId }`.
 * @return {FirebaseFirestore.DocumentReference} Ref.
 */
const activityRef = (db, { uid, groupId, season, matchId }) =>
  db.collection("serverActivity").doc(uid)
    .collection("groups").doc(String(groupId))
    .collection("seasons").doc(String(season))
    .collection("matches").doc(String(matchId));

/**
 * Writes a path -> delta map as merged increments.
 * @param {FirebaseFirestore.DocumentReference} ref - Aggregate doc.
 * @param {Map<string, number>} delta - Changes.
 * @return {Promise<boolean>} Whether anything was written.
 */
async function incrementPaths(ref, delta) {
  if (delta.size === 0) return false;
  await ref.set(toNested(delta, (v) => FieldValue.increment(v)), { merge: true });
  return true;
}

/**
 * A fixture's kick-off, in seconds, or null.
 * @param {FirebaseFirestore.Firestore} db - Admin Firestore.
 * @param {string} season - Season key.
 * @param {string} matchId - Fixture id.
 * @return {Promise<number|null>} Timestamp.
 */
async function kickoffOf(db, season, matchId) {
  try {
    const snap = await db.doc(`fixtures/${season}/fixtures/${matchId}`).get();
    const ts = Number(snap.get("timestamp") ?? snap.get("fixture.timestamp"));
    return Number.isFinite(ts) && ts > 0 ? ts : null;
  } catch {
    return null;
  }
}

/**
 * The fan's match doc as the XP engine should see it.
 * @param {FirebaseFirestore.Firestore} db - Admin Firestore.
 * @param {object} k - `{ uid, groupId, season, matchId }`.
 * @param {object|null} doc - Their users/... match doc data.
 * @param {object} [known] - `{ activity, kickoff }` if already read.
 * @return {Promise<object|null>} Doc for computeMatchXp.
 */
async function verifiedMatchDoc(db, k, doc, known = {}) {
  if (!doc) return doc;
  const claims = ["liveVotes", "moodTaps", "reactions"].some((f) => Number(doc[f]) > 0);
  if (!claims) return doc;
  const kickoff = "kickoff" in known ? known.kickoff : await kickoffOf(db, k.season, k.matchId);
  const activity = "activity" in known ?
    known.activity :
    (await activityRef(db, k).get()).data() ?? null;
  return withVerifiedActivity(doc, activity, kickoff, ACTIVITY_SINCE);
}

/**
 * Recounts a fan's verified live activity for a match and pays (or takes
 * back) the XP difference. Called after any of their live docs change.
 * @param {FirebaseFirestore.Firestore} db - Admin Firestore.
 * @param {object} k - `{ uid, groupId, season, matchId }`.
 * @return {Promise<number>} XP delta applied.
 */
async function refreshActivity(db, k) {
  const base = seasonRef(db, k.groupId, k.season);
  const [voter, moods, reactions, previous, userDoc, kickoff] = await Promise.all([
    base.collection("livePlayerStats").doc(k.matchId).collection("voters").doc(k.uid).get(),
    base.collection("fixtureMoods").doc(k.matchId).collection("fans").doc(k.uid).get(),
    base.collection("eventsReactions").doc(k.matchId).collection("fans").doc(k.uid).get(),
    activityRef(db, k).get(),
    db.doc(`users/${k.uid}/groups/${k.groupId}/seasons/${k.season}/matches/${k.matchId}`).get(),
    kickoffOf(db, k.season, k.matchId),
  ]);
  const next = activityCounts({ voter: voter.data(), moods: moods.data(), reactions: reactions.data() });
  const prev = previous.data() ?? null;
  if (prev && ["liveVotes", "moodTaps", "reactions"].every((f) => prev[f] === next[f])) return 0;
  await activityRef(db, k).set({ ...next, updatedAt: FieldValue.serverTimestamp() });

  const doc = userDoc.data() ?? null;
  if (!doc) return 0;
  const xpBefore = computeMatchXp(withVerifiedActivity(doc, prev, kickoff, ACTIVITY_SINCE)).xp;
  const xpAfter = computeMatchXp(withVerifiedActivity(doc, next, kickoff, ACTIVITY_SINCE)).xp;
  const xpDelta = xpAfter - xpBefore;
  if (xpDelta === 0) return 0;
  await applyXpDelta({
    db,
    uid: k.uid,
    groupId: k.groupId,
    season: k.season,
    xpDelta,
    nowParticipating: xpBefore === 0 && xpAfter > 0,
  });
  return xpDelta;
}

const LIVE_KINDS = {
  live: { collection: "livePlayerStats", sub: "voters", delta: liveVoterDelta },
  moods: { collection: "fixtureMoods", sub: "fans", delta: moodDelta },
  reactions: { collection: "eventsReactions", sub: "fans", delta: reactionDelta },
};

/**
 * One fan's live doc changed: update the shared total, then their activity.
 * @param {object} args - `{ db, kind, uid, groupId, season, matchId, before, after }`.
 * @return {Promise<object>} `{ applied, reason? }`.
 */
async function applyLiveWrite({ db, kind, uid, groupId, season, matchId, before, after }) {
  const spec = LIVE_KINDS[kind];
  const delta = spec.delta(before, after);
  if (delta.size === 0) return { applied: false, reason: "no-change" };
  if (after && !(await hasGroupRole(db, groupId, uid))) {
    return { applied: false, reason: "not-member" };
  }
  await incrementPaths(seasonRef(db, groupId, season).collection(spec.collection).doc(matchId), delta);
  await refreshActivity(db, { uid, groupId, season, matchId });
  return { applied: true };
}

/**
 * Ratings and the MOTM vote from one write of a fan's match doc.
 *
 * Four docs per rated player, as the client used to batch them: the match
 * average, the player's match history, the player's season total, and the
 * MOTM tally on the match doc.
 *
 * @param {object} args - `{ db, uid, groupId, season, matchId, before, after }`.
 * @return {Promise<object>} `{ applied, reason?, players? }`.
 */
async function applyRatingWrite({ db, uid, groupId, season, matchId, before, after }) {
  const ratings = ratingDelta(before, after);
  const motm = motmDelta(before, after);
  if (ratings.size === 0 && motm.size === 0) return { applied: false, reason: "no-change" };
  if (after && !(await hasGroupRole(db, groupId, uid))) {
    return { applied: false, reason: "not-member" };
  }

  const base = seasonRef(db, groupId, season);
  const batch = db.batch();
  for (const [playerId, { submits, rating }] of ratings) {
    const inc = {
      totalSubmits: FieldValue.increment(submits),
      totalRating: FieldValue.increment(rating),
    };
    batch.set(base.collection("playerRatings").doc(matchId).collection("players").doc(playerId), inc, { merge: true });
    batch.set(base.collection("players").doc(playerId).collection("matches").doc(matchId), inc, { merge: true });
    batch.set(base.collection("players").doc(playerId), inc, { merge: true });
  }
  if (motm.size > 0) {
    batch.set(
      base.collection("playerRatings").doc(matchId),
      toNested(motm, (v) => FieldValue.increment(v)),
      { merge: true },
    );
  }
  await batch.commit();
  return { applied: true, players: ratings.size };
}

module.exports = {
  ACTIVITY_SINCE,
  activityRef,
  applyLiveWrite,
  applyRatingWrite,
  refreshActivity,
  verifiedMatchDoc,
  kickoffOf,
};

/**
 * Rebuilt ratings for one match, from every member's doc.
 * @return {object} `{ players: Map<pid,{submits,rating}>, motm: Map<pid,n>, motmTotal }`.
 */
function emptyRatingTotals() {
  return { players: new Map(), motm: new Map(), motmTotal: 0 };
}

/**
 * Adds one fan's match doc to a match's rebuilt ratings.
 * @param {object} totals - From emptyRatingTotals.
 * @param {object} doc - The fan's match doc.
 */
function addRatingContribution(totals, doc) {
  for (const [playerId, rating] of Object.entries(ratingsOf(doc))) {
    const t = totals.players.get(playerId) ?? { submits: 0, rating: 0 };
    t.submits += 1;
    t.rating += rating;
    totals.players.set(playerId, t);
  }
  const motm = motmOf(doc);
  if (motm) {
    totals.motm.set(motm, (totals.motm.get(motm) || 0) + 1);
    totals.motmTotal += 1;
  }
}

/**
 * Overwrites recent finished matches' rating totals with the rebuilt ones
 * where they differ. The player's season total moves by the same difference
 * as the match, so it stays the sum of its matches.
 * @param {object} args - `{ db, season, rebuilt: Map<"g|m", totals>, dryRun }`.
 * @return {Promise<number>} Matches fixed.
 */
async function writeRebuiltRatings({ db, season, rebuilt, dryRun = false }) {
  let fixed = 0;
  for (const [key, totals] of rebuilt) {
    const [groupId, matchId] = key.split("|");
    const base = seasonRef(db, groupId, season);
    const matchRef = base.collection("playerRatings").doc(matchId);
    const [matchSnap, playersSnap] = await Promise.all([
      matchRef.get(),
      matchRef.collection("players").get(),
    ]);
    const stored = new Map(playersSnap.docs.map((d) => [d.id, {
      submits: Number(d.get("totalSubmits")) || 0,
      rating: Number(d.get("totalRating")) || 0,
    }]));

    const batch = db.batch();
    let changed = false;
    for (const playerId of new Set([...stored.keys(), ...totals.players.keys()])) {
      const was = stored.get(playerId) ?? { submits: 0, rating: 0 };
      const now = totals.players.get(playerId) ?? { submits: 0, rating: 0 };
      if (was.submits === now.submits && Math.abs(was.rating - now.rating) < 1e-9) continue;
      changed = true;
      const absolute = { totalSubmits: now.submits, totalRating: now.rating };
      batch.set(matchRef.collection("players").doc(playerId), absolute, { merge: true });
      batch.set(base.collection("players").doc(playerId).collection("matches").doc(matchId), absolute, { merge: true });
      batch.set(base.collection("players").doc(playerId), {
        totalSubmits: FieldValue.increment(now.submits - was.submits),
        totalRating: FieldValue.increment(now.rating - was.rating),
      }, { merge: true });
    }

    const storedVotes = matchSnap.get("playerVotes") ?? {};
    const motmSame = (Number(matchSnap.get("motmTotalVotes")) || 0) === totals.motmTotal &&
      [...new Set([...Object.keys(storedVotes), ...totals.motm.keys()])]
        .every((p) => (Number(storedVotes[p]) || 0) === (totals.motm.get(p) || 0));
    if (!motmSame) {
      changed = true;
      batch.set(
        matchRef,
        { motmTotalVotes: totals.motmTotal, playerVotes: Object.fromEntries(totals.motm) },
        { mergeFields: ["motmTotalVotes", "playerVotes"] },
      );
    }

    if (!changed) continue;
    fixed += 1;
    if (!dryRun) await batch.commit();
  }
  return fixed;
}

module.exports.emptyRatingTotals = emptyRatingTotals;
module.exports.addRatingContribution = addRatingContribution;
module.exports.writeRebuiltRatings = writeRebuiltRatings;

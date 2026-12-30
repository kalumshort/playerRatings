const {
  contributionDelta,
  flattenAggregate,
  sameAggregate,
  toNested,
} = require("./predictionAggregate");
const { queueVotes } = require("./voteQueue");

/**
 * Fixtures that kicked off before this were aggregated by the old client
 * writes, so the nightly rebuild leaves them alone: their history may hold
 * votes from before fans' own docs recorded every field. Set to the day the
 * server-side aggregate went live.
 */
const SERVER_AGGREGATE_SINCE = Date.parse("2026-12-26T00:00:00Z") / 1000;

/** The rebuild only revisits matches this recent, so leavers don't rewrite history. */
const REBUILD_WINDOW_SECONDS = 7 * 24 * 60 * 60;

/**
 * Whether the fan holds any role in the group.
 *
 * Fans' match docs are self-writable at any path, so a doc existing under a
 * group proves nothing. The old rules checked membership on the aggregate
 * write; this is that check, moved server-side.
 *
 * @param {FirebaseFirestore.Firestore} db - Admin Firestore.
 * @param {string} groupId - Group id.
 * @param {string} uid - Fan's uid.
 * @return {Promise<boolean>} True for a member, admin or owner.
 */
async function hasGroupRole(db, groupId, uid) {
  const snaps = await Promise.all(
    ["members", "admins", "owners"].map((role) =>
      db.collection("groupUsers").doc(groupId).collection(role).doc(uid).get(),
    ),
  );
  return snaps.some((snap) => snap.exists);
}

/**
 * hasGroupRole, remembering a yes for five minutes. A busy match is the same
 * fans voting again and again, and each check is three reads. A no is never
 * remembered: someone who joins can vote straight away.
 *
 * @param {number} [ttlMs] - How long a yes lasts.
 * @return {function(object, string, string): Promise<boolean>} The check.
 */
function cachedGroupRole(ttlMs = 5 * 60 * 1000) {
  const until = new Map();
  return async (db, groupId, uid) => {
    const key = `${groupId}/${uid}`;
    if ((until.get(key) ?? 0) > Date.now()) return true;
    const member = await hasGroupRole(db, groupId, uid);
    if (member) {
      if (until.size > 20000) until.clear();
      until.set(key, Date.now() + ttlMs);
    }
    return member;
  };
}

/**
 * The aggregate doc for one group's match.
 *
 * @param {FirebaseFirestore.Firestore} db - Admin Firestore.
 * @param {string} groupId - Group id.
 * @param {string} season - Season key.
 * @param {string} matchId - Fixture id.
 * @return {FirebaseFirestore.DocumentReference} The doc.
 */
function predictionsRef(db, groupId, season, matchId) {
  return db.doc(`groups/${groupId}/seasons/${season}/predictions/${matchId}`);
}

/**
 * Applies the change one write made to a fan's predictions.
 *
 * Most writes to a fan's match doc are ratings, mood taps and reactions, which
 * change no prediction: those return before any read.
 *
 * @param {object} args - Arguments.
 * @param {FirebaseFirestore.Firestore} args.db - Admin Firestore.
 * @param {string} args.uid - Fan's uid.
 * @param {string} args.groupId - Group id.
 * @param {string} args.season - Season key.
 * @param {string} args.matchId - Fixture id.
 * @param {object|null} args.before - Doc before the write.
 * @param {object|null} args.after - Doc after the write.
 * @param {function(object): Promise<*>} [args.schedule] - See voteQueue.js.
 * @param {function(object, string, string): Promise<boolean>} [args.isMember] -
 *   Membership check; the triggers pass a cached one.
 * @return {Promise<object>} `{ applied, reason?, keys? }`: what
 *   happened, for logging and tests.
 */
async function applyPredictionDelta({
  db, uid, groupId, season, matchId, before, after, schedule = null, isMember = hasGroupRole,
}) {
  const delta = contributionDelta(before, after);
  if (delta.size === 0) return { applied: false, reason: "no-change" };

  if (!(await isMember(db, groupId, uid))) {
    return { applied: false, reason: "not-member" };
  }

  await queueVotes({ db, groupId, season, matchId, deltas: { predictions: delta }, schedule });
  return { applied: true, keys: delta.size };
}

/**
 * Match ids the nightly job rebuilds: finished, recent, and after the switch.
 *
 * @param {Map<string, object>} fixtures - Finished fixtures by id.
 * @param {number} nowSeconds - Run time.
 * @return {Set<string>} Fixture ids.
 */
function rebuildMatchIds(fixtures, nowSeconds) {
  const since = Math.max(nowSeconds - REBUILD_WINDOW_SECONDS, SERVER_AGGREGATE_SINCE);
  const ids = new Set();
  for (const [id, data] of fixtures) {
    const ts = Number(data.timestamp) || 0;
    if (ts >= since && ts <= nowSeconds) ids.add(id);
  }
  return ids;
}

/**
 * Overwrites any rebuilt aggregate that differs from what's stored.
 *
 * Absolute, like the XP reconcile: a set without merge, so stale keys go too.
 * Only for finished matches, which nobody can still vote on, so there's no
 * live increment to race.
 *
 * @param {object} args - Arguments.
 * @param {FirebaseFirestore.Firestore} args.db - Admin Firestore.
 * @param {string} args.season - Season key.
 * @param {Map<string, Map<string, number>>} args.rebuilt - `${groupId}|${matchId}`
 *   -> flattened counts. Include empty maps for matches with no votes.
 * @param {boolean} [args.dryRun] - Compare only.
 * @return {Promise<number>} How many docs were (or would be) rewritten.
 */
async function writeRebuiltAggregates({ db, season, rebuilt, dryRun = false }) {
  let fixed = 0;
  for (const [key, counts] of rebuilt) {
    const [groupId, matchId] = key.split("|");
    const ref = predictionsRef(db, groupId, season, matchId);
    const snap = await ref.get();
    const stored = flattenAggregate(snap.exists ? snap.data() : null);
    if (sameAggregate(stored, counts)) continue;
    // Nothing stored and nothing to store: no doc needed.
    if (!snap.exists && counts.size === 0) continue;
    fixed++;
    if (!dryRun) await ref.set(toNested(counts));
  }
  return fixed;
}

module.exports = {
  SERVER_AGGREGATE_SINCE,
  REBUILD_WINDOW_SECONDS,
  hasGroupRole,
  cachedGroupRole,
  applyPredictionDelta,
  rebuildMatchIds,
  writeRebuiltAggregates,
};

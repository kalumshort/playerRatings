/**
 * The vote queue: how a match's shared totals stay cheap and correct however
 * many fans are in.
 *
 * Every vote used to be added straight onto the shared totals. Each change to
 * those docs is sent to (and billed for) every open match page, so the cost
 * grew with the square of the crowd, and thousands of fans writing one doc is
 * more than Firestore accepts.
 *
 * Now a vote is added to one of BUCKETS small docs nobody listens to, and one
 * publish per match at most every WINDOW_MS adds the buckets to the totals:
 *
 *   voteQueue/{group__season__match}                  when to publish next
 *   voteQueue/{...}/voteBuckets/{0..19}               votes waiting, as deltas
 *   groups/{g}/seasons/{s}/matchPulse/{m}             the one small doc a live
 *                                                     match page listens to
 *
 * A quiet match still updates at once: the first vote after a gap publishes
 * straight away, and only votes close behind it wait. Emptying the buckets and
 * adding them to the totals is one transaction, so a vote is counted once.
 */
const { FieldValue } = require("firebase-admin/firestore");

const { toNested } = require("./predictionAggregate");
const { sumBuckets, applyDeltas, buildPulse } = require("./pulse");

const BUCKETS = 20;
const WINDOW_MS = 15 * 1000;
/** How late a queued publish may be before another vote takes over from it. */
const LATE_MS = 20 * 1000;
/** gRPC codes meaning the clock changed under us: not found, already exists, failed precondition, aborted. */
const CLOCK_MOVED = [5, 6, 9, 10];

const matchKey = ({ groupId, season, matchId }) => `${groupId}__${season}__${matchId}`;
const queueRef = (db, k) => db.collection("voteQueue").doc(matchKey(k));
const seasonRef = (db, k) =>
  db.collection("groups").doc(String(k.groupId)).collection("seasons").doc(String(k.season));
const keyOf = (k) => ({
  groupId: String(k.groupId),
  season: String(k.season),
  matchId: String(k.matchId),
});

/**
 * Adds deltas to the queue and makes sure a publish is coming.
 *
 * @param {object} args - Arguments.
 * @param {FirebaseFirestore.Firestore} args.db - Admin Firestore.
 * @param {string} args.groupId - Group id.
 * @param {string} args.season - Season key.
 * @param {string} args.matchId - Fixture id.
 * @param {Object<string, Map<string, number>>} args.deltas - kind -> path -> delta.
 *   Kinds: live, moods, reactions, predictions, motm, ratings (`<id>.s`/`<id>.r`).
 * @param {function(object): Promise<*>} [args.schedule] - Called after the vote
 *   is stored; see createScheduler. Left out, nothing publishes (tests, drains).
 * @return {Promise<boolean>} Whether anything was queued.
 */
async function queueVotes({ db, deltas, schedule = null, ...rest }) {
  const k = keyOf(rest);
  const d = {};
  for (const [kind, delta] of Object.entries(deltas)) {
    if (!delta || delta.size === 0) continue;
    d[kind] = Object.fromEntries([...delta].map(([path, by]) => [path, FieldValue.increment(by)]));
  }
  if (Object.keys(d).length === 0) return false;

  const bucket = String(Math.floor(Math.random() * BUCKETS));
  await queueRef(db, k).collection("voteBuckets").doc(bucket).set({ ...k, d }, { merge: true });
  if (schedule) await schedule(k);
  return true;
}

/**
 * Empties a match's buckets into its totals and refreshes what fans see.
 *
 * @param {object} args - `{ db, groupId, season, matchId, now }`.
 * @return {Promise<object>} `{ published, buckets }`.
 */
async function publishMatch({ db, now = Date.now, ...rest }) {
  const k = keyOf(rest);
  const base = seasonRef(db, k);

  return db.runTransaction(async (tx) => {
    const buckets = await tx.get(queueRef(db, k).collection("voteBuckets"));
    if (buckets.empty) return { published: false, buckets: 0 };
    const sums = sumBuckets(buckets.docs.map((b) => b.data().d));

    // Reads first: a Firestore transaction can't read after it writes.
    const ratingsRef = base.collection("playerRatings").doc(k.matchId);
    const liveRefs = ["livePlayerStats", "fixtureMoods", "eventsReactions"]
      .map((c) => base.collection(c).doc(k.matchId));
    const touchesLive = Boolean(sums.live || sums.moods || sums.reactions);
    const [live, moods, reactions, fixture] = touchesLive ?
      await tx.getAll(...liveRefs, db.doc(`fixtures/${k.season}/fixtures/${k.matchId}`)) :
      [];
    const ratings = sums.ratings ? await tx.get(ratingsRef) : null;
    // Matches rated before the per-player map existed: build it once, from
    // the docs that hold the same numbers.
    const oldPlayers = ratings && !ratings.get("players") ?
      await tx.get(ratingsRef.collection("players")) :
      null;

    const add = (ref, delta) =>
      tx.set(ref, toNested(delta, (v) => FieldValue.increment(v)), { merge: true });

    if (sums.predictions) add(base.collection("predictions").doc(k.matchId), sums.predictions);

    if (touchesLive) {
      const next = [live, moods, reactions].map((snap, i) =>
        applyDeltas(snap.data(), sums[["live", "moods", "reactions"][i]]));
      if (sums.live) add(liveRefs[0], sums.live);
      if (sums.moods) add(liveRefs[1], sums.moods);
      if (sums.reactions) add(liveRefs[2], sums.reactions);
      tx.set(base.collection("matchPulse").doc(k.matchId), buildPulse({
        live: next[0],
        moods: next[1],
        reactions: next[2],
        minute: Number(fixture.get("fixture.status.elapsed")),
        publishedAt: now(),
      }));
    }

    if (sums.ratings) {
      const byPlayer = new Map();
      for (const [path, by] of sums.ratings) {
        const [playerId, field] = path.split(".");
        const t = byPlayer.get(playerId) ?? { s: 0, r: 0 };
        t[field] += by;
        byPlayer.set(playerId, t);
      }
      const players = {};
      oldPlayers?.docs.forEach((doc) => {
        players[doc.id] = {
          totalSubmits: Number(doc.get("totalSubmits")) || 0,
          totalRating: Number(doc.get("totalRating")) || 0,
        };
      });
      for (const [playerId, { s, r }] of byPlayer) {
        const inc = { totalSubmits: FieldValue.increment(s), totalRating: FieldValue.increment(r) };
        tx.set(ratingsRef.collection("players").doc(playerId), inc, { merge: true });
        tx.set(base.collection("players").doc(playerId).collection("matches").doc(k.matchId), inc, { merge: true });
        tx.set(base.collection("players").doc(playerId), inc, { merge: true });
        players[playerId] = oldPlayers ?
          {
            totalSubmits: (players[playerId]?.totalSubmits ?? 0) + s,
            totalRating: (players[playerId]?.totalRating ?? 0) + r,
          } :
          inc;
      }
      tx.set(ratingsRef, { players }, { merge: true });
    }
    if (sums.motm) add(ratingsRef, sums.motm);

    buckets.docs.forEach((b) => tx.delete(b.ref));
    return { published: true, buckets: buckets.size };
  });
}

/**
 * Decides, for each queued vote, whether to publish now, later, or not at all
 * because a publish is already on its way.
 *
 * @param {object} args - Arguments.
 * @param {FirebaseFirestore.Firestore} args.db - Admin Firestore.
 * @param {function(object, number): Promise<void>} args.enqueue - Runs
 *   runPublishTask for a match at a given time (Cloud Tasks in production).
 * @param {object} args.logger - console-compatible logger.
 * @param {function(): number} [args.now] - Clock, for tests.
 * @return {function(object): Promise<string>} The scheduler: resolves to
 *   "published", "scheduled", "queued" or "failed". Never rejects.
 */
function createScheduler({ db, enqueue, logger, now = Date.now }) {
  // Matches this instance knows have a publish coming, and when. Saves the
  // read below for nearly every vote in a busy match.
  const coming = new Map();
  // Decisions being made right now, by match. Votes that arrive meanwhile wait
  // for that one rather than all fighting over the same clock doc.
  const deciding = new Map();

  const decide = (clock, t) => {
    const nextAt = Number(clock?.nextAt) || 0;
    const scheduledFor = Number(clock?.scheduledFor) || 0;
    if (scheduledFor && t < scheduledFor + LATE_MS) return { action: "queued", at: scheduledFor };
    if (t >= nextAt) return { action: "now" };
    return { action: "later", at: nextAt };
  };

  // Decides, and records it on the clock only if nobody else has moved it
  // since it was read. No transaction: those lock the doc, and this is the one
  // doc every instance wants at the same moment.
  const claim = async (k, t) => {
    const ref = queueRef(db, k);
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const snap = await ref.get();
      const plan = decide(snap.data(), t);
      if (plan.action === "queued") return plan;
      const clock = plan.action === "now" ?
        { ...k, nextAt: t + WINDOW_MS, scheduledFor: null } :
        { ...k, nextAt: plan.at, scheduledFor: plan.at };
      try {
        if (snap.exists) await ref.update(clock, { lastUpdateTime: snap.updateTime });
        else await ref.create(clock);
        return plan;
      } catch (error) {
        if (!CLOCK_MOVED.includes(error.code)) throw error;
      }
    }
    throw new Error("publish clock too busy");
  };

  const later = async (k, at) => {
    try {
      await enqueue(k, at);
      coming.set(matchKey(k), at);
      return "scheduled";
    } catch (error) {
      // No queue is slower and dearer, never wrong: publish here instead.
      logger.error("[votes] publish not queued, publishing now", { ...k, error: error.message });
      await runPublishTask({ db, now, ...k });
      return "published";
    }
  };

  const attempt = async (k) => {
    const t = now();
    const plan = await claim(k, t);
    if (plan.action === "queued") {
      coming.set(matchKey(k), plan.at);
      return "queued";
    }
    if (plan.action === "later") return later(k, plan.at);
    try {
      await publishMatch({ db, now, ...k });
      return "published";
    } catch (error) {
      logger.warn("[votes] publish failed, queueing another", { ...k, error: error.message });
      const at = t + WINDOW_MS;
      await queueRef(db, k).set({ ...k, nextAt: at, scheduledFor: at });
      return later(k, at);
    }
  };

  return async (raw) => {
    const k = keyOf(raw);
    const key = matchKey(k);
    try {
      for (;;) {
        // A second's margin: this vote was stored before that publish begins.
        if ((coming.get(key) ?? 0) > now() + 1000) return "queued";
        const other = deciding.get(key);
        if (!other) break;
        // One still to run will include this vote. One that has just run may
        // have missed it, so decide again.
        if ((await other.catch(() => "published")) !== "published") return "queued";
      }
      if (coming.size > 500) coming.clear();
      const mine = attempt(k).finally(() => deciding.delete(key));
      deciding.set(key, mine);
      return await mine;
    } catch (error) {
      // The vote is stored. The next one, or the nightly drain, publishes it.
      logger.error("[votes] publish not arranged", { ...k, error: error.message });
      return "failed";
    }
  };
}

/**
 * A queued publish. The clock is reset before the buckets are read, so a vote
 * stored while this runs either makes this publish or schedules the next.
 *
 * @param {object} args - `{ db, groupId, season, matchId, now }`.
 * @return {Promise<object>} publishMatch's result.
 */
async function runPublishTask({ db, now = Date.now, ...rest }) {
  const k = keyOf(rest);
  await queueRef(db, k).set({ ...k, nextAt: now() + WINDOW_MS, scheduledFor: null });
  return publishMatch({ db, now, ...k });
}

/**
 * Publishes anything still waiting, then forgets matches quiet for a day. Run
 * before the nightly rebuild: a vote left in a bucket would otherwise be added
 * on top of totals that already include it.
 *
 * @param {object} args - `{ db, now, logger }`.
 * @return {Promise<number>} Matches published.
 */
async function drainVoteQueues({ db, now = Date.now, logger = console }) {
  const waiting = await db.collectionGroup("voteBuckets").select("groupId", "season", "matchId").get();
  const matches = new Map(waiting.docs.map((d) => [matchKey(d.data()), keyOf(d.data())]));
  let published = 0;
  for (const k of matches.values()) {
    try {
      if ((await publishMatch({ db, now, ...k })).published) published += 1;
    } catch (error) {
      logger.error?.("[votes] nightly publish failed", { ...k, error: error.message });
    }
  }
  const old = await db.collection("voteQueue").where("nextAt", "<", now() - 24 * 60 * 60 * 1000).limit(400).get();
  if (!old.empty) {
    const batch = db.batch();
    old.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
  return published;
}

module.exports = {
  BUCKETS,
  WINDOW_MS,
  LATE_MS,
  matchKey,
  queueVotes,
  publishMatch,
  createScheduler,
  runPublishTask,
  drainVoteQueues,
};

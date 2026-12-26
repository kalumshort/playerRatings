/**
 * Transfer polls: the Firestore side. The pure rules are in ./polls.js.
 */
const { FieldValue, Timestamp } = require("firebase-admin/firestore");

const { hasGroupRole } = require("../gamification/predictionStore");
const { isClubGroup } = require("../helperFunctions");
const { optedIn, sendTo, memberUidsFor } = require("../notifications/notify");
const {
  DAY_MS,
  POLL_DAYS,
  pickTransfers,
  sameTally,
  tallyFromVotes,
  voteDelta,
} = require("./polls");

const SITE_URL = process.env.SITE_URL || "https://11votes.com";
/** The nightly repair looks back this far. */
const REBUILD_DAYS = 60;
const ALREADY_EXISTS = 6;

const pollRef = (db, groupId, pollId) =>
  db.collection("groups").doc(String(groupId)).collection("polls").doc(String(pollId));

/**
 * Applies one vote doc's change to its poll's totals. Ignores votes from
 * non-members and votes on polls that don't exist; the rules already refuse
 * both, so this only matters for writes that bypassed them.
 *
 * @param {object} args - Arguments.
 * @param {FirebaseFirestore.Firestore} args.db - Admin Firestore.
 * @param {string} args.uid - Voter.
 * @param {string} args.groupId - Club.
 * @param {string} args.pollId - Poll.
 * @param {object|null} args.before - Vote before.
 * @param {object|null} args.after - Vote after.
 * @return {Promise<object>} `{ applied, reason? }`.
 */
async function applyPollVote({ db, uid, groupId, pollId, before, after }) {
  const ref = pollRef(db, groupId, pollId);
  const poll = await ref.get();
  if (!poll.exists) return { applied: false, reason: "no-poll" };

  const delta = voteDelta(poll.get("kind"), before, after);
  if (Object.keys(delta).length === 0) return { applied: false, reason: "no-change" };

  // A withdrawn vote (after === null) is applied without a role check: the
  // vote being removed was counted when the fan was a member.
  if (after && !(await hasGroupRole(db, groupId, uid))) {
    return { applied: false, reason: "not-member" };
  }

  const update = { updatedAt: FieldValue.serverTimestamp() };
  for (const [path, amount] of Object.entries(delta)) {
    update[path] = FieldValue.increment(amount);
  }
  await ref.update(update);
  return { applied: true };
}

/**
 * The public club hubs, as `{ id, slug, name, clubId }`.
 * @param {FirebaseFirestore.Firestore} db - Admin Firestore.
 * @return {Promise<object[]>} Hubs.
 */
async function activeClubHubs(db) {
  const snap = await db.collection("groups").get();
  return snap.docs
    .filter((doc) => {
      const data = doc.data() || {};
      return isClubGroup(doc.id, data) &&
        data.status !== "archived" &&
        data.isPublic !== false &&
        Boolean(data.slug);
    })
    .map((doc) => ({
      id: doc.id,
      slug: doc.get("slug"),
      name: doc.get("name") || doc.get("groupName") || "",
      clubId: String(doc.get("groupClubId") ?? doc.id),
    }));
}

/**
 * Creates "rate the signing" and "good business?" polls from each club's
 * transfer feed, and tells the club's fans about new signings.
 *
 * Idempotent: poll ids come from the move itself (pollIdFor), and create()
 * refuses a doc that exists, so rerunning the job, or the feed listing a move
 * twice, adds nothing.
 *
 * @param {object} args - Arguments.
 * @param {FirebaseFirestore.Firestore} args.db - Admin Firestore.
 * @param {string} args.season - Current season key.
 * @param {Function} args.fetchTransfers - (clubId) => feed array.
 * @param {object} [args.logger] - Functions logger.
 * @param {number} [args.nowMs] - Current time.
 * @param {boolean} [args.notify] - Send the new-signing pushes.
 * @return {Promise<object>} `{ clubs, created, failed, sent }`.
 */
async function syncTransferPolls({
  db,
  season,
  fetchTransfers,
  logger,
  nowMs = Date.now(),
  notify = true,
}) {
  const hubs = await activeClubHubs(db);
  const summary = { clubs: hubs.length, created: 0, failed: 0, sent: 0 };

  for (const hub of hubs) {
    try {
      const [feed, rated] = await Promise.all([
        fetchTransfers(hub.clubId),
        db.collection("groups").doc(hub.id)
          .collection("seasons").doc(String(season))
          .collection("players").select().get(),
      ]);
      const notableIds = new Set(rated.docs.map((doc) => doc.id));
      const moves = pickTransfers(feed, hub.clubId, { nowMs, notableIds });

      const created = [];
      for (const move of moves) {
        const { pollId, ...fields } = move;
        try {
          await pollRef(db, hub.id, pollId).create({
            ...fields,
            source: "feed",
            season: String(season),
            totalVotes: 0,
            scoreSum: 0,
            tally: {},
            closed: false,
            createdAt: Timestamp.fromMillis(nowMs),
            closesAt: Timestamp.fromMillis(nowMs + POLL_DAYS * DAY_MS),
          });
          created.push(move);
        } catch (error) {
          if (error.code !== ALREADY_EXISTS) throw error;
        }
      }
      summary.created += created.length;

      const signings = created.filter((move) => move.kind === "rate");
      if (notify && signings.length > 0) {
        summary.sent += await announceSignings(db, hub, signings, logger);
      }
    } catch (error) {
      summary.failed += 1;
      logger?.error?.(`[transfers] ${hub.slug} failed`, error.message);
    }
  }

  logger?.info?.("[transfers] sync complete", summary);
  return summary;
}

/**
 * One push per club per run, however many signings landed.
 * @param {FirebaseFirestore.Firestore} db - Admin Firestore.
 * @param {object} hub - The club.
 * @param {object[]} signings - New "rate" polls.
 * @param {object} [logger] - Functions logger.
 * @return {Promise<number>} Sent.
 */
async function announceSignings(db, hub, signings, logger) {
  const uids = await optedIn(db, await memberUidsFor(db, hub.id), "transfers");
  if (uids.length === 0) return 0;
  const [first] = signings;
  const title = signings.length === 1 ?
    `New signing: ${first.playerName}` :
    `${signings.length} new signings at ${hub.name}`;
  const body = signings.length === 1 ?
    `Good business? Rate the signing out of 10 and see what ${hub.name} fans think.` :
    `${signings.map((s) => s.playerName).join(", ")}. Rate each one out of 10.`;
  return sendTo(db, uids, {
    title,
    body: body.slice(0, 180),
    link: `${SITE_URL}/${hub.slug}/transfers`,
    tag: `transfers-${hub.id}-${first.pollId}`,
  }, logger);
}

/**
 * Writes an admin-made poll ("should we sign him?" mostly).
 * @param {object} args - Arguments.
 * @param {FirebaseFirestore.Firestore} args.db - Admin Firestore.
 * @param {string} args.groupId - Club.
 * @param {object} args.input - Output of cleanPollInput.
 * @param {string} args.season - Current season key.
 * @param {number} [args.nowMs] - Current time.
 * @return {Promise<string>} The new poll id.
 */
async function createAdminPoll({ db, groupId, input, season, nowMs = Date.now() }) {
  const ref = db.collection("groups").doc(String(groupId)).collection("polls").doc();
  await ref.create({
    kind: input.kind,
    playerId: input.playerId,
    playerName: input.playerName,
    date: new Date(nowMs).toISOString().slice(0, 10),
    fee: input.fee,
    otherClub: { id: null, name: input.otherClubName, logo: null },
    source: "admin",
    season: String(season),
    totalVotes: 0,
    scoreSum: 0,
    tally: {},
    closed: false,
    createdAt: Timestamp.fromMillis(nowMs),
    closesAt: Timestamp.fromMillis(nowMs + input.days * DAY_MS),
  });
  return ref.id;
}

/**
 * Recounts recent polls from their votes and fixes any that drifted (a
 * trigger that failed, or ran twice). Only members' votes count.
 * @param {object} args - Arguments.
 * @param {FirebaseFirestore.Firestore} args.db - Admin Firestore.
 * @param {number} [args.nowMs] - Current time.
 * @return {Promise<number>} Polls fixed.
 */
async function rebuildPollTallies({ db, nowMs = Date.now() }) {
  const since = Timestamp.fromMillis(nowMs - REBUILD_DAYS * DAY_MS);
  const groups = await db.collection("groups").select().get();
  let fixed = 0;

  for (const group of groups.docs) {
    const polls = await group.ref.collection("polls").where("createdAt", ">=", since).get();
    if (polls.empty) continue;
    const members = new Set(await memberUidsFor(db, group.id));

    for (const poll of polls.docs) {
      const votes = await poll.ref.collection("votes").get();
      const counted = votes.docs.filter((doc) => members.has(doc.id)).map((doc) => doc.data());
      const rebuilt = tallyFromVotes(poll.get("kind"), counted);
      if (sameTally(rebuilt, poll.data())) continue;
      await poll.ref.update({
        totalVotes: rebuilt.totalVotes,
        scoreSum: rebuilt.scoreSum,
        tally: rebuilt.tally,
        updatedAt: FieldValue.serverTimestamp(),
      });
      fixed += 1;
    }
  }
  return fixed;
}

module.exports = {
  applyPollVote,
  activeClubHubs,
  syncTransferPolls,
  createAdminPoll,
  rebuildPollTallies,
  pollRef,
};

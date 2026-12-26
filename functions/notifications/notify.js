/**
 * Push notifications for matchday milestones.
 *
 * The live poller calls processMatchMilestones for each fixture it refreshes;
 * a 15-minute job calls processClosingSoon. Neither is a Firestore trigger:
 * the poller rewrites every in-window fixture each minute, so a trigger would
 * fire thousands of times a matchday (see the note on standingsRefreshTargets
 * in index.js).
 *
 * Exactly once: each milestone is claimed on the fixture doc
 * (`notify.<milestone>`) in a transaction before anything is sent. Whichever
 * run sets it first sends; every later run, and any overlapping run, sees it
 * claimed and stops. A crash between claim and send loses that one push,
 * which is the right way round: a missed nudge is better than a repeated one.
 *
 * Who receives it: members (any role) of every active hub for either club in
 * the fixture, who have turned push on (`users/{uid}.pushEnabled`) and not
 * turned that milestone off (`users/{uid}.notificationPrefs.<milestone>`).
 * Tokens live at `users/{uid}/pushTokens/{token}`, written by the client.
 */

const { FieldValue } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");
const {
  detectMatchMilestones,
  isClosingSoonDue,
  isResultDue,
  madePredictions,
  resultMessage,
  messageFor,
} = require("./milestones");
const { computePredictionPoints } = require("../gamification/predictionPoints");

const { inQuietHours } = require("./quietHours");

const SITE_URL = process.env.SITE_URL || "https://11votes.com";
const FCM_BATCH = 500; // sendEachForMulticast's limit
const GET_ALL_BATCH = 100;

// Errors that mean a token will never work again. Anything else (quota,
// server errors) is transient and the token is kept.
const DEAD_TOKEN_CODES = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
]);

/**
 * Splits a list into runs of `size`.
 * @param {Array} list - Items.
 * @param {number} size - Run length.
 * @return {Array<Array>} The runs.
 */
const chunk = (list, size) => {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};

/**
 * Claims milestones on the fixture doc, in a transaction.
 * @param {object} db - Firestore.
 * @param {object} fixtureRef - The fixture doc.
 * @param {Function} pick - (data, claimed) → {send, skip}: what to claim.
 * @return {Promise<{data: ?object, won: string[]}>} The doc data, and which
 *     of the `send` milestones this call won.
 */
async function claim(db, fixtureRef, pick) {
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(fixtureRef);
    if (!snap.exists) return { data: null, won: [] };
    const data = snap.data();
    const { send, skip } = pick(data, data.notify || {});
    const toClaim = [...send, ...skip];
    if (toClaim.length === 0) return { data, won: [] };

    const update = {};
    for (const key of toClaim) update[`notify.${key}`] = FieldValue.serverTimestamp();
    tx.update(fixtureRef, update);
    return { data, won: send };
  });
}

/**
 * Active hubs (public clubs and private clubs) for either team.
 * @param {object} db - Firestore.
 * @param {object} fixture - Fixture doc data.
 * @return {Promise<object[]>} Group docs, with id.
 */
async function hubsForFixture(db, fixture) {
  const ids = [
    fixture?.teams?.home?.id ?? fixture?.homeTeamId,
    fixture?.teams?.away?.id ?? fixture?.awayTeamId,
  ].filter((id) => id !== undefined && id !== null);
  if (ids.length === 0) return [];

  // groupClubId is a string on docs the reconcile made, a number on some older
  // ones. `in` takes mixed types, so ask for both rather than miss a hub.
  const values = [...new Set(ids.flatMap((id) => [String(id), Number(id)]))];
  const snap = await db.collection("groups").where("groupClubId", "in", values).get();

  return snap.docs
    .map((doc) => ({ id: doc.id, ...doc.data() }))
    .filter((g) => g.status !== "archived" && g.slug);
}

/**
 * Every member of a group, whatever their role.
 * @param {object} db - Firestore.
 * @param {string} groupId - Group id.
 * @return {Promise<string[]>} uids.
 */
async function memberUids(db, groupId) {
  const base = db.collection("groupUsers").doc(String(groupId));
  const snaps = await Promise.all(
    ["members", "admins", "owners"].map((role) =>
      base.collection(role).select().get(),
    ),
  );
  return snaps.flatMap((s) => s.docs.map((d) => d.id));
}

/**
 * The uids, from those given, who want this milestone pushed.
 * @param {object} db - Firestore.
 * @param {string[]} uids - Candidates.
 * @param {string} milestone - Milestone / preference key.
 * @param {Date} [now] - For tests; quiet hours are checked against it.
 * @return {Promise<string[]>} uids with push on, the milestone not off, and
 *   not inside their quiet hours.
 */
async function optedIn(db, uids, milestone, now = new Date()) {
  const out = [];
  for (const batch of chunk(uids, GET_ALL_BATCH)) {
    const refs = batch.map((uid) => db.collection("users").doc(uid));
    const docs = await db.getAll(...refs, { fieldMask: ["pushEnabled", "notificationPrefs", "pushQuietHours"] });
    for (const doc of docs) {
      const data = doc.data() || {};
      if (data.pushEnabled !== true) continue;
      if (data.notificationPrefs?.[milestone] === false) continue;
      // Skipped, not queued: a nudge that lands after the moment has gone
      // ("ratings are open") is worse than none.
      if (inQuietHours(data.pushQuietHours, now)) continue;
      out.push(doc.id);
    }
  }
  return out;
}

/**
 * Fans who've already called this match don't need "predictions close soon".
 * @param {object} db - Firestore.
 * @param {string[]} uids - Candidates.
 * @param {string} groupId - The hub they're in.
 * @param {string} season - Season key.
 * @param {string} matchId - Fixture id.
 * @return {Promise<string[]>} uids with no call on the match yet.
 */
async function withoutPredictions(db, uids, groupId, season, matchId) {
  const out = [];
  for (const batch of chunk(uids, GET_ALL_BATCH)) {
    const refs = batch.map((uid) =>
      db.doc(`users/${uid}/groups/${groupId}/seasons/${season}/matches/${matchId}`),
    );
    const docs = await db.getAll(...refs);
    docs.forEach((doc, i) => {
      const d = doc.data() || {};
      if (!d.result && !d.ScorePrediction && !d.preMatchMotm) out.push(batch[i]);
    });
  }
  return out;
}

/**
 * Every push token for these fans.
 * @param {object} db - Firestore.
 * @param {string[]} uids - Recipients.
 * @return {Promise<Array<{token: string, ref: object}>>} Tokens and their docs.
 */
async function tokensFor(db, uids) {
  const lists = await Promise.all(
    uids.map((uid) => db.collection("users").doc(uid).collection("pushTokens").get()),
  );
  return lists.flatMap((snap) =>
    snap.docs.map((doc) => ({ token: doc.data().token || doc.id, ref: doc.ref })),
  );
}

/**
 * Sends one notification to many tokens, removing tokens FCM says are dead.
 * @param {Array<{token: string, ref: object}>} tokens - Where to send.
 * @param {object} message - {title, body, link, tag}.
 * @param {object} logger - Functions logger.
 * @return {Promise<{sent: number, dead: number}>} Counts.
 */
async function send(tokens, { title, body, link, tag }, logger) {
  let sent = 0;
  let dead = 0;
  for (const batch of chunk(tokens, FCM_BATCH)) {
    const res = await getMessaging().sendEachForMulticast({
      tokens: batch.map((t) => t.token),
      webpush: {
        notification: { title, body, icon: "/icon.png", tag, renotify: false },
        fcmOptions: { link },
      },
      data: { link, tag },
    });
    sent += res.successCount;
    const cleanup = [];
    res.responses.forEach((r, i) => {
      if (!r.success && DEAD_TOKEN_CODES.has(r.error?.code)) {
        dead++;
        cleanup.push(batch[i].ref.delete());
      }
    });
    await Promise.allSettled(cleanup);
  }
  logger?.info?.(`[notify] ${tag}: ${sent} sent, ${dead} dead tokens removed`);
  return { sent, dead };
}

/**
 * Fan a milestone out to every hub for the fixture.
 * A fan in two hubs for the same match (a private club and the public one)
 * hears about it once.
 * @param {object} db - Firestore.
 * @param {object} fixture - Fixture doc data.
 * @param {string} matchId - Fixture id.
 * @param {string} milestone - Milestone key.
 * @param {object} logger - Functions logger.
 * @param {object} [options] - {season}, needed for closing-soon.
 * @return {Promise<number>} Notifications sent.
 */
async function fanOut(db, fixture, matchId, milestone, logger, { season } = {}) {
  const hubs = await hubsForFixture(db, fixture);
  const told = new Set();
  let total = 0;

  // Public hubs first, so a fan in both gets the link to the public page.
  hubs.sort((a, b) => Number(b.isPublic === true) - Number(a.isPublic === true));

  for (const hub of hubs) {
    const members = (await memberUids(db, hub.id)).filter((uid) => !told.has(uid));
    if (members.length === 0) continue;

    let recipients = await optedIn(db, members, milestone);
    if (milestone === "closingSoon" && season) {
      recipients = await withoutPredictions(db, recipients, hub.id, season, matchId);
    }
    if (recipients.length === 0) continue;
    recipients.forEach((uid) => told.add(uid));

    const tokens = await tokensFor(db, recipients);
    if (tokens.length === 0) continue;

    const { title, body } = messageFor(milestone, fixture, hub.name);
    const { sent } = await send(
      tokens,
      {
        title,
        body,
        link: `${SITE_URL}/${hub.slug}/fixture/${matchId}`,
        tag: `${matchId}-${milestone}`,
      },
      logger,
    );
    total += sent;
  }
  return total;
}

/**
 * Called by the live poller after it refreshes a fixture.
 * Never throws: a notification problem must not fail the poll.
 * @param {object} db - Firestore.
 * @param {object} fixtureRef - The fixture doc.
 * @param {object} logger - Functions logger.
 * @return {Promise<void>}
 */
async function processMatchMilestones(db, fixtureRef, logger) {
  try {
    const { data, won } = await claim(db, fixtureRef, detectMatchMilestones);
    if (!data || won.length === 0) return;
    for (const milestone of won) {
      await fanOut(db, data, fixtureRef.id, milestone, logger);
    }
  } catch (error) {
    logger?.error?.(`[notify] milestones failed for ${fixtureRef.id}`, error);
  }
}

/**
 * Called every 15 minutes for fixtures kicking off in the next two hours.
 * Never throws.
 * @param {object} db - Firestore.
 * @param {object} fixtureRef - The fixture doc.
 * @param {string} season - Season key, for the per-user match docs.
 * @param {number} nowSeconds - Unix seconds.
 * @param {object} logger - Functions logger.
 * @return {Promise<void>}
 */
async function processClosingSoon(db, fixtureRef, season, nowSeconds, logger) {
  try {
    const { data, won } = await claim(db, fixtureRef, (doc, claimed) => ({
      send: isClosingSoonDue(doc, claimed, nowSeconds) ? ["closingSoon"] : [],
      skip: [],
    }));
    if (!data || won.length === 0) return;
    await fanOut(db, data, fixtureRef.id, "closingSoon", logger, { season });
  } catch (error) {
    logger?.error?.(`[notify] closing-soon failed for ${fixtureRef.id}`, error);
  }
}

/**
 * The next-morning result: each fan who called the match hears what their
 * calls earned. Personal, so one send per fan rather than one per hub.
 *
 * A fan in two hubs for the same match hears once, scored against the first
 * hub's club (public hubs first, as in fanOut).
 *
 * @param {object} db - Firestore.
 * @param {object} fixture - Fixture doc data.
 * @param {string} matchId - Fixture id.
 * @param {string} season - Season key, for the per-user match docs.
 * @param {object} logger - Functions logger.
 * @return {Promise<number>} Notifications sent.
 */
async function fanOutResults(db, fixture, matchId, season, logger) {
  const hubs = await hubsForFixture(db, fixture);
  hubs.sort((a, b) => Number(b.isPublic === true) - Number(a.isPublic === true));
  const told = new Set();
  let total = 0;

  for (const hub of hubs) {
    const members = (await memberUids(db, hub.id)).filter((uid) => !told.has(uid));
    if (members.length === 0) continue;
    const recipients = await optedIn(db, members, "result");

    for (const batch of chunk(recipients, GET_ALL_BATCH)) {
      const refs = batch.map((uid) =>
        db.doc(`users/${uid}/groups/${hub.id}/seasons/${season}/matches/${matchId}`),
      );
      const docs = await db.getAll(...refs);

      for (const [i, doc] of docs.entries()) {
        const uid = batch[i];
        const data = doc.data();
        if (!madePredictions(data)) continue;
        told.add(uid);

        const scored = computePredictionPoints(data, fixture, hub.groupClubId ?? hub.id);
        if (!scored.resolved) continue;

        const tokens = await tokensFor(db, [uid]);
        if (tokens.length === 0) continue;
        const { title, body } = resultMessage(fixture, scored);
        const { sent } = await send(
          tokens,
          {
            title,
            body,
            link: `${SITE_URL}/${hub.slug}/fans`,
            tag: `${matchId}-result`,
          },
          null,
        );
        total += sent;
      }
    }
  }
  logger?.info?.(`[notify] ${matchId}-result: ${total} sent`);
  return total;
}

/**
 * Called once each morning for fixtures that finished in the last day.
 * Never throws.
 * @param {object} db - Firestore.
 * @param {object} fixtureRef - The fixture doc.
 * @param {string} season - Season key.
 * @param {number} nowSeconds - Unix seconds.
 * @param {object} logger - Functions logger.
 * @return {Promise<void>}
 */
async function processResult(db, fixtureRef, season, nowSeconds, logger) {
  try {
    const { data, won } = await claim(db, fixtureRef, (doc, claimed) => ({
      send: isResultDue(doc, claimed, nowSeconds) ? ["result"] : [],
      skip: [],
    }));
    if (!data || won.length === 0) return;
    await fanOutResults(db, data, fixtureRef.id, season, logger);
  } catch (error) {
    logger?.error?.(`[notify] result failed for ${fixtureRef.id}`, error);
  }
}

/**
 * Sends one message to the given fans' devices.
 * @param {object} db - Firestore.
 * @param {string[]} uids - Recipients, already filtered by optedIn.
 * @param {object} message - {title, body, link, tag}.
 * @param {object} logger - Functions logger.
 * @return {Promise<number>} Notifications sent.
 */
async function sendTo(db, uids, message, logger) {
  const tokens = await tokensFor(db, uids);
  if (tokens.length === 0) return 0;
  return (await send(tokens, message, logger)).sent;
}

module.exports = {
  processMatchMilestones,
  processClosingSoon,
  processResult,
  sendTo,
  memberUidsFor: memberUids,
  // Exported for tests.
  claim,
  hubsForFixture,
  optedIn,
  withoutPredictions,
};

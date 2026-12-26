// The email jobs: Monday's weekly recap, the morning-of streak reminder, and
// unsubscribing. Sending goes through `send`, passed in, so tests capture the
// messages instead of calling Resend.
//
//   emailLog/{kind}_{uid}_{key}   one per email sent, so a re-run never doubles up
const { FieldValue } = require("firebase-admin/firestore");
const {
  FROM,
  MIN_STREAK,
  wantsEmail,
  unsubscribeUrl,
  kickoffMs,
  londonDate,
  weeklyRecapEmail,
  streakEmail,
} = require("./content");
const { seasonRowId } = require("../gamification/progressStore");

const LEAGUE_KEY = "premier-league";
const DAY_S = 24 * 60 * 60;

// Posts one email to Resend. Throws on a non-2xx, so the caller can release its claim.
const resendSender = (apiKey, fetchImpl = fetch) => async (message) => {
  const res = await fetchImpl("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(message),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
};

// The message Resend receives, with one-click unsubscribe headers (RFC 8058).
const toMessage = (email, content, unsubscribe, kind) => ({
  from: FROM,
  to: [email],
  subject: content.subject,
  html: content.html,
  text: content.text,
  headers: {
    "List-Unsubscribe": `<${unsubscribe}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  },
  tags: [{ name: "kind", value: kind }],
});

// Claims a send. False means it was already sent.
const claimSend = async (db, id) => {
  try {
    await db.collection("emailLog").doc(id).create({ sentAt: FieldValue.serverTimestamp() });
    return true;
  } catch (error) {
    if (error.code === 6 || /already exists/i.test(error.message)) return false;
    throw error;
  }
};

const optedInUsers = async (db, kind) => {
  const snap = await db.collection("users").where(`emailPrefs.${kind}`, "==", true).get();
  return snap.docs
    .map((d) => ({ uid: d.id, ...d.data() }))
    .filter((u) => wantsEmail(u, kind));
};

const hubIdOf = (user) => user.leagueTeams?.[LEAGUE_KEY] || null;

// Fixtures kicking off in [fromS, toS), earliest first.
const fixturesBetween = async (db, season, fromS, toS) => {
  const snap = await db
    .collection("fixtures").doc(String(season)).collection("fixtures")
    .where("timestamp", ">=", fromS)
    .where("timestamp", "<", toS)
    .orderBy("timestamp")
    .get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
};

const playsIn = (fixture, clubId) =>
  String(fixture.homeTeamId) === String(clubId) || String(fixture.awayTeamId) === String(clubId);

const makeGroupCache = (db) => {
  const cache = new Map();
  return async (id) => {
    if (!cache.has(id)) {
      const snap = await db.collection("groups").doc(String(id)).get();
      cache.set(id, snap.exists ? snap.data() : null);
    }
    return cache.get(id);
  };
};

// Sends one claimed email, releasing the claim if Resend refuses it.
const deliver = async (db, send, logId, message, summary, logger) => {
  if (!(await claimSend(db, logId))) {
    summary.skipped += 1;
    return;
  }
  try {
    await send(message);
    summary.sent += 1;
  } catch (error) {
    await db.collection("emailLog").doc(logId).delete().catch(() => {});
    summary.failed += 1;
    logger.warn("[email] send failed", { logId, error: error.message });
  }
};

// Monday morning: last week's XP and matches, the season so far, the next match.
const runWeeklyRecap = async (db, { send, secret, unsubscribeBase, season, now = new Date(), logger = console }) => {
  const summary = { candidates: 0, sent: 0, skipped: 0, failed: 0 };
  const users = await optedInUsers(db, "weeklyRecap");
  summary.candidates = users.length;
  if (!users.length) return summary;

  const nowS = Math.floor(now.getTime() / 1000);
  const upcoming = await fixturesBetween(db, season, nowS, nowS + 8 * DAY_S);
  const groupOf = makeGroupCache(db);
  const week = londonDate(now.getTime());

  for (const user of users) {
    const hubId = hubIdOf(user);
    const hub = hubId ? await groupOf(hubId) : null;
    if (!hub?.slug) {
      summary.skipped += 1;
      continue;
    }
    const rowSnap = await db.collection("userSeasonProgress").doc(seasonRowId(season, hubId, user.uid)).get();
    const next = upcoming.find((f) => playsIn(f, hub.groupClubId || hubId)) || null;
    const unsubscribe = unsubscribeUrl(unsubscribeBase, user.uid, "weeklyRecap", secret);
    const content = weeklyRecapEmail({
      clubName: hub.name, clubSlug: hub.slug, row: rowSnap.data() || {}, next, unsubscribe,
    });
    await deliver(db, send, `weeklyRecap_${user.uid}_${week}`, toMessage(user.email, content, unsubscribe, "weeklyRecap"), summary, logger);
  }
  return summary;
};

// Match morning: fans on a streak who haven't called today's match yet.
const runStreakReminders = async (db, { send, secret, unsubscribeBase, season, now = new Date(), logger = console }) => {
  const summary = { candidates: 0, sent: 0, skipped: 0, failed: 0 };
  const nowS = Math.floor(now.getTime() / 1000);
  const today = londonDate(now.getTime());
  // Kick-offs still ahead today, at least 30 minutes away.
  const fixtures = (await fixturesBetween(db, season, nowS + 30 * 60, nowS + DAY_S))
    .filter((f) => londonDate(kickoffMs(f)) === today);
  if (!fixtures.length) return summary;

  const users = await optedInUsers(db, "streak");
  const groupOf = makeGroupCache(db);

  for (const user of users) {
    const hubId = hubIdOf(user);
    const hub = hubId ? await groupOf(hubId) : null;
    const fixture = hub ? fixtures.find((f) => playsIn(f, hub.groupClubId || hubId)) : null;
    if (!fixture || !hub.slug) continue;
    summary.candidates += 1;

    const row = (await db.collection("userSeasonProgress").doc(seasonRowId(season, hubId, user.uid)).get()).data();
    const streak = Number(row?.currentStreak || 0);
    if (streak < MIN_STREAK) {
      summary.skipped += 1;
      continue;
    }
    const match = (await db.doc(`users/${user.uid}/groups/${hubId}/seasons/${season}/matches/${fixture.id}`).get()).data();
    if (match?.result || match?.ScorePrediction || match?.preMatchMotm) {
      summary.skipped += 1;
      continue;
    }
    const unsubscribe = unsubscribeUrl(unsubscribeBase, user.uid, "streak", secret);
    const content = streakEmail({ clubSlug: hub.slug, streak, fixture, unsubscribe });
    await deliver(db, send, `streak_${user.uid}_${fixture.id}`, toMessage(user.email, content, unsubscribe, "streak"), summary, logger);
  }
  return summary;
};

// Turns one email kind off. A missing user is fine: there's nothing to send to.
const unsubscribe = async (db, uid, kind) => {
  const ref = db.collection("users").doc(String(uid));
  const snap = await ref.get();
  if (!snap.exists) return false;
  await ref.set({ emailPrefs: { [kind]: false, updatedAt: FieldValue.serverTimestamp() } }, { merge: true });
  return true;
};

module.exports = {
  resendSender,
  toMessage,
  runWeeklyRecap,
  runStreakReminders,
  unsubscribe,
};

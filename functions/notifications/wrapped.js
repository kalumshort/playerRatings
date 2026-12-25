/**
 * The Season Wrapped launch push: one notification per fan, once a season,
 * on the evening Wrapped opens.
 *
 * Driven by `config/season.wrappedOpensAt`, which scripts/seasonRollover.js
 * syncs from WRAPPED_OPENS_AT in src/lib/config/wrapped.ts (so the web page
 * and this push open together). Claimed on that same doc
 * (`wrappedPushSentFor`) in a transaction before sending, so a rerun or an
 * overlapping run sends nothing. A crash between claim and send loses the
 * push rather than repeating it, as with the matchday pushes.
 *
 * Who: members of every active club with push on who haven't turned the
 * "wrapped" preference off. A fan in a private club and a public one hears
 * once, linked to the first.
 */
const { FieldValue } = require("firebase-admin/firestore");

const { optedIn, sendTo, memberUidsFor } = require("./notify");

const SITE_URL = process.env.SITE_URL || "https://11votes.com";

/** Send only within this long of opening, so a late deploy doesn't push in July. */
const LAUNCH_WINDOW_MS = 48 * 60 * 60 * 1000;

/**
 * Whether the launch push is due.
 *
 * @param {object|null} config - config/season data.
 * @param {number} nowMs - Current time.
 * @return {object} `{ due, season? }`: due, and the Wrapped season key.
 */
function wrappedLaunchDue(config, nowMs) {
  const opensAt = Date.parse(config?.wrappedOpensAt ?? "");
  if (!Number.isFinite(opensAt)) return { due: false };
  if (nowMs < opensAt || nowMs > opensAt + LAUNCH_WINDOW_MS) return { due: false };
  // Wrapped opens in late May for the season that started the August before.
  const season = String(new Date(opensAt).getUTCFullYear() - 1);
  if (config?.wrappedPushSentFor === season) return { due: false };
  return { due: true, season };
}

/**
 * "2026" -> "2026/27".
 * @param {string} season - Season key.
 * @return {string} Label.
 */
const seasonLabel = (season) => `${season}/${String(Number(season) + 1).slice(-2)}`;

/**
 * Sends the launch push if it's due. Never throws.
 *
 * @param {FirebaseFirestore.Firestore} db - Admin Firestore.
 * @param {number} nowMs - Current time.
 * @param {object} logger - Functions logger.
 * @return {Promise<number>} Notifications sent.
 */
async function processWrappedLaunch(db, nowMs, logger) {
  try {
    const ref = db.doc("config/season");
    const season = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const { due, season } = wrappedLaunchDue(snap.exists ? snap.data() : null, nowMs);
      if (!due) return null;
      tx.update(ref, {
        wrappedPushSentFor: season,
        wrappedPushSentAt: FieldValue.serverTimestamp(),
      });
      return season;
    });
    if (!season) return 0;

    const groups = await db.collection("groups").get();
    const told = new Set();
    let total = 0;

    for (const doc of groups.docs) {
      const group = doc.data();
      if (group.status === "archived" || !group.slug) continue;

      const uids = (await memberUidsFor(db, doc.id)).filter((uid) => !told.has(uid));
      const wanted = await optedIn(db, uids, "wrapped");
      wanted.forEach((uid) => told.add(uid));
      if (wanted.length === 0) continue;

      const name = group.name || group.groupName || "Your club";
      total += await sendTo(db, wanted, {
        title: `Your ${seasonLabel(season)} Season Wrapped is ready`,
        body: `${name} fans' Player of the Season, the manager's rating, and your season in numbers.`,
        link: `${SITE_URL}/${group.slug}/wrapped`,
        tag: `wrapped-${season}`,
      }, logger);
    }

    logger?.info?.(`[notify] wrapped launch ${season}: ${total} sent`);
    return total;
  } catch (error) {
    logger?.error?.("[notify] wrapped launch failed", error);
    return 0;
  }
}

module.exports = { processWrappedLaunch, wrappedLaunchDue, LAUNCH_WINDOW_MS };

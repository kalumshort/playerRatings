// Health of the every-minute live poller, so a broken API key or quota stops
// being something found out from a fan on matchday.
//
// Each cycle that polls anything records itself on ops/livePoller. After
// FAILURE_THRESHOLD failed cycles in a row the site admins get one push; when
// the poller recovers they get one more. Pushes go through the app's own FCM
// tokens, so no address leaves the project.
const { FieldValue } = require("firebase-admin/firestore");

const FAILURE_THRESHOLD = 5;
const CONSOLE_URL =
  "https://console.cloud.google.com/functions/details/us-central1/scheduledLiveMatchUpdate?project=player-ratings-ef06c&tab=logs";

// Pure: the next state and whether to alert.
const nextHealth = (prev, ok) => {
  const failures = Number(prev?.consecutiveFailures) || 0;
  const alerted = Boolean(prev?.alerted);
  if (ok) {
    return { consecutiveFailures: 0, alerted: false, action: alerted ? "recovered" : null };
  }
  const next = failures + 1;
  const alert = !alerted && next >= FAILURE_THRESHOLD;
  return { consecutiveFailures: next, alerted: alerted || alert, action: alert ? "alert" : null };
};

const messageFor = (action, { failures, error }) =>
  action === "alert"
    ? {
      title: "Live poller failing",
      body: `${failures} cycles in a row. Last error: ${String(error || "unknown").slice(0, 120)}`,
      link: CONSOLE_URL,
      tag: "ops-poller",
    }
    : {
      title: "Live poller recovered",
      body: "Live match updates are running again.",
      link: CONSOLE_URL,
      tag: "ops-poller",
    };

// Records one cycle and sends any alert. Never throws: health tracking must
// not be the thing that breaks the poller.
const recordPollerCycle = async (db, { ok, error = null }, { notify, adminUids = [], logger } = {}) => {
  try {
    const ref = db.collection("ops").doc("livePoller");
    const result = await db.runTransaction(async (tx) => {
      const prev = (await tx.get(ref)).data() || {};
      const next = nextHealth(prev, ok);
      tx.set(
        ref,
        {
          consecutiveFailures: next.consecutiveFailures,
          alerted: next.alerted,
          ...(ok
            ? { lastSuccessAt: FieldValue.serverTimestamp() }
            : { lastFailureAt: FieldValue.serverTimestamp(), lastError: String(error || "").slice(0, 500) }),
        },
        { merge: true },
      );
      return next;
    });
    if (result.action && notify && adminUids.length) {
      await notify(adminUids, messageFor(result.action, { failures: result.consecutiveFailures, error }));
      logger?.warn?.(`[poller-health] ${result.action} sent to ${adminUids.length} admin(s)`);
    }
    return result;
  } catch (e) {
    logger?.error?.("[poller-health] record failed", e.message);
    return null;
  }
};

module.exports = { FAILURE_THRESHOLD, nextHealth, messageFor, recordPollerCycle };

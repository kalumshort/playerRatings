/**
 * Live poller health alerts. Pure, plus one emulator case.
 * Run with:  node functions/test/pollerHealth.test.js
 */
const assert = require("node:assert/strict");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const h = require("../ops/pollerHealth");

const withEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
let db = null;
if (withEmulator) {
  initializeApp({ projectId: "poller-test" });
  db = getFirestore();
}

let passed = 0;
let failed = 0;
const cases = [];
const test = (name, fn, { emulator = false } = {}) => cases.push([name, fn, emulator]);

test("one alert after the threshold, one on recovery", () => {
  let s = {};
  const actions = [];
  for (let i = 0; i < h.FAILURE_THRESHOLD + 3; i++) {
    s = h.nextHealth(s, false);
    actions.push(s.action);
  }
  assert.deepEqual(actions.filter(Boolean), ["alert"]);
  assert.equal(actions.indexOf("alert"), h.FAILURE_THRESHOLD - 1);
  s = h.nextHealth(s, true);
  assert.equal(s.action, "recovered");
  assert.equal(s.consecutiveFailures, 0);
  assert.equal(h.nextHealth(s, true).action, null);
});

test("a blip below the threshold never alerts", () => {
  let s = {};
  for (let i = 0; i < h.FAILURE_THRESHOLD - 1; i++) s = h.nextHealth(s, false);
  assert.equal(s.action, null);
  assert.equal(h.nextHealth(s, true).action, null);
});

test("messages are short and point at the logs", () => {
  const m = h.messageFor("alert", { failures: 5, error: "x".repeat(500) });
  assert.ok(m.body.length < 200);
  assert.match(m.link, /^https:\/\/console\.cloud\.google\.com\//);
});

test("cycles are recorded and admins pushed once", async () => {
  const sent = [];
  const opts = { notify: async (uids, msg) => sent.push([uids, msg.title]), adminUids: ["admin1"] };
  for (let i = 0; i < h.FAILURE_THRESHOLD + 1; i++) {
    await h.recordPollerCycle(db, { ok: false, error: "quota" }, opts);
  }
  let doc = (await db.collection("ops").doc("livePoller").get()).data();
  assert.equal(doc.consecutiveFailures, h.FAILURE_THRESHOLD + 1);
  assert.equal(doc.lastError, "quota");
  await h.recordPollerCycle(db, { ok: true }, opts);
  doc = (await db.collection("ops").doc("livePoller").get()).data();
  assert.equal(doc.consecutiveFailures, 0);
  assert.deepEqual(sent.map((s) => s[1]), ["Live poller failing", "Live poller recovered"]);
}, { emulator: true });

(async () => {
  for (const [name, fn, emulator] of cases) {
    if (emulator && !withEmulator) {
      console.log(`  skip ${name} (no emulator)`);
      continue;
    }
    try {
      await fn();
      passed++;
      console.log(`  ok  ${name}`);
    } catch (err) {
      failed++;
      console.log(`  FAIL ${name}\n       ${err.message}`);
    }
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
})();

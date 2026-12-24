/**
 * Exactly-once and audience rules for matchday pushes, against the emulator.
 *
 * Run with:  npm --prefix functions run test:notify-claim
 *
 * The poller runs every minute and can overlap itself, so the property that
 * matters most is that a milestone is won by exactly one run. Sending itself
 * (FCM) isn't exercised: everything up to choosing the recipients is.
 */
const assert = require("node:assert/strict");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");

process.env.FIRESTORE_EMULATOR_HOST =
  process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";

initializeApp({ projectId: "notify-test" });
const db = getFirestore();

const {
  claim,
  hubsForFixture,
  optedIn,
  withoutPredictions,
} = require("../notifications/notify");
const { detectMatchMilestones } = require("../notifications/milestones");

let passed = 0;
let failed = 0;
const it = async (name, fn) => {
  try {
    await fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL ${name}\n       ${err.message}`);
  }
};

const fixtureDoc = (short, elapsed, extra = {}) => ({
  fixture: { status: { short, elapsed } },
  teams: { home: { id: 42, name: "Arsenal" }, away: { id: 49, name: "Chelsea" } },
  goals: { home: 1, away: 0 },
  timestamp: 1800000000,
  lineups: [{ team: { id: 42 } }],
  ...extra,
});

/**
 * Empties the collections this suite writes.
 * @return {Promise<void>}
 */
async function clear() {
  for (const path of ["fixtures/2026/fixtures", "groups", "users"]) {
    const snap = await db.collection(path).get();
    await Promise.all(snap.docs.map((d) => db.recursiveDelete(d.ref)));
  }
  await db.recursiveDelete(db.collection("groupUsers"));
}

(async () => {
  await clear();
  const ref = db.doc("fixtures/2026/fixtures/9001");

  console.log("Claiming");

  await it("ten overlapping runs: exactly one wins team news", async () => {
    await ref.set(fixtureDoc("1H", 4));
    const results = await Promise.all(
      Array.from({ length: 10 }, () => claim(db, ref, detectMatchMilestones)),
    );
    const winners = results.filter((r) => r.won.includes("lineups"));
    assert.equal(winners.length, 1);
    assert.ok((await ref.get()).data().notify.lineups);
  });

  await it("a match moving 1H → 80' → FT wins each milestone once", async () => {
    await ref.set(fixtureDoc("1H", 4));
    const won = [];
    for (const [short, elapsed] of [["1H", 4], ["1H", 30], ["2H", 81], ["2H", 85], ["FT", 90], ["FT", 90]]) {
      await ref.set({ fixture: { status: { short, elapsed } } }, { merge: true });
      won.push(...(await claim(db, ref, detectMatchMilestones)).won);
    }
    assert.deepEqual(won, ["lineups", "ratingsOpen", "fullTime"]);
  });

  await it("the poller's merge write keeps the claims", async () => {
    // fetchAllMatchData writes the API payload with merge:true; it has no
    // notify field, so claims must survive it.
    await ref.set(fixtureDoc("FT", 90), { merge: true });
    const notify = (await ref.get()).data().notify;
    assert.ok(notify.lineups && notify.ratingsOpen && notify.fullTime);
  });

  console.log("Audience");

  await db.doc("groups/42").set({ name: "Arsenal", slug: "arsenal", groupClubId: "42", isPublic: true });
  await db.doc("groups/49").set({ name: "Chelsea", slug: "chelsea", groupClubId: 49, isPublic: true });
  await db.doc("groups/old").set({ name: "Old", slug: "old", groupClubId: "42", status: "archived" });
  await db.doc("groups/other").set({ name: "Spurs", slug: "spurs", groupClubId: "47" });

  await it("both hubs are found, string or number ids, archived ones left out", async () => {
    const hubs = await hubsForFixture(db, fixtureDoc("NS", null));
    assert.deepEqual(hubs.map((h) => h.id).sort(), ["42", "49"]);
  });

  await db.doc("users/a").set({ pushEnabled: true });
  await db.doc("users/b").set({ pushEnabled: true, notificationPrefs: { lineups: false } });
  await db.doc("users/c").set({ pushEnabled: false });
  await db.doc("users/d").set({});

  await it("only fans with push on, and that milestone not switched off", async () => {
    assert.deepEqual(await optedIn(db, ["a", "b", "c", "d", "missing"], "lineups"), ["a"]);
    assert.deepEqual((await optedIn(db, ["a", "b"], "fullTime")).sort(), ["a", "b"]);
  });

  await db.doc("users/b/groups/42/seasons/2026/matches/9001").set({ result: "home" });

  await it("closing-soon skips fans who've already called the match", async () => {
    assert.deepEqual(await withoutPredictions(db, ["a", "b"], "42", "2026", "9001"), ["a"]);
  });

  await clear();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();

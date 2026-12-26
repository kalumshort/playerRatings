/**
 * Referral XP. The pure case always runs; the Firestore cases need the emulator.
 * Run with:  npm --prefix functions run test:referrals
 */
const assert = require("node:assert/strict");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const r = require("../gamification/referrals");

const withEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
let db = null;
if (withEmulator) {
  initializeApp({ projectId: "referrals-test" });
  db = getFirestore();
}

let passed = 0;
let failed = 0;
const cases = [];
const test = (name, fn, { emulator = false } = {}) => cases.push([name, fn, emulator]);

test("the bonus is per qualified fan, capped", () => {
  assert.equal(r.referralBonus(0), 0);
  assert.equal(r.referralBonus(1), r.REFERRAL_XP);
  assert.equal(r.referralBonus(3), 3 * r.REFERRAL_XP);
  assert.equal(r.referralBonus(500), r.REFERRAL_CAP * r.REFERRAL_XP);
  assert.equal(r.referralBonus(-2), 0);
});

const clear = async () => {
  for (const c of ["users", "referrals", "userSeasonProgress"]) {
    const snap = await db.collection(c).get();
    await Promise.all(snap.docs.map((d) => d.ref.delete()));
  }
};

test("a ref resolves to exactly one other fan", async () => {
  await clear();
  await db.collection("users").doc("AAAA1111zz").set({ email: "a@x" });
  await db.collection("users").doc("BBBB2222yy").set({ email: "b@x" });
  await db.collection("users").doc("BBBB2222xx").set({ email: "b2@x" });
  assert.equal(await r.resolveRef(db, "AAAA1111", "new1"), "AAAA1111zz");
  assert.equal(await r.resolveRef(db, "BBBB2222", "new1"), null, "ambiguous prefix");
  assert.equal(await r.resolveRef(db, "CCCC3333", "new1"), null, "unknown");
  assert.equal(await r.resolveRef(db, "AAAA1111", "AAAA1111zz"), null, "self");
  assert.equal(await r.resolveRef(db, "a/b", "new1"), null, "malformed");
}, { emulator: true });

test("only the first referral for a new fan stands", async () => {
  await clear();
  await db.collection("users").doc("AAAA1111zz").set({ email: "a@x" });
  await db.collection("users").doc("DDDD4444ww").set({ email: "d@x" });
  assert.equal(await r.recordReferral(db, "new1", "AAAA1111", { medium: "whatsapp" }), "AAAA1111zz");
  assert.equal(await r.recordReferral(db, "new1", "DDDD4444"), null);
  const doc = (await db.collection("referrals").doc("new1").get()).data();
  assert.equal(doc.referrerUid, "AAAA1111zz");
  assert.equal(doc.medium, "whatsapp");
}, { emulator: true });

test("the referrer is paid for fans who took part, on their club row", async () => {
  await clear();
  await db.collection("users").doc("ref1").set({ leagueTeams: { "premier-league": "42" } });
  await db.collection("referrals").doc("fanA").set({ referrerUid: "ref1" });
  await db.collection("referrals").doc("fanB").set({ referrerUid: "ref1" });
  await db.collection("referrals").doc("fanC").set({ referrerUid: "ref1" });
  const rowId = "2026_42_ref1";
  await db.collection("userSeasonProgress").doc(rowId).set({ xp: 120 });
  const rowXp = new Map([[rowId, 120]]);
  const summary = await r.applyReferralXp({
    db, season: "2026", rowXp, participants: new Set(["fanA", "fanB"]),
  });
  assert.deepEqual(summary, { referrers: 1, qualified: 2 });
  const row = (await db.collection("userSeasonProgress").doc(rowId).get()).data();
  assert.equal(row.xp, 120 + 2 * r.REFERRAL_XP);
  assert.equal(row.referralXp, 2 * r.REFERRAL_XP);
  assert.equal(row.referralsQualified, 2);

  // A rerun pays the same, not double.
  await r.applyReferralXp({ db, season: "2026", rowXp, participants: new Set(["fanA", "fanB"]) });
  assert.equal((await db.collection("userSeasonProgress").doc(rowId).get()).data().xp, 120 + 2 * r.REFERRAL_XP);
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

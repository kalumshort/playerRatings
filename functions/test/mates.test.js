/**
 * Mates leagues against the emulator.
 * Run with:  npm --prefix functions run test:mates
 */
const assert = require("node:assert/strict");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const m = require("../mates/mates");

initializeApp({ projectId: "mates-test" });
const db = getFirestore();
let passed = 0;
let failed = 0;
const cases = [];
const test = (name, fn) => cases.push([name, fn]);

test("names and codes are validated", async () => {
  assert.equal(m.cleanName("  The   Lads "), "The Lads");
  assert.throws(() => m.cleanName(""));
  assert.throws(() => m.cleanName("x".repeat(41)));
  assert.equal(m.normaliseCode(" ab3k9p "), "AB3K9P");
  assert.equal(m.normaliseCode("AB0K9P"), null); // 0 isn't in the alphabet
  assert.match(m.generateCode(), /^[A-HJ-NP-Z2-9]{6}$/);
});

let league;
test("create makes the owner the first member", async () => {
  league = await m.createMateLeague(db, "a", "The Lads");
  const doc = (await db.doc(`mateLeagues/${league.leagueId}`).get()).data();
  assert.equal(doc.ownerId, "a");
  assert.equal(doc.memberCount, 1);
  assert.equal((await db.doc(`mateLeagueCodes/${league.code}`).get()).get("leagueId"), league.leagueId);
  assert.equal((await db.doc(`users/a/mateLeagues/${league.leagueId}`).get()).exists, true);
});

test("join by code; joining twice changes nothing", async () => {
  const first = await m.joinMateLeague(db, "b", league.code.toLowerCase());
  assert.equal(first.alreadyMember, false);
  const again = await m.joinMateLeague(db, "b", league.code);
  assert.equal(again.alreadyMember, true);
  assert.equal((await db.doc(`mateLeagues/${league.leagueId}`).get()).get("memberCount"), 2);
});

test("a wrong code is refused", async () => {
  await assert.rejects(m.joinMateLeague(db, "c", "ZZZZZZ"), /No league/);
});

test("only the owner can remove someone else", async () => {
  await assert.rejects(m.removeFromMateLeague(db, "b", league.leagueId, "a"), /owner/);
});

test("when the owner leaves, the next member takes over", async () => {
  const res = await m.removeFromMateLeague(db, "a", league.leagueId);
  assert.equal(res.newOwner, "b");
  assert.equal((await db.doc(`mateLeagues/${league.leagueId}`).get()).get("ownerId"), "b");
  assert.equal((await db.doc(`users/a/mateLeagues/${league.leagueId}`).get()).exists, false);
});

test("the last member leaving closes the league and frees the code", async () => {
  const res = await m.removeFromMateLeague(db, "b", league.leagueId);
  assert.equal(res.deleted, true);
  assert.equal((await db.doc(`mateLeagues/${league.leagueId}`).get()).exists, false);
  assert.equal((await db.doc(`mateLeagueCodes/${league.code}`).get()).exists, false);
});

test("a full league turns people away", async () => {
  const full = await m.createMateLeague(db, "o", "Full");
  await db.doc(`mateLeagues/${full.leagueId}`).update({ memberCount: m.MAX_MEMBERS });
  await assert.rejects(m.joinMateLeague(db, "late", full.code), /full/);
});

(async () => {
  for (const [name, fn] of cases) {
    try {
      await fn();
      passed += 1;
      console.log(`  ok  ${name}`);
    } catch (error) {
      failed += 1;
      console.log(`  FAIL ${name}\n       ${error.message}`);
    }
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();

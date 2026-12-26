/**
 * Transfer polls: the pure half, plus the store against the emulator when
 * FIRESTORE_EMULATOR_HOST is set.
 *
 * Run with:  npm --prefix functions run test:transfers
 */
const assert = require("node:assert/strict");

const {
  isValidVote,
  voteDelta,
  tallyFromVotes,
  sameTally,
  feeLabel,
  pollIdFor,
  pickTransfers,
  cleanPollInput,
} = require("../transfers/polls");

let passed = 0;
let failed = 0;
const cases = [];
const test = (name, fn) => cases.push([name, fn]);

const NOW = Date.parse("2027-01-10T09:00:00Z");
const move = (id, name, date, type, inId, inName, outId, outName) => ({
  player: { id, name },
  transfers: [{ date, type, teams: { in: { id: inId, name: inName, logo: "x" }, out: { id: outId, name: outName, logo: "y" } } }],
});

test("rate votes are whole numbers 1-10; choices are yes/maybe/no", () => {
  assert.equal(isValidVote("rate", 7), true);
  assert.equal(isValidVote("rate", 0), false);
  assert.equal(isValidVote("rate", 11), false);
  assert.equal(isValidVote("rate", 7.5), false);
  assert.equal(isValidVote("rate", "7"), false);
  assert.equal(isValidVote("sign", "maybe"), true);
  assert.equal(isValidVote("sale", "nah"), false);
  assert.equal(isValidVote("other", "yes"), false);
});

test("a first vote adds one; a changed vote moves it; withdrawing removes it", () => {
  assert.deepEqual(voteDelta("rate", null, { value: 8 }), { totalVotes: 1, "tally.8": 1, scoreSum: 8 });
  assert.deepEqual(voteDelta("rate", { value: 8 }, { value: 6 }), { "tally.8": -1, "tally.6": 1, scoreSum: -2 });
  assert.deepEqual(voteDelta("sign", { value: "yes" }, { value: "yes" }), {});
  assert.deepEqual(voteDelta("sign", { value: "no" }, null), { totalVotes: -1, "tally.no": -1 });
  assert.deepEqual(voteDelta("sign", null, { value: "bogus" }), {});
});

test("the rebuild and the trigger agree", () => {
  const votes = [{ value: 8 }, { value: 6 }, { value: 8 }, { value: "x" }];
  const rebuilt = tallyFromVotes("rate", votes);
  assert.deepEqual(rebuilt, { totalVotes: 3, scoreSum: 22, tally: { 8: 2, 6: 1 } });
  assert.equal(sameTally(rebuilt, { totalVotes: 3, scoreSum: 22, tally: { 8: 2, 6: 1, 5: 0 } }), true);
  assert.equal(sameTally(rebuilt, { totalVotes: 3, scoreSum: 21, tally: { 8: 2, 6: 1 } }), false);
});

test("fee labels keep fees, name loans and frees, drop noise", () => {
  assert.equal(feeLabel("€ 50M"), "€ 50M");
  assert.equal(feeLabel("Loan"), "Loan");
  assert.equal(feeLabel("Free agent"), "Free");
  assert.equal(feeLabel("Transfer"), null);
  assert.equal(feeLabel("N/A"), null);
  assert.equal(feeLabel("-"), null);
});

test("poll ids are stable and path-safe", () => {
  assert.equal(pollIdFor("rate", 123, "2027-01-05"), "rate_123_20270105");
});

test("recent senior signings get a rate poll, once", () => {
  const feed = [
    move(1, "New Striker", "2027-01-05", "€ 60M", 42, "Arsenal", 50, "Man City"),
    move(1, "New Striker", "2027-01-06", "€ 60M", 42, "Arsenal", 50, "Man City"),
    move(2, "Old Signing", "2026-12-01", "Transfer", 42, "Arsenal", 51, "X"),
    move(3, "Kid", "2027-01-05", "-", 42, "Arsenal", 9, "Arsenal U21"),
    move(4, "Loanee", "2027-01-05", "Back from Loan", 42, "Arsenal", 52, "Y"),
  ];
  const out = pickTransfers(feed, 42, { nowMs: NOW });
  assert.equal(out.length, 1);
  assert.equal(out[0].kind, "rate");
  assert.equal(out[0].pollId, "rate_1_20270105");
  assert.equal(out[0].otherClub.name, "Man City");
  assert.equal(out[0].fee, "€ 60M");
});

test("departures get a sale poll only for players fans have rated", () => {
  const feed = [
    move(7, "Regular", "2027-01-08", "€ 30M", 60, "Juventus", 42, "Arsenal"),
    move(8, "Youth Loan", "2027-01-08", "Loan", 61, "Peterborough", 42, "Arsenal"),
  ];
  const out = pickTransfers(feed, 42, { nowMs: NOW, notableIds: new Set(["7"]) });
  assert.deepEqual(out.map((m) => [m.kind, m.playerId]), [["sale", 7]]);
});

test("admin input is validated", () => {
  assert.deepEqual(cleanPollInput({ kind: "sign", playerName: " A Player ", otherClubName: "Club" }), {
    kind: "sign", playerName: "A Player", otherClubName: "Club", playerId: null, days: 21, fee: null,
  });
  assert.throws(() => cleanPollInput({ kind: "nope", playerName: "A" }));
  assert.throws(() => cleanPollInput({ kind: "sign", playerName: "" }));
  assert.throws(() => cleanPollInput({ kind: "sign", playerName: "A", playerId: "x" }));
  assert.throws(() => cleanPollInput({ kind: "sign", playerName: "A", days: 90 }));
});

// --- Emulator --------------------------------------------------------------
if (process.env.FIRESTORE_EMULATOR_HOST) {
  const { initializeApp } = require("firebase-admin/app");
  const { getFirestore, Timestamp } = require("firebase-admin/firestore");
  initializeApp({ projectId: "transfers-test" });
  const db = getFirestore();
  const { applyPollVote, syncTransferPolls, rebuildPollTallies } = require("../transfers/pollStore");

  const reset = async () => {
    await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/transfers-test/databases/(default)/documents`, { method: "DELETE" });
  };

  test("[emulator] sync creates polls once and counts member votes only", async () => {
    await reset();
    await db.doc("groups/42").set({ slug: "arsenal", name: "Arsenal", groupType: "club", isPublic: true, groupClubId: 42 });
    await db.doc("groups/community").set({ slug: "pod", name: "Pod" });
    await db.doc("groupUsers/42/members/fan1").set({});
    const feed = [move(1, "New Striker", "2027-01-05", "€ 60M", 42, "Arsenal", 50, "Man City")];
    const args = { db, season: "2026", fetchTransfers: async () => feed, nowMs: NOW, notify: false };

    assert.equal((await syncTransferPolls(args)).created, 1);
    assert.equal((await syncTransferPolls(args)).created, 0);
    const ref = db.doc("groups/42/polls/rate_1_20270105");
    assert.equal((await ref.get()).get("closesAt").toMillis() > NOW, true);

    assert.equal((await applyPollVote({ db, uid: "fan1", groupId: "42", pollId: "rate_1_20270105", before: null, after: { value: 9 } })).applied, true);
    assert.equal((await applyPollVote({ db, uid: "stranger", groupId: "42", pollId: "rate_1_20270105", before: null, after: { value: 1 } })).reason, "not-member");
    await applyPollVote({ db, uid: "fan1", groupId: "42", pollId: "rate_1_20270105", before: { value: 9 }, after: { value: 7 } });
    const poll = (await ref.get()).data();
    assert.equal(poll.totalVotes, 1);
    assert.equal(poll.scoreSum, 7);
    assert.equal(poll.tally["9"], 0);
    assert.equal(poll.tally["7"], 1);
  });

  test("[emulator] the nightly rebuild repairs drift from member votes", async () => {
    const ref = db.doc("groups/42/polls/rate_1_20270105");
    await ref.collection("votes").doc("fan1").set({ value: 7, updatedAt: Timestamp.now() });
    await ref.collection("votes").doc("stranger").set({ value: 1, updatedAt: Timestamp.now() });
    await ref.update({ totalVotes: 5, scoreSum: 40 });
    assert.equal(await rebuildPollTallies({ db, nowMs: NOW }), 1);
    const poll = (await ref.get()).data();
    assert.deepEqual([poll.totalVotes, poll.scoreSum, poll.tally], [1, 7, { 7: 1 }]);
    assert.equal(await rebuildPollTallies({ db, nowMs: NOW }), 0);
  });
}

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

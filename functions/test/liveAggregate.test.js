/**
 * Server-side live, mood, reaction, rating and MOTM totals, and the verified
 * activity behind live XP. Pure cases always; store cases against the
 * emulator when FIRESTORE_EMULATOR_HOST is set.
 *
 * Run with:  npm --prefix functions run test:live
 */
const assert = require("node:assert/strict");

const {
  liveVoterDelta,
  moodDelta,
  reactionDelta,
  ratingDelta,
  motmDelta,
  activityCounts,
  withVerifiedActivity,
} = require("../gamification/liveAggregate");

let passed = 0;
let failed = 0;
const cases = [];
const test = (name, fn) => cases.push([name, fn]);
const obj = (m) => Object.fromEntries(m);

test("a first stance counts live, in history at its minute, and adds a voter", () => {
  const d = liveVoterDelta(null, { stances: { p1: { mood: "hot", moodMinute: 34 } } });
  assert.deepEqual(obj(d), { "live.p1.hot": 1, "totals.p1.hot": 1, "34.p1.hot": 1, voterCount: 1 });
});

test("changing a stance moves live but history only counts up", () => {
  const before = { stances: { p1: { mood: "hot", moodMinute: 34 } } };
  const after = { stances: { p1: { mood: "cold", moodMinute: 61 } } };
  assert.deepEqual(obj(liveVoterDelta(before, after)), {
    "live.p1.hot": -1, "live.p1.cold": 1, "totals.p1.cold": 1, "61.p1.cold": 1,
  });
});

test("a sub request moves subOut and its target together; history calls it sub", () => {
  const d = liveVoterDelta({ stances: {} }, { stances: { p1: { subFor: "p9", subMinute: 70 } } });
  assert.deepEqual(obj(d), {
    "live.p1.subOut": 1, "live.p1.sub_req_p9": 1,
    "totals.p1.sub": 1, "70.p1.sub": 1, "totals.p1.sub_req_p9": 1, "70.p1.sub_req_p9": 1,
  });
});

test("forged stance keys and moods are ignored", () => {
  const d = liveVoterDelta(null, { stances: { "p.1": { mood: "hot" }, p2: { mood: "volcanic" } } });
  assert.deepEqual(obj(d), { voterCount: 1 });
});

test("one mood per minute: a second tap in the minute moves the vote", () => {
  assert.deepEqual(obj(moodDelta(null, { taps: { 12: "happy" } })), { "12.happy": 1 });
  assert.deepEqual(obj(moodDelta({ taps: { 12: "happy" } }, { taps: { 12: "sad", 13: "angry" } })), {
    "12.happy": -1, "12.sad": 1, "13.angry": 1,
  });
  assert.deepEqual(obj(moodDelta(null, { taps: { 999: "happy", 5: "ecstatic" } })), {});
});

test("one reaction per event, from the fixed emoji set", () => {
  assert.deepEqual(obj(reactionDelta(null, { reactions: { "45_Goal_1100": "🔥" } })), { "45_Goal_1100.🔥": 1 });
  assert.deepEqual(obj(reactionDelta({ reactions: { "45_Goal_1100": "🔥" } }, { reactions: { "45_Goal_1100": "🤡" } })), {
    "45_Goal_1100.🔥": -1, "45_Goal_1100.🤡": 1,
  });
  assert.deepEqual(obj(reactionDelta(null, { reactions: { "45_Goal_1100": "💩", "bad.key": "🔥" } })), {});
});

test("ratings: a new rating adds a submit, a change moves only the total", () => {
  assert.deepEqual([...ratingDelta(null, { players: { p1: 7, coach: 6 } })], [
    ["p1", { submits: 1, rating: 7 }], ["coach", { submits: 1, rating: 6 }],
  ]);
  assert.deepEqual([...ratingDelta({ players: { p1: 7 } }, { players: { p1: 9 } })], [["p1", { submits: 0, rating: 2 }]]);
  assert.deepEqual([...ratingDelta({ players: { p1: 7 } }, null)], [["p1", { submits: -1, rating: -7 }]]);
  assert.deepEqual([...ratingDelta(null, { players: { p1: 11, p2: "8", p3: -1 } })], []);
});

test("MOTM: one vote each, and changing it moves it", () => {
  assert.deepEqual(obj(motmDelta(null, { motmVote: "p1" })), { motmTotalVotes: 1, "playerVotes.p1": 1 });
  assert.deepEqual(obj(motmDelta({ motmVote: "p1" }, { motmVote: "p2" })), { "playerVotes.p1": -1, "playerVotes.p2": 1 });
  assert.deepEqual(obj(motmDelta({ motmVote: "p1" }, { motmVote: "p1", other: 1 })), {});
});

test("verified activity counts what the fan's docs show", () => {
  assert.deepEqual(activityCounts({
    voter: { stances: { p1: { mood: "hot" }, p2: { mood: null, subFor: null }, p3: { subFor: "p9" } } },
    moods: { taps: { 1: "happy", 2: "sad" } },
    reactions: null,
  }), { liveVotes: 2, moodTaps: 2, reactions: 0 });
});

test("live XP counters: min(claimed, verified) after the switch; untouched before", () => {
  const doc = { moodTaps: 5, liveVotes: 5, reactions: 5, result: "home" };
  const verified = { moodTaps: 2, liveVotes: 0, reactions: 9 };
  assert.deepEqual(withVerifiedActivity(doc, verified, 2000, 1000), { ...doc, moodTaps: 2, liveVotes: 0, reactions: 5 });
  assert.deepEqual(withVerifiedActivity(doc, null, null, 1000), { ...doc, moodTaps: 0, liveVotes: 0, reactions: 0 });
  assert.equal(withVerifiedActivity(doc, null, 500, 1000), doc);
});

if (process.env.FIRESTORE_EMULATOR_HOST) {
  const { initializeApp } = require("firebase-admin/app");
  const { getFirestore } = require("firebase-admin/firestore");
  initializeApp({ projectId: "live-test" });
  const db = getFirestore();
  const {
    applyLiveWrite,
    applyRatingWrite,
    emptyRatingTotals,
    addRatingContribution,
    writeRebuiltRatings,
  } = require("../gamification/liveStore");
  const { publishMatch } = require("../gamification/voteQueue");
  const publish = () => publishMatch({ db, groupId: "g1", season: "2026", matchId: "m1" });

  const reset = () =>
    fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/live-test/databases/(default)/documents`, { method: "DELETE" });
  const base = "groups/g1/seasons/2026";

  test("[emulator] mood taps reach the chart; strangers' don't", async () => {
    await reset();
    await db.doc("groupUsers/g1/members/fan").set({});
    await db.doc("fixtures/2026/fixtures/m1").set({ timestamp: 1798761600 });
    const k = { db, kind: "moods", uid: "fan", groupId: "g1", season: "2026", matchId: "m1" };
    assert.equal((await applyLiveWrite({ ...k, before: null, after: { taps: { 12: "happy" } } })).applied, true);
    assert.equal((await applyLiveWrite({ ...k, uid: "stranger", before: null, after: { taps: { 12: "sad" } } })).reason, "not-member");
    await publish();
    assert.deepEqual((await db.doc(`${base}/fixtureMoods/m1`).get()).data(), { 12: { happy: 1 } });
  });

  test("[emulator] live activity earns verified XP once, after the user doc claims it", async () => {
    await db.doc("users/fan/groups/g1/seasons/2026/matches/m1").set({ moodTaps: 3 });
    await db.doc(`${base}/fixtureMoods/m1/fans/fan`).set({ taps: { 12: "happy", 13: "sad" } });
    const k = { db, kind: "moods", uid: "fan", groupId: "g1", season: "2026", matchId: "m1" };
    await applyLiveWrite({ ...k, before: { taps: { 12: "happy" } }, after: { taps: { 12: "happy", 13: "sad" } } });
    const activity = (await db.doc("serverActivity/fan/groups/g1/seasons/2026/matches/m1").get()).data();
    assert.equal(activity.moodTaps, 2);
    const row = (await db.doc("userSeasonProgress/2026_g1_fan").get()).data();
    assert.equal(row.xp, 2); // min(3 claimed, 2 verified) x 1 XP
  });

  test("[emulator] taps past the XP cap change nothing; dropping back under it does", async () => {
    await reset();
    await db.doc("groupUsers/g1/members/fan").set({});
    await db.doc("fixtures/2026/fixtures/m1").set({ timestamp: 1798761600 });
    await db.doc("users/fan/groups/g1/seasons/2026/matches/m1").set({ liveVotes: 9 });
    const k = { db, kind: "live", uid: "fan", groupId: "g1", season: "2026", matchId: "m1" };
    const hot = (n) => ({ stances: Object.fromEntries(Array.from({ length: n }, (_, i) => [`p${i}`, { mood: "hot", moodMinute: 5 }])) });
    const voter = db.doc(`${base}/livePlayerStats/m1/voters/fan`);
    const xp = async () => (await db.doc("userSeasonProgress/2026_g1_fan").get()).get("xp");
    const move = async (from, to) => {
      await voter.set(hot(to));
      await applyLiveWrite({ ...k, before: from ? hot(from) : null, after: hot(to) });
    };
    await move(0, 5);
    assert.equal(await xp(), 10);
    await move(5, 7);
    assert.equal(await xp(), 10);
    await move(7, 2);
    assert.equal(await xp(), 4);
  });

  test("[emulator] ratings and MOTM land on all four docs and follow changes", async () => {
    await reset();
    await db.doc("groupUsers/g1/members/fan").set({});
    const k = { db, uid: "fan", groupId: "g1", season: "2026", matchId: "m1" };
    await applyRatingWrite({ ...k, before: null, after: { players: { p1: 7 }, motmVote: "p1" } });
    await applyRatingWrite({ ...k, before: { players: { p1: 7 }, motmVote: "p1" }, after: { players: { p1: 9 }, motmVote: "p2" } });
    await publish();
    assert.deepEqual((await db.doc(`${base}/playerRatings/m1/players/p1`).get()).data(), { totalSubmits: 1, totalRating: 9 });
    assert.deepEqual((await db.doc(`${base}/players/p1/matches/m1`).get()).data(), { totalSubmits: 1, totalRating: 9 });
    assert.deepEqual((await db.doc(`${base}/players/p1`).get()).data(), { totalSubmits: 1, totalRating: 9 });
    assert.deepEqual((await db.doc(`${base}/playerRatings/m1`).get()).data(), {
      motmTotalVotes: 1, playerVotes: { p2: 1 }, players: { p1: { totalSubmits: 1, totalRating: 9 } },
    });
  });

  test("[emulator] the rebuild repairs a match and moves the season total by the same amount", async () => {
    await db.doc(`${base}/playerRatings/m1/players/p1`).set({ totalSubmits: 3, totalRating: 25 });
    await db.doc(`${base}/players/p1`).set({ totalSubmits: 10, totalRating: 80 });
    const totals = emptyRatingTotals();
    addRatingContribution(totals, { players: { p1: 9 }, motmVote: "p2" });
    const rebuilt = new Map([["g1|m1", totals]]);
    assert.equal(await writeRebuiltRatings({ db, season: "2026", rebuilt }), 1);
    assert.deepEqual((await db.doc(`${base}/playerRatings/m1/players/p1`).get()).data(), { totalSubmits: 1, totalRating: 9 });
    assert.deepEqual((await db.doc(`${base}/players/p1`).get()).data(), { totalSubmits: 8, totalRating: 64 });
    assert.deepEqual((await db.doc(`${base}/playerRatings/m1`).get()).get("players"), { p1: { totalSubmits: 1, totalRating: 9 } });
    assert.equal(await writeRebuiltRatings({ db, season: "2026", rebuilt }), 0);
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

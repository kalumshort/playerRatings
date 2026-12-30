/**
 * The vote queue: many votes, few publishes, and every vote counted once.
 * Pure cases always; Firestore cases need the emulator.
 *
 * Run with:  npm --prefix functions run test:votes
 */
const assert = require("node:assert/strict");
const { sumBuckets, applyDeltas, buildPulse } = require("../gamification/pulse");

let passed = 0;
let failed = 0;
const cases = [];
const test = (name, fn) => cases.push([name, fn]);
const m = (o) => new Map(Object.entries(o));

test("buckets add up, and deltas that cancel out disappear", () => {
  const sums = sumBuckets([
    { live: { "live.p1.hot": 2 }, ratings: { "p1.s": 1, "p1.r": 7.3 } },
    { live: { "live.p1.hot": -2 }, ratings: { "p1.r": 0.4 } },
    undefined,
  ]);
  assert.equal(sums.live, undefined);
  assert.equal(sums.ratings.get("p1.s"), 1);
  assert.ok(Math.abs(sums.ratings.get("p1.r") - 7.7) < 1e-9);
});

test("deltas land on a stored doc, and a count that reaches zero goes", () => {
  assert.deepEqual(applyDeltas({ 12: { happy: 1 } }, m({ "12.happy": -1, "12.sad": 1 })), { 12: { sad: 1 } });
  assert.deepEqual(applyDeltas(undefined, m({ voterCount: 1 })), { voterCount: 1 });
  assert.deepEqual(applyDeltas({ 3: { sad: 2 } }, undefined), { 3: { sad: 2 } });
});

test("the summary carries momentum as one number a player, and no history", () => {
  const live = { live: { p1: { hot: 3 } }, voterCount: 4, totals: { p1: { hot: 9 } } };
  for (let i = 1; i <= 80; i += 1) live[i] = { p1: { hot: 2, cold: 1, sub: 1 }, p2: { hot: 1, cold: 1 } };
  live[130] = { p1: { hot: 99 } }; // a hand-written minute mustn't count
  const pulse = buildPulse({ live, moods: { 80: { happy: 2 } }, reactions: {}, minute: 79, publishedAt: 5 });
  assert.deepEqual(pulse, {
    live: { live: { p1: { hot: 3 } }, voterCount: 4, momentum: { p1: 10 } },
    moods: { 80: { happy: 2 } },
    reactions: {},
    publishedAt: 5,
  });
});

test("with no match clock momentum follows the latest vote", () => {
  const pulse = buildPulse({ live: { 5: { p1: { cold: 1 } } }, moods: {}, reactions: {}, minute: NaN, publishedAt: 1 });
  assert.deepEqual(pulse.live.momentum, { p1: -1 });
});

if (process.env.FIRESTORE_EMULATOR_HOST) {
  const { initializeApp } = require("firebase-admin/app");
  const { getFirestore } = require("firebase-admin/firestore");
  initializeApp({ projectId: "votes-test" });
  const db = getFirestore();
  const {
    BUCKETS, WINDOW_MS, LATE_MS, queueVotes, publishMatch, createScheduler, runPublishTask, drainVoteQueues,
  } = require("../gamification/voteQueue");

  const T0 = 1e12;
  const k = { groupId: "g1", season: "2026", matchId: "m1" };
  const base = "groups/g1/seasons/2026";
  const get = async (path) => (await db.doc(path).get()).data();
  const waiting = async () => (await db.collectionGroup("voteBuckets").get()).size;
  const reset = () =>
    fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/votes-test/databases/(default)/documents`, { method: "DELETE" });
  const quiet = { warn: () => {}, error: () => {} };
  const mood = (key) => ({ moods: m({ [key]: 1 }) });

  // A scheduler on a clock the test moves, with the publishes it queued.
  const rig = (over = {}) => {
    const clock = { t: T0 };
    const tasks = [];
    const now = () => clock.t;
    const schedule = createScheduler({
      db, logger: quiet, now, enqueue: async (key, at) => void tasks.push({ key, at }), ...over,
    });
    return { clock, tasks, now, schedule };
  };

  test("[emulator] a vote in a quiet match shows at once", async () => {
    await reset();
    const { schedule, tasks } = rig();
    assert.equal(await queueVotes({ db, ...k, deltas: mood("12.happy"), schedule }), true);
    assert.deepEqual((await get(`${base}/matchPulse/m1`)).moods, { 12: { happy: 1 } });
    assert.deepEqual(await get(`${base}/fixtureMoods/m1`), { 12: { happy: 1 } });
    assert.equal(tasks.length, 0);
    assert.equal(await waiting(), 0);
  });

  test("[emulator] a burst is one immediate publish and one queued one", async () => {
    await reset();
    const { schedule, tasks, clock, now } = rig();
    await queueVotes({ db, ...k, deltas: mood("12.happy"), schedule });
    clock.t += 1000;
    for (let i = 0; i < 40; i += 1) await queueVotes({ db, ...k, deltas: mood("12.sad"), schedule });
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0].at, T0 + WINDOW_MS);
    assert.equal((await get(`${base}/matchPulse/m1`)).moods[12].sad, undefined);
    clock.t = tasks[0].at;
    await runPublishTask({ db, now, ...k });
    assert.deepEqual((await get(`${base}/matchPulse/m1`)).moods, { 12: { happy: 1, sad: 40 } });
  });

  test("[emulator] separate instances still queue only one publish", async () => {
    await reset();
    const a = rig();
    const b = createScheduler({ db, logger: quiet, now: a.now, enqueue: async (key, at) => void a.tasks.push({ key, at }) });
    await queueVotes({ db, ...k, deltas: mood("1.happy"), schedule: a.schedule });
    a.clock.t += 500;
    await Promise.all([a.schedule, b, a.schedule, b].map((schedule) =>
      queueVotes({ db, ...k, deltas: mood("1.happy"), schedule })));
    assert.equal(a.tasks.length, 1);
  });

  test("[emulator] a hundred votes at the same instant, across instances, all get published", async () => {
    await reset();
    const a = rig();
    const b = createScheduler({ db, logger: quiet, now: a.now, enqueue: async (key, at) => void a.tasks.push({ key, at }) });
    await Promise.all(Array.from({ length: 100 }, (_, i) =>
      queueVotes({ db, ...k, deltas: mood("1.happy"), schedule: i % 2 ? a.schedule : b })));
    assert.ok(a.tasks.length <= 1, `${a.tasks.length} queued`);
    if (a.tasks.length === 0) assert.equal(await waiting(), 0, "votes left with no publish coming");
    a.clock.t += WINDOW_MS;
    await runPublishTask({ db, now: a.now, ...k });
    assert.deepEqual((await get(`${base}/matchPulse/m1`)).moods, { 1: { happy: 100 } });
  });

  test("[emulator] votes racing publishes are each counted once", async () => {
    await reset();
    let running = true;
    const publisher = (async () => {
      while (running) await publishMatch({ db, ...k });
    })();
    await Promise.all(Array.from({ length: 150 }, (_, i) =>
      queueVotes({ db, ...k, deltas: { moods: m({ [`${i % 5}.happy`]: 1 }), ratings: m({ "p1.s": 1, "p1.r": 7 }) } })));
    running = false;
    await publisher;
    await publishMatch({ db, ...k });
    const total = Object.values(await get(`${base}/fixtureMoods/m1`)).reduce((n, c) => n + c.happy, 0);
    assert.equal(total, 150);
    for (const path of ["playerRatings/m1/players/p1", "players/p1", "players/p1/matches/m1"]) {
      assert.deepEqual(await get(`${base}/${path}`), { totalSubmits: 150, totalRating: 1050 });
    }
    assert.deepEqual((await get(`${base}/playerRatings/m1`)).players, { p1: { totalSubmits: 150, totalRating: 1050 } });
    assert.equal(await waiting(), 0);
  });

  test("[emulator] the match doc leaves out the players' stats, which go beside it", async () => {
    const axios = require("axios");
    const realGet = axios.get;
    process.env.FOOTBALL_API_KEY = "test";
    axios.get = async (url) => ({ data: { response: url.endsWith("/fixtures") ? [{
      fixture: { id: 77, timestamp: 5, status: { short: "2H" } },
      league: { season: 2026 }, goals: { home: 1, away: 0 }, players: [{ team: { id: 1 }, players: [] }],
    }] : [] } });
    try {
      const ref = db.doc("fixtures/2026/fixtures/77");
      await ref.set({ homeTeamId: 1, players: ["old"] });
      await require("../helperFunctions").fetchAllMatchData({ fixtureId: 77 });
      const doc = (await ref.get()).data();
      assert.equal("players" in doc, false);
      assert.equal(doc.homeTeamId, 1);
      assert.equal(doc.goals.home, 1);
      assert.deepEqual((await ref.collection("detail").doc("players").get()).data().players[0].team, { id: 1 });
    } finally {
      axios.get = realGet;
    }
  });

  test("[emulator] a match rated before the player map existed keeps its old ratings", async () => {
    await reset();
    await db.doc(`${base}/playerRatings/m1/players/p1`).set({ totalSubmits: 10, totalRating: 70 });
    await db.doc(`${base}/playerRatings/m1/players/p2`).set({ totalSubmits: 10, totalRating: 60 });
    await db.doc(`${base}/playerRatings/m1`).set({ motmTotalVotes: 3, playerVotes: { p1: 3 } });
    await queueVotes({ db, ...k, deltas: { ratings: m({ "p1.s": 1, "p1.r": 9 }) } });
    await publishMatch({ db, ...k });
    assert.deepEqual(await get(`${base}/playerRatings/m1`), {
      motmTotalVotes: 3,
      playerVotes: { p1: 3 },
      players: { p1: { totalSubmits: 11, totalRating: 79 }, p2: { totalSubmits: 10, totalRating: 60 } },
    });
    // And from then on the map itself is added to.
    await queueVotes({ db, ...k, deltas: { ratings: m({ "p2.s": 1, "p2.r": 5 }) } });
    await publishMatch({ db, ...k });
    assert.deepEqual((await get(`${base}/playerRatings/m1`)).players.p2, { totalSubmits: 11, totalRating: 65 });
  });

  test("[emulator] if the task queue is down the votes publish anyway", async () => {
    await reset();
    const { schedule, clock } = rig({ enqueue: async () => {
      throw new Error("tasks down");
    } });
    await queueVotes({ db, ...k, deltas: mood("1.happy"), schedule });
    clock.t += 1000;
    await queueVotes({ db, ...k, deltas: mood("1.happy"), schedule });
    assert.deepEqual((await get(`${base}/matchPulse/m1`)).moods, { 1: { happy: 2 } });
  });

  test("[emulator] a queued publish that never ran is replaced", async () => {
    await reset();
    const { clock, now, tasks } = rig();
    const enqueue = async (key, at) => void tasks.push({ key, at });
    const fresh = () => createScheduler({ db, logger: quiet, now, enqueue });
    await queueVotes({ db, ...k, deltas: mood("1.happy"), schedule: fresh() });
    clock.t += 1000;
    await queueVotes({ db, ...k, deltas: mood("1.happy"), schedule: fresh() });
    clock.t = tasks[0].at + LATE_MS + 1;
    await queueVotes({ db, ...k, deltas: mood("1.happy"), schedule: fresh() });
    assert.deepEqual((await get(`${base}/matchPulse/m1`)).moods, { 1: { happy: 3 } });
  });

  test("[emulator] the nightly drain empties every match and forgets quiet ones", async () => {
    await reset();
    await queueVotes({ db, ...k, deltas: { predictions: m({ "result.home": 1, "result.totalVotes": 1 }) } });
    await queueVotes({ db, ...k, matchId: "m2", deltas: { motm: m({ motmTotalVotes: 1, "playerVotes.p1": 1 }) } });
    await db.doc("voteQueue/old").set({ nextAt: 5 });
    assert.equal(await drainVoteQueues({ db, logger: quiet }), 2);
    assert.deepEqual(await get(`${base}/predictions/m1`), { result: { home: 1, totalVotes: 1 } });
    assert.deepEqual(await get(`${base}/playerRatings/m2`), { motmTotalVotes: 1, playerVotes: { p1: 1 } });
    assert.equal((await db.doc("voteQueue/old").get()).exists, false);
    assert.equal(await waiting(), 0);
    assert.ok(BUCKETS >= 10);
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

/**
 * Server-side prediction totals: the pure half.
 *
 * Run with:  npm --prefix functions run test:aggregate
 *
 * No emulator. These cases pin what one fan's doc is worth to the crowd
 * totals, because the trigger (as a delta) and the nightly rebuild (as a sum)
 * both lean on it. If the two ever disagreed, the rebuild would "repair"
 * correct totals into wrong ones every night.
 */
const assert = require("node:assert/strict");

const {
  predictionContribution,
  contributionDelta,
  addContribution,
  toNested,
  flattenAggregate,
  sameAggregate,
} = require("../gamification/predictionAggregate");
const { rebuildMatchIds, SERVER_AGGREGATE_SINCE } = require("../gamification/predictionStore");

let passed = 0;
let failed = 0;

/**
 * Runs one named case, reporting rather than throwing so the whole suite runs.
 * @param {string} name - What the case protects.
 * @param {Function} fn - The case body.
 * @return {void}
 */
function it(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ ${name}\n      ${err.message.split("\n")[0]}`);
    failed++;
  }
}

const obj = (map) => Object.fromEntries([...map].sort());

console.log("\nContribution");

it("an empty or missing doc contributes nothing", () => {
  assert.equal(predictionContribution(null).size, 0);
  assert.equal(predictionContribution({ moodTaps: 4, players: { 1: 7 } }).size, 0);
});

it("a winner pick adds the choice and the denominator", () => {
  assert.deepEqual(obj(predictionContribution({ result: "draw" })), {
    "result.draw": 1,
    "result.totalVotes": 1,
  });
});

it("an unknown winner value is ignored", () => {
  assert.equal(predictionContribution({ result: "both" }).size, 0);
});

it("a scoreline adds the score, each side's goals and the denominator", () => {
  assert.deepEqual(obj(predictionContribution({ ScorePrediction: "2-1" })), {
    "awayGoals.1": 1,
    "homeGoals.2": 1,
    "scorePredictions.2-1": 1,
    totalScoreVotes: 1,
  });
});

it("a malformed scoreline is ignored rather than counted", () => {
  assert.equal(predictionContribution({ ScorePrediction: "2.1" }).size, 0);
  assert.equal(predictionContribution({ ScorePrediction: "999-1" }).size, 0);
});

it("a player to watch adds the player and the denominator", () => {
  assert.deepEqual(obj(predictionContribution({ preMatchMotm: "1100" })), {
    "preMatchMotm.1100": 1,
    preMatchMotmVotes: 1,
  });
});

it("an XI counts only once submitted", () => {
  const team = { 1: "10", 2: "20" };
  assert.equal(predictionContribution({ chosenTeam: team, formation: "4-3-3 Holding" }).size, 0);
  assert.deepEqual(
    obj(predictionContribution({ chosenTeam: team, formation: "4-3-2-1 (Xmas Tree)", teamSubmitted: true })),
    {
      "formations.4-3-2-1 (Xmas Tree)": 1,
      "positionConsensus.1.10": 1,
      "positionConsensus.2.20": 1,
      totalTeamSubmits: 1,
      "totalPlayersSubmits.10": 1,
      "totalPlayersSubmits.20": 1,
    },
  );
});

it("a forged XI can't stuff the aggregate", () => {
  const team = {};
  for (let i = 0; i < 500; i++) team[i] = String(i);
  team["a.b"] = "1";
  team[3] = "x.y";
  const c = predictionContribution({ chosenTeam: team, teamSubmitted: true, formation: "x.y" });
  const slots = [...c.keys()].filter((k) => k.startsWith("positionConsensus."));
  assert.ok(slots.length <= 11, `got ${slots.length} slots`);
  assert.ok([...c.keys()].every((k) => !k.includes("a.b") && !k.includes("x.y")));
  assert.ok(![...c.keys()].some((k) => k.startsWith("formations.")));
});

it("a player in two slots is one fan backing them", () => {
  const c = predictionContribution({ chosenTeam: { 1: "9", 2: "9" }, teamSubmitted: true });
  assert.equal(c.get("totalPlayersSubmits.9"), 1);
});

console.log("\nDelta (the trigger)");

it("a first vote adds; a repeat of the same doc adds nothing", () => {
  const doc = { result: "home" };
  assert.deepEqual(obj(contributionDelta(null, doc)), { "result.home": 1, "result.totalVotes": 1 });
  assert.equal(contributionDelta(doc, { ...doc, moodTaps: 3 }).size, 0);
});

it("changing a pick moves the vote and leaves the denominator alone", () => {
  assert.deepEqual(obj(contributionDelta({ result: "home" }, { result: "away" })), {
    "result.away": 1,
    "result.home": -1,
  });
});

it("2-1 to 2-0 keeps the home goals and moves the away goals", () => {
  assert.deepEqual(obj(contributionDelta({ ScorePrediction: "2-1" }, { ScorePrediction: "2-0" })), {
    "awayGoals.0": 1,
    "awayGoals.1": -1,
    "scorePredictions.2-0": 1,
    "scorePredictions.2-1": -1,
  });
});

it("deleting the doc withdraws everything it added", () => {
  const doc = { result: "draw", preMatchMotm: "5" };
  const d = contributionDelta(doc, null);
  assert.ok([...d.values()].every((v) => v === -1));
  assert.equal(d.size, predictionContribution(doc).size);
});

console.log("\nRebuild (the nightly repair)");

it("summing contributions equals applying every delta in turn", () => {
  const history = [
    [null, { result: "home" }],
    [{ result: "home" }, { result: "away", ScorePrediction: "1-1" }],
  ];
  const viaDeltas = new Map();
  for (const [b, a] of history) addContribution(viaDeltas, contributionDelta(b, a));
  for (const [k, v] of viaDeltas) if (v === 0) viaDeltas.delete(k);
  const viaRebuild = addContribution(new Map(), predictionContribution({ result: "away", ScorePrediction: "1-1" }));
  assert.ok(sameAggregate(viaDeltas, viaRebuild));
});

it("nesting and flattening round-trip, and zeros don't count as a difference", () => {
  const flat = new Map([["result.home", 2], ["result.totalVotes", 2], ["positionConsensus.7.11", 1]]);
  const nested = toNested(flat);
  assert.deepEqual(nested.positionConsensus, { 7: { 11: 1 } });
  const stored = { ...nested, result: { ...nested.result, away: 0 } };
  assert.ok(sameAggregate(flattenAggregate(stored), flat));
});

it("only recent finished matches after the switch are rebuilt", () => {
  const now = SERVER_AGGREGATE_SINCE + 30 * 86400;
  const fixtures = new Map([
    ["old", { timestamp: SERVER_AGGREGATE_SINCE - 86400 }],
    ["stale", { timestamp: now - 9 * 86400 }],
    ["recent", { timestamp: now - 2 * 86400 }],
    ["future", { timestamp: now + 86400 }],
  ]);
  assert.deepEqual([...rebuildMatchIds(fixtures, now)], ["recent"]);
  // Right after the switch, the cutoff wins over the seven-day window.
  const early = new Map([["before", { timestamp: SERVER_AGGREGATE_SINCE - 3600 }]]);
  assert.equal(rebuildMatchIds(early, SERVER_AGGREGATE_SINCE + 3600).size, 0);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);

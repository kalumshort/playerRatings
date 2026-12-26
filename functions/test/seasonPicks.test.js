/**
 * Season predictions: totals, scoring and resolving the real answers.
 * Run with:  node functions/test/seasonPicks.test.js
 */
const assert = require("node:assert/strict");
const { cleanPick, pickDelta, scorePicks, topScorersFrom, playerOfSeasonFrom } = require("../seasonPicks/picks");

let passed = 0;
let failed = 0;
const test = (name, fn) => {
  try {
    fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`  FAIL ${name}\n       ${error.message}`);
  }
};
const obj = (m) => Object.fromEntries(m);

test("picks are cleaned: positions 1-20, real ids, no coach", () => {
  assert.deepEqual(cleanPick({ position: 21, topScorer: "coach_9", playerOfSeason: "p.1" }), {
    position: null, topScorer: null, playerOfSeason: null,
  });
  assert.deepEqual(cleanPick({ position: 4, topScorer: "123" }), { position: 4, topScorer: "123", playerOfSeason: null });
});

test("a first pick counts the fan; a change moves only that answer", () => {
  assert.deepEqual(obj(pickDelta(null, { position: 3, topScorer: "9" })), { "position.3": 1, "topScorer.9": 1, total: 1 });
  assert.deepEqual(obj(pickDelta({ position: 3, topScorer: "9" }, { position: 2, topScorer: "9" })), {
    "position.3": -1, "position.2": 1,
  });
});

test("scoring: exact 50, one out 20, scorer 40 (ties count), POTS 30", () => {
  const result = { position: 3, topScorers: ["9", "10"], playerOfSeason: "7" };
  assert.equal(scorePicks({ position: 3, topScorer: "10", playerOfSeason: "7" }, result).points, 120);
  assert.equal(scorePicks({ position: 4 }, result).points, 20);
  assert.equal(scorePicks({ position: 6, topScorer: "1" }, result).points, 0);
  assert.equal(scorePicks({ position: 3 }, null).points, 0);
});

test("top scorer counts league goals for the club, not own goals or misses", () => {
  const goal = (pid, team, detail = "Normal Goal") => ({ type: "Goal", detail, team: { id: team }, player: { id: pid } });
  const fixtures = [
    { leagueId: 39, events: [goal(9, 42), goal(9, 42), goal(10, 42), goal(5, 50), goal(10, 42, "Own Goal")] },
    { leagueId: 39, events: [goal(10, 42), goal(10, 42, "Missed Penalty")] },
    { leagueId: 2, events: [goal(10, 42), goal(10, 42)] },
  ];
  assert.deepEqual(topScorersFrom(fixtures, 42, 39), { ids: ["9", "10"], goals: 2 });
});

test("Player of the Season needs 10 votes and skips the coach", () => {
  assert.equal(playerOfSeasonFrom({
    a: { totalSubmits: 9, totalRating: 90 },
    b: { totalSubmits: 20, totalRating: 150 },
    c: { totalSubmits: 12, totalRating: 96 },
    coach_1: { totalSubmits: 30, totalRating: 300 },
  }), "c");
  assert.equal(playerOfSeasonFrom({}), null);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

/**
 * Matchday notification rules.
 *
 * Run with:  npm --prefix functions run test:notifications
 *
 * No emulator: milestone detection is pure. The cases are the ones that would
 * annoy fans: a push for a moment that's already passed, two pushes for one
 * moment, or a push for a match that was called off.
 */
const assert = require("node:assert/strict");

const {
  detectMatchMilestones,
  isClosingSoonDue,
  messageFor,
} = require("../notifications/milestones");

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
    passed++;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL ${name}\n       ${err.message}`);
  }
}

const fixture = (short, elapsed = null, extra = {}) => ({
  fixture: { status: { short, elapsed } },
  teams: { home: { id: 42, name: "Arsenal" }, away: { id: 49, name: "Chelsea" } },
  goals: { home: 2, away: 1 },
  timestamp: 1800000000,
  lineups: [],
  ...extra,
});
const withLineups = { lineups: [{ team: { id: 42 } }, { team: { id: 49 } }] };

console.log("In-play milestones");

it("nothing before kick-off without team sheets", () => {
  assert.deepEqual(detectMatchMilestones(fixture("NS")), { send: [], skip: [] });
});

it("team news sends once the sheets arrive in the first half", () => {
  assert.deepEqual(detectMatchMilestones(fixture("1H", 3, withLineups)).send, ["lineups"]);
});

it("a claimed milestone is never returned again", () => {
  const r = detectMatchMilestones(fixture("1H", 3, withLineups), { lineups: true });
  assert.deepEqual(r, { send: [], skip: [] });
});

it("ratings open at 80 minutes, not before", () => {
  assert.deepEqual(detectMatchMilestones(fixture("2H", 79), { lineups: 1 }).send, []);
  assert.deepEqual(detectMatchMilestones(fixture("2H", 80), { lineups: 1 }).send, ["ratingsOpen"]);
});

it("extra time counts as ratings open", () => {
  assert.deepEqual(detectMatchMilestones(fixture("ET", 95), { lineups: 1 }).send, ["ratingsOpen"]);
});

it("team news that only turns up in the second half is skipped, not sent", () => {
  const r = detectMatchMilestones(fixture("2H", 60, withLineups));
  assert.deepEqual(r.send, []);
  assert.deepEqual(r.skip, ["lineups"]);
});

it("full time sends; a missed 80' is skipped so fans get one push", () => {
  const r = detectMatchMilestones(fixture("FT", 90), { lineups: 1 });
  assert.deepEqual(r.send, ["fullTime"]);
  assert.deepEqual(r.skip, ["ratingsOpen"]);
});

it("penalties and extra time finish as full time", () => {
  for (const s of ["AET", "PEN"]) {
    assert.ok(detectMatchMilestones(fixture(s, 120), { lineups: 1, ratingsOpen: 1 }).send.includes("fullTime"), s);
  }
});

it("a postponed or abandoned match sends nothing", () => {
  for (const s of ["PST", "ABD", "CANC", "SUSP"]) {
    assert.deepEqual(detectMatchMilestones(fixture(s, 50, withLineups)), { send: [], skip: [] }, s);
  }
});

console.log("Predictions close soon");

const now = 1800000000 - 90 * 60; // 90 minutes before kick-off

it("due between 2 hours and 30 minutes before kick-off", () => {
  assert.equal(isClosingSoonDue(fixture("NS"), {}, now), true);
});

it("not due too early, too late, or once claimed", () => {
  assert.equal(isClosingSoonDue(fixture("NS"), {}, 1800000000 - 3 * 3600), false);
  assert.equal(isClosingSoonDue(fixture("NS"), {}, 1800000000 - 10 * 60), false);
  assert.equal(isClosingSoonDue(fixture("NS"), { closingSoon: 1 }, now), false);
});

it("not due once the match has started or been postponed", () => {
  assert.equal(isClosingSoonDue(fixture("1H", 2), {}, now), false);
  assert.equal(isClosingSoonDue(fixture("PST"), {}, now), false);
});

console.log("Messages");

it("team news names the receiving club, home or away", () => {
  assert.equal(messageFor("lineups", fixture("1H"), "Chelsea").title, "Chelsea team news is in");
});

it("full time carries the score", () => {
  assert.equal(messageFor("fullTime", fixture("FT"), "Arsenal").title, "Full time: Arsenal 2-1 Chelsea");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);

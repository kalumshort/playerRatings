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
  isResultDue,
  madePredictions,
  resultMessage,
  messageFor,
} = require("../notifications/milestones");
const { wrappedLaunchDue, LAUNCH_WINDOW_MS } = require("../notifications/wrapped");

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

console.log("\nNext-morning result\n");

const HOUR = 60 * 60;
const KO = 1800000000;

it("result is due the morning after, once", () => {
  assert.equal(isResultDue(fixture("FT"), {}, KO + 14 * HOUR), true);
  assert.equal(isResultDue(fixture("FT"), { result: 1 }, KO + 14 * HOUR), false);
});

it("result is not due mid-match, too soon, too late or unfinished", () => {
  assert.equal(isResultDue(fixture("2H", 70), {}, KO + 14 * HOUR), false);
  assert.equal(isResultDue(fixture("FT"), {}, KO + 1 * HOUR), false);
  assert.equal(isResultDue(fixture("FT"), {}, KO + 31 * HOUR), false);
  assert.equal(isResultDue(fixture("PST"), {}, KO + 14 * HOUR), false);
});

it("only fans who made a call hear about it", () => {
  assert.equal(madePredictions({ moodTaps: 3 }), false);
  assert.equal(madePredictions(undefined), false);
  assert.equal(madePredictions({ ScorePrediction: "2-1" }), true);
  assert.equal(madePredictions({ chosenTeam: { 1: 7 } }), true);
});

it("result message lists what earned the points", () => {
  const m = resultMessage(fixture("FT"), {
    points: 79,
    breakdown: { correctResult: 15, exactScore: 40, xiHits: 24 },
  });
  assert.equal(m.title, "Your Arsenal v Chelsea result: +79 points");
  assert.equal(m.body, "Right result, exact score, 8/11 of the XI. See where you are on the table.");
});

it("perfect XI and player to watch read naturally", () => {
  const m = resultMessage(fixture("FT"), {
    points: 103,
    breakdown: { xiHits: 33, perfectXi: 50, playerToWatchInvolved: 20 },
  });
  assert.equal(m.body, "The perfect XI, your player to watch delivered. See where you are on the table.");
});

it("no points gets an honest, short message", () => {
  const m = resultMessage(fixture("FT"), { points: 0, breakdown: {} });
  assert.equal(m.title, "Arsenal v Chelsea: no points this time");
});

console.log("\nSeason Wrapped launch");

const OPENS = "2027-05-30T17:00:00Z";
const OPENS_MS = Date.parse(OPENS);

it("not due before Wrapped opens", () => {
  assert.equal(wrappedLaunchDue({ wrappedOpensAt: OPENS }, OPENS_MS - 1).due, false);
});

it("due once open, for the season that started the August before", () => {
  const out = wrappedLaunchDue({ wrappedOpensAt: OPENS }, OPENS_MS + 2 * HOUR * 1000);
  assert.deepEqual(out, { due: true, season: "2026" });
});

it("not due again once sent for that season", () => {
  const config = { wrappedOpensAt: OPENS, wrappedPushSentFor: "2026" };
  assert.equal(wrappedLaunchDue(config, OPENS_MS + HOUR * 1000).due, false);
});

it("not due long after opening (a late deploy doesn't push in July)", () => {
  assert.equal(wrappedLaunchDue({ wrappedOpensAt: OPENS }, OPENS_MS + LAUNCH_WINDOW_MS + 1).due, false);
});

it("not due without a date in config/season", () => {
  assert.equal(wrappedLaunchDue(null, OPENS_MS).due, false);
  assert.equal(wrappedLaunchDue({ wrappedOpensAt: "soon" }, OPENS_MS).due, false);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);

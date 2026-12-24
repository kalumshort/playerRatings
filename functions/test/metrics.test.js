/**
 * Daily metrics suite.
 *
 * Run with:  npm --prefix functions run test:metrics
 *
 * No emulator: the accumulator is pure. The properties under test are the ones
 * that would quietly corrupt the north-star number — a fan counted twice for
 * being in two groups, or a match outside the trailing week counting as
 * "weekly active".
 */
const assert = require("node:assert/strict");

const {
  createMetricsAccumulator,
  metricsDateKey,
  WEEK_SECONDS,
} = require("../gamification/metrics");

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

const NOW = 1800000000;
const DAY = 24 * 60 * 60;

const fixtures = new Map([
  ["recent", { timestamp: NOW - 2 * DAY }],
  ["old", { timestamp: NOW - 20 * DAY }],
  ["edge", { timestamp: NOW - WEEK_SECONDS }], // exactly a week ago: excluded
]);

const fresh = () => createMetricsAccumulator({ nowSeconds: NOW, fixtures });

console.log("metrics");

it("counts a fan in two groups once in the totals", () => {
  const m = fresh();
  m.recordMember("33", "u1");
  m.recordMember("007", "u1");
  m.recordParticipation("33", "u1", "recent");
  m.recordParticipation("007", "u1", "recent");

  const s = m.summarise();
  assert.equal(s.members, 1);
  assert.equal(s.seasonParticipants, 1);
  assert.equal(s.wav, 1);
  assert.equal(s.groups["33"].wav, 1);
  assert.equal(s.groups["007"].wav, 1);
});

it("only counts matches inside the trailing week as WAV", () => {
  const m = fresh();
  m.recordMember("33", "u1");
  m.recordMember("33", "u2");
  m.recordMember("33", "u3");
  m.recordParticipation("33", "u1", "recent");
  m.recordParticipation("33", "u2", "old");
  m.recordParticipation("33", "u3", "edge");

  const s = m.summarise();
  assert.equal(s.seasonParticipants, 3);
  assert.equal(s.wav, 1);
});

it("treats an unknown fixture as not weekly-active, not as a crash", () => {
  const m = fresh();
  m.recordMember("33", "u1");
  m.recordParticipation("33", "u1", "not-loaded");

  const s = m.summarise();
  assert.equal(s.seasonParticipants, 1);
  assert.equal(s.wav, 0);
});

it("reports the activation rate, and null with no members", () => {
  const m = fresh();
  m.recordMember("33", "u1");
  m.recordMember("33", "u2");
  m.recordMember("33", "u3");
  m.recordMember("33", "u4");
  m.recordParticipation("33", "u1", "old");
  assert.equal(m.summarise().seasonActivationRate, 0.25);

  assert.equal(fresh().summarise().seasonActivationRate, null);
});

it("keys the day in UK time, not UTC", () => {
  // 23:30 UTC on 30 June is 00:30 BST on 1 July.
  assert.equal(metricsDateKey(new Date("2027-06-30T23:30:00Z")), "2027-07-01");
  // In winter UK time is UTC.
  assert.equal(metricsDateKey(new Date("2026-12-27T23:30:00Z")), "2026-12-27");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

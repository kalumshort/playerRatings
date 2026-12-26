/**
 * Fan Player of the Month and badges.
 * Run with:  npm run test:awards
 */
import assert from "node:assert/strict";

import {
  AWARD_MIN_VOTES,
  buildMonthlyAwards,
  monthKey,
  awardSentence,
} from "../src/lib/awards/awards.ts";
import { badgesFor, earnedCount, BADGES } from "../src/lib/badges/badges.ts";

let passed = 0;
let failed = 0;
const test = (name, fn) => {
  try {
    fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL ${name}\n       ${err.message}`);
  }
};

const ts = (iso) => Math.floor(Date.parse(iso) / 1000);
const fx = (id, iso, short = "FT") => ({ id, timestamp: ts(iso), fixture: { status: { short } } });
const t = (avg, votes = 10) => ({ totalRating: avg * votes, totalSubmits: votes });

console.log("Player of the Month");

test("months are UK calendar months", () => {
  assert.equal(monthKey(ts("2026-12-31T23:30:00Z")), "2026-12");
  // 23:30 UTC on 31 Mar is 00:30 BST on 1 Apr.
  assert.equal(monthKey(ts("2027-03-31T23:30:00Z")), "2027-04");
});

test("the highest average over enough matches wins", () => {
  const fixtures = [fx("1", "2026-12-06T15:00:00Z"), fx("2", "2026-12-13T15:00:00Z"), fx("3", "2026-12-20T15:00:00Z"), fx("4", "2027-01-03T15:00:00Z", "NS")];
  const ratings = {
    10: { 1: t(8), 2: t(8.4), 3: t(7.8) },
    7: { 1: t(9.5) }, // one match: not enough
    41: { 1: t(8.5), 2: t(8.1) },
    9: { 2: t(9.9, AWARD_MIN_VOTES - 1), 3: t(9.9, AWARD_MIN_VOTES - 1) }, // too few votes
    coach_1: { 1: t(10), 2: t(10) },
  };
  const names = { 10: "Bukayo Saka", 7: "Kai Havertz", 41: "Declan Rice", 9: "Gabriel Jesus" };
  const [dec] = buildMonthlyAwards({ ratings, fixtures, names, nowSeconds: ts("2027-02-01T00:00:00Z") });
  assert.equal(dec.key, "2026-12");
  assert.equal(dec.label, "December 2026");
  assert.equal(dec.matchCount, 3);
  assert.equal(dec.inProgress, false);
  assert.equal(dec.winner.name, "Declan Rice");
  assert.equal(dec.winner.average, 8.3);
  assert.deepEqual(dec.podium.map((p) => p.playerId), ["41", "10"]);
  assert.match(awardSentence(dec, "Arsenal"), /^Declan Rice won Arsenal fans' Player of the Month for December 2026, rated 8\.3 across 2 matches\.$/);
});

test("a one-match month needs only that match, and the current month is in progress", () => {
  const fixtures = [fx("1", "2027-01-03T15:00:00Z")];
  const [jan] = buildMonthlyAwards({ ratings: { 7: { 1: t(9) } }, fixtures, names: { 7: "Kai Havertz" }, nowSeconds: ts("2027-01-10T00:00:00Z") });
  assert.equal(jan.winner.name, "Kai Havertz");
  assert.equal(jan.inProgress, true);
  assert.match(awardSentence(jan, "Arsenal"), /is leading/);
});

test("a month without enough ratings has no winner", () => {
  const [m] = buildMonthlyAwards({ ratings: {}, fixtures: [fx("1", "2026-11-01T15:00:00Z")], names: {}, nowSeconds: ts("2027-01-01T00:00:00Z") });
  assert.equal(m.winner, null);
  assert.equal(awardSentence(m, "Arsenal"), null);
});

console.log("Badges");

const none = { matches: 0, correctResults: 0, exactScores: 0, perfectXis: 0, fullNineties: 0, ratedMatches: 0, bestStreak: 0, referrals: 0 };

test("a new fan has no badges, with progress shown", () => {
  const b = badgesFor(none);
  assert.equal(earnedCount(b), 0);
  assert.equal(b.length, BADGES.length);
  assert.equal(b.find((x) => x.id === "called-it").progress, "0/5");
  assert.equal(b.find((x) => x.id === "spot-on").progress, null);
});

test("thresholds unlock the right badges", () => {
  const b = badgesFor({ ...none, matches: 12, correctResults: 7, bestStreak: 6, ratedMatches: 3, referrals: 1 });
  const earned = b.filter((x) => x.earned).map((x) => x.id);
  assert.deepEqual(earned, ["first-call", "called-it", "five-in-a-row", "bring-a-mate"]);
  assert.equal(b.find((x) => x.id === "ever-present").progress, "6/10");
  assert.equal(b.find((x) => x.id === "critic").progress, "3/10");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);

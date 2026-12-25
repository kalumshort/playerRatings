/**
 * Sprint 6 polish: rating skips, "you vs the crowd", the pinned "You" row,
 * predictor accuracy and the Wrapped launch surfaces.
 *
 * Run with:  npm run test:polish
 */
import assert from "node:assert/strict";

import { doneMap, isSkipped, ratingProgress, remainingLabel } from "../src/lib/ratings/progress.ts";
import { scoreCrowdLine, winnerCrowdLine } from "../src/lib/predictions/crowd.ts";
import { pinnedRow, resultAccuracy } from "../src/lib/gamification/boardRows.ts";
import { showWrappedOnHome } from "../src/lib/config/wrapped.ts";
import { wrappedCaption } from "../src/lib/admin/captions.ts";

let passed = 0;
let failed = 0;
const test = (name, fn) => {
  try {
    fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL ${name}\n${err.stack}`);
  }
};

console.log("\nRating skips\n");

test("a skipped player counts as done; a rating beats a skip", () => {
  const p = ratingProgress(["1", "2", "coach_9"], { 1: 7 }, { 2: true, 1: true });
  assert.deepEqual(p, { rated: 1, skipped: 1, remaining: 1, canSubmit: false });
});

test("everyone rated or skipped, with one real rating, can submit", () => {
  assert.equal(ratingProgress([1, 2], { 1: 6.5 }, { 2: true }).canSubmit, true);
});

test("skipping everyone can't submit", () => {
  const p = ratingProgress([1, 2], {}, { 1: true, 2: true });
  assert.equal(p.remaining, 0);
  assert.equal(p.canSubmit, false);
});

test("an un-skip (false) is not a skip", () => {
  assert.equal(isSkipped({ 5: false }, 5), false);
  assert.equal(ratingProgress([5], {}, { 5: false }).remaining, 1);
});

test("the rail's done map has ratings and skips, ratings winning", () => {
  assert.deepEqual(doneMap({ 1: 7 }, { 1: true, 2: true, 3: false }), { 1: 7, 2: "skipped" });
  assert.equal(remainingLabel(1), "1 player left");
  assert.equal(remainingLabel(3), "3 players left");
});

console.log("\nYou vs the crowd\n");

const names = (side) => (side === "home" ? "Arsenal" : "Chelsea");

test("silent below five votes", () => {
  assert.equal(winnerCrowdLine("home", { home: 3, totalVotes: 4 }, names), null);
  assert.equal(scoreCrowdLine("2-1", { "2-1": 2, "1-0": 2 }), null);
});

test("majority, plurality and minority read differently", () => {
  assert.equal(
    winnerCrowdLine("home", { home: 7, draw: 2, away: 1, totalVotes: 10 }, names),
    "You're with the majority: 70% back Arsenal.",
  );
  assert.equal(
    winnerCrowdLine("draw", { home: 3, draw: 4, away: 3, totalVotes: 10 }, names),
    "Most fans agree with you: 40% expect a draw.",
  );
  assert.equal(
    winnerCrowdLine("away", { home: 7, draw: 1, away: 2, totalVotes: 10 }, names),
    "You're in the 20% who back Chelsea.",
  );
});

test("scorelines: alone, or with company", () => {
  assert.equal(scoreCrowdLine("3-3", { "3-3": 1, "1-0": 9 }), "Nobody else went 3-3. Bold.");
  assert.equal(scoreCrowdLine("2-1", { "2-1": 3, "1-0": 7 }), "30% of fans went 2-1 too.");
});

test("quiet until the fan's own vote has reached the totals", () => {
  assert.equal(winnerCrowdLine("away", { home: 9, draw: 1, away: 0, totalVotes: 10 }, names), null);
  assert.equal(scoreCrowdLine("4-4", { "1-0": 10 }), null);
});

console.log("\nThe pinned You row\n");

const entry = (uid, rank, extra = {}) => ({
  uid,
  rank,
  displayName: uid,
  xp: 100,
  matchesParticipated: 3,
  predictionPoints: 10,
  predictionsResolved: 2,
  resultsPredicted: 0,
  resultsCorrect: 0,
  weekXp: 0,
  weekMatches: 0,
  ...extra,
});

test("no pin when the fan is already on the board, or signed out", () => {
  const board = [entry("a", 1), entry("me", 2)];
  assert.equal(pinnedRow(board, entry("me", 2), "xp"), null);
  assert.equal(pinnedRow(board, null, "xp"), null);
});

test("pinned with their rank when outside the top of the board", () => {
  const out = pinnedRow([entry("a", 1)], entry("me", 73), "xp");
  assert.equal(out.state, "ranked");
  assert.equal(out.entry.rank, 73);
});

test("a nudge rather than a row when they've nothing on this board", () => {
  assert.deepEqual(pinnedRow([entry("a", 1)], entry("me", 0, { weekXp: 0 }), "weekXp"), { state: "unranked" });
});

test("accuracy needs three called results, and never tops 100%", () => {
  assert.equal(resultAccuracy({ resultsPredicted: 2, resultsCorrect: 2 }), null);
  assert.equal(resultAccuracy({ resultsPredicted: 8, resultsCorrect: 5 }), "63% results right");
  assert.equal(resultAccuracy({ resultsPredicted: 3, resultsCorrect: 9 }), "100% results right");
});

console.log("\nWrapped launch\n");

const OPENS = "2027-05-30T17:00:00Z";
const T = Date.parse(OPENS);

test("the home card shows from opening until the new season", () => {
  assert.equal(showWrappedOnHome(OPENS, T - 1), false);
  assert.equal(showWrappedOnHome(OPENS, T + 1), true);
  assert.equal(showWrappedOnHome(OPENS, T + 74 * 86400000), true);
  assert.equal(showWrappedOnHome(OPENS, T + 76 * 86400000), false);
});

test("the caption quotes the Player of the Season when there is one", () => {
  const withPots = wrappedCaption({
    clubName: "Arsenal",
    clubSlug: "arsenal",
    seasonLabel: "2026/27",
    playerOfSeason: { name: "Bukayo Saka", average: 7.94, votes: 120 },
  });
  assert.match(withPots, /^Arsenal fans' Player of the Season 2026\/27: Bukayo Saka, rated 7\.9 across 120 votes\./);
  assert.match(withPots, /https:\/\/11votes\.com\/arsenal\/wrapped$/);
  assert.match(
    wrappedCaption({ clubName: "Arsenal", clubSlug: "arsenal", seasonLabel: "2026/27" }),
    /^Arsenal fans' 2026\/27 season, in numbers\./,
  );
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);

// Mates league tables: ranking and per-fan season totals.
// Run with: npm run test:mates
import assert from "node:assert/strict";
import { rankBoard, summariseRows } from "../src/lib/mates/board.ts";

let passed = 0;
let failed = 0;
const it = (name, fn) => {
  try {
    fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL ${name}\n       ${e.message}`);
  }
};

const row = (uid, name, xp, pp = 0, week = 0) => ({ uid, name, club: null, xp, predictionPoints: pp, weekXp: week });

it("ranks by the chosen metric, ties share a rank", () => {
  const ranked = rankBoard([row("a", "Ann", 50, 10), row("b", "Bob", 80, 10), row("c", "Cat", 50, 30)], "xp");
  assert.deepEqual(ranked.map((r) => [r.uid, r.rank]), [["b", 1], ["a", 2], ["c", 2]]);
  assert.deepEqual(rankBoard(ranked, "predictionPoints").map((r) => [r.uid, r.rank]), [["c", 1], ["a", 2], ["b", 2]]);
});

it("sums a fan's clubs for this season only, and shows their biggest club", () => {
  const s = summariseRows("u", [
    { season: "2026", groupId: "42", xp: 100, predictionPoints: 30, weekXp: 10, displayName: "Kal" },
    { season: "2026", groupId: "priv", xp: 40, predictionPoints: 5 },
    { season: "2025", groupId: "42", xp: 999 },
  ], "2026");
  assert.deepEqual(s, { uid: "u", name: "Kal", groupId: "42", xp: 140, predictionPoints: 35, weekXp: 10 });
});

it("a fan with no rows yet shows as zero, anonymously", () => {
  assert.deepEqual(summariseRows("u", [], "2026"), { uid: "u", name: "Anonymous fan", groupId: null, xp: 0, predictionPoints: 0, weekXp: 0 });
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

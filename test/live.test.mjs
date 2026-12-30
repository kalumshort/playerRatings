// The fan's own taps painted over the published live totals.
// Run with:  npm run test:live
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { overlayPicks } from "../src/lib/live/pulse.ts";
import { computeHeatBoard, overlayStances } from "../src/lib/live/heat.ts";

const { buildPulse } = createRequire(import.meta.url)("../functions/gamification/pulse.js");

let passed = 0;
const test = (name, fn) => {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

test("a tap the totals don't have yet is added", () => {
  const base = { 12: { happy: 3 } };
  assert.deepEqual(overlayPicks(base, {}, { 12: "happy", 13: "sad" }), { 12: { happy: 4 }, 13: { sad: 1 } });
  assert.deepEqual(base, { 12: { happy: 3 } });
});

test("once counted it is not added again", () => {
  const base = { 12: { happy: 4 } };
  assert.equal(overlayPicks(base, { 12: "happy" }, { 12: "happy" }), base);
});

test("changing a counted pick moves it, and an emptied count goes", () => {
  assert.deepEqual(overlayPicks({ e: { "🔥": 1, "⚽": 2 } }, { e: "🔥" }, { e: "⚽" }), { e: { "⚽": 3 } });
});

test("a stance shows until the counts include it, then stops adding", () => {
  const mine = { p1: { mood: "hot", subFor: null } };
  assert.equal(overlayStances({ p1: { hot: 4 } }, {}, mine).p1.hot, 5);
  assert.equal(overlayStances({ p1: { hot: 5 } }, mine, mine).p1.hot, 5);
});

test("momentum is the same from the summary as from the full history", () => {
  const full = { live: { p1: { hot: 6 } }, voterCount: 9 };
  for (let i = 60; i <= 70; i += 1) full[i] = { p1: { hot: 2, cold: i % 2 } };
  const pulse = buildPulse({ live: full, moods: {}, reactions: {}, minute: 69, publishedAt: 1 });
  assert.equal(computeHeatBoard(pulse.live, 70).p1.momentum, computeHeatBoard(full, 70).p1.momentum);
});

console.log(`\n${passed} passed`);

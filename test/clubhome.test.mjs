// Club home server seed: what the trimmed fixture list keeps.
// Run with: npm run test:clubhome
import assert from "node:assert/strict";
import { slimFixtures } from "../src/lib/seo/slimFixtures.ts";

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

const fx = (id, ts) => ({
  id, fixture: { timestamp: ts }, teams: {}, players: [1], events: [1], lineups: [1], statistics: [1],
  updatedAt: { toMillis: () => 123 },
});

it("keeps heavy fields only for the latest and next match, and never players", () => {
  const out = slimFixtures([fx("old", 100), fx("latest", 200), fx("next", 400), fx("later", 500)], 300);
  const byId = Object.fromEntries(out.map((f) => [f.id, f]));
  assert.equal(byId.old.events, undefined);
  assert.equal(byId.later.lineups, undefined);
  assert.deepEqual(byId.latest.events, [1]);
  assert.deepEqual(byId.next.lineups, [1]);
  assert.equal(byId.latest.players, undefined);
  assert.equal(byId.old.updatedAt, 123); // Timestamps become millis
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

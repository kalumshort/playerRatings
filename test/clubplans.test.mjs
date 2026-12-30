// The web plan mirror agrees with the server's.
// Run with:  npm run test:clubplans
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import * as web from "../src/lib/clubs/plans.ts";

const require = createRequire(import.meta.url);
const server = require("../functions/clubs/plans.js");

let passed = 0;
const test = (name, fn) => {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

test("limits, prices and statuses match the server", () => {
  assert.deepEqual(web.PLANS, server.PLANS);
  assert.deepEqual(web.PAID_PLANS, server.PAID_PLANS);
  assert.equal(web.OWNED_CLUB_LIMIT, server.OWNED_CLUB_LIMIT);
  assert.deepEqual(web.PAID_STATUSES, server.PAID_STATUSES);
});

test("slugify and effectivePlan agree", () => {
  for (const name of ["The Highbury Pod!", "Café & Co", "  --x--  ", "A".repeat(60)]) {
    assert.equal(web.slugify(name), server.slugify(name));
  }
  for (const g of [
    null,
    { plan: "free" },
    { plan: "pro", planStatus: "active" },
    { plan: "pro", planStatus: "canceled" },
    { plan: "creator", planStatus: "trialing" },
    { plan: "channel", planStatus: "past_due" },
    { plan: "partner", planStatus: "active", memberLimit: 25000 },
    { plan: "partner", planStatus: "active" },
    { plan: "constructor", planStatus: "active" },
  ]) {
    assert.equal(web.effectivePlan(g), server.effectivePlan(g));
    if (g) assert.equal(web.memberLimitOf(g), server.memberLimitFor(g));
  }
});

test("the plan card line reads right", () => {
  assert.equal(web.priceLabel("pro"), "£13 a month");
  assert.equal(web.priceLabel("channel", "season"), "£4,990 a season");
  assert.equal(web.priceLabel("partner"), "Custom");
  assert.equal(web.priceLabel("free"), "£0");
  assert.equal(web.planSummary({ plan: "free" }, 12).line, "Free · 12 of 30 members");
  assert.match(
    web.planSummary({ plan: "pro", planStatus: "active", planCancelAtPeriodEnd: true, planRenewsAt: { seconds: 1800000000 } }, 40).line,
    /^Pro · 40 of 250 members · Ends on \d+ \w+ \d{4}$/,
  );
  assert.equal(web.planSummary({ plan: "channel", planStatus: "active" }, 1234).line, "Channel · 1,234 of 10,000 members");
  assert.match(web.planSummary({ plan: "pro", planStatus: "past_due" }, null).line, /Payment failed/);
});

console.log(`\n${passed} passed`);

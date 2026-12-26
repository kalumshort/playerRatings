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

test("limits, price and statuses match the server", () => {
  assert.deepEqual(web.PLANS, server.PLANS);
  assert.equal(web.PRO_PRICE.unitAmount, server.PRO_PRICE.unitAmount);
  assert.equal(web.PRO_PRICE.currency, server.PRO_PRICE.currency);
  assert.equal(web.PRO_PRICE.interval, server.PRO_PRICE.interval);
  assert.equal(web.OWNED_CLUB_LIMIT, server.OWNED_CLUB_LIMIT);
  assert.deepEqual(web.PRO_STATUSES, server.PRO_STATUSES);
});

test("slugify and effectivePlan agree", () => {
  for (const name of ["The Highbury Pod!", "Café & Co", "  --x--  ", "A".repeat(60)]) {
    assert.equal(web.slugify(name), server.slugify(name));
  }
  for (const g of [null, { plan: "pro", planStatus: "active" }, { plan: "pro", planStatus: "canceled" }, { plan: "free" }]) {
    assert.equal(web.effectivePlan(g), server.effectivePlan(g));
  }
});

test("the plan card line reads right", () => {
  assert.equal(web.proPriceLabel(), "£5 a month");
  assert.equal(web.planSummary({ plan: "free" }, 12).line, "Free · 12 of 30 members");
  assert.match(
    web.planSummary({ plan: "pro", planStatus: "active", planCancelAtPeriodEnd: true, planRenewsAt: { seconds: 1800000000 } }, 40).line,
    /^Pro · 40 of 500 members · Ends on \d+ \w+ \d{4}$/,
  );
  assert.match(web.planSummary({ plan: "pro", planStatus: "past_due" }, null).line, /Payment failed/);
});

console.log(`\n${passed} passed`);

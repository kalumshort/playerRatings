/**
 * Private clubs and Stripe billing. The pure cases always run; the Firestore
 * cases need the emulator.
 * Run with:  npm --prefix functions run test:clubs
 */
const assert = require("node:assert/strict");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const plans = require("../clubs/plans");

const withEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
let db = null;
if (withEmulator) {
  initializeApp({ projectId: "clubs-test" });
  db = getFirestore();
}

let passed = 0;
let failed = 0;
const cases = [];
const test = (name, fn, { emulator = false } = {}) => cases.push([name, fn, emulator]);

// ── Pure ────────────────────────────────────────────────────────────────────

test("names and slugs are cleaned and checked", () => {
  assert.equal(plans.cleanClubName("  The   Highbury\u0007 Pod "), "The Highbury Pod");
  assert.equal(plans.cleanClubName("ab"), null);
  assert.equal(plans.cleanClubName("x".repeat(41)), null);
  assert.equal(plans.slugify("The Highbury Pod!"), "the-highbury-pod");
  assert.equal(plans.slugify("Café & Co"), "cafe-and-co");
  assert.equal(plans.isValidSlug("the-highbury-pod"), true);
  assert.equal(plans.isValidSlug("admin"), false);
  assert.equal(plans.isValidSlug("ab"), false);
  assert.equal(plans.isValidSlug("-abc"), false);
  assert.equal(plans.isValidSlug("a--b"), false);
  assert.equal(plans.isValidSlug("arsenal", ["arsenal"]), false);
});

test("member caps follow the plan; hubs and hand-made clubs have none", () => {
  assert.equal(plans.memberLimitFor({ groupType: "club", league: "premier-league" }), null);
  assert.equal(plans.memberLimitFor({ groupClubId: "33", visibility: "private" }), null);
  assert.equal(plans.memberLimitFor({ plan: "free" }), plans.PLANS.free.memberLimit);
  assert.equal(plans.memberLimitFor({ plan: "pro", planStatus: "active" }), plans.PLANS.pro.memberLimit);
  assert.equal(plans.memberLimitFor({ plan: "pro", planStatus: "past_due" }), plans.PLANS.pro.memberLimit);
  assert.equal(plans.memberLimitFor({ plan: "pro", planStatus: "canceled" }), plans.PLANS.free.memberLimit);
  assert.equal(plans.memberLimitFor({ plan: "creator", planStatus: "active" }), 2000);
  assert.equal(plans.memberLimitFor({ plan: "channel", planStatus: "active" }), 10000);
  assert.equal(plans.memberLimitFor({ plan: "partner", planStatus: "active", memberLimit: 25000 }), 25000);
  assert.equal(plans.memberLimitFor({ plan: "partner", planStatus: "active" }), 10000, "a Partner with no cap set isn't unlimited");
  assert.equal(plans.memberLimitFor({ plan: "partner", planStatus: "canceled", memberLimit: 25000 }), 30);
  assert.equal(plans.memberLimitFor({ plan: "platinum", planStatus: "active" }), 30);
});

test("subscription states map to plan fields", () => {
  const active = plans.planFieldsFromSubscription({
    status: "active", current_period_end: 1800000000, cancel_at_period_end: true,
  });
  assert.equal(active.plan, "pro");
  assert.equal(active.planCancelAtPeriodEnd, true);
  assert.equal(active.planRenewsAt.getTime(), 1800000000 * 1000);
  assert.equal(active.memberLimit, plans.PLANS.pro.memberLimit);
  const itemPeriod = plans.planFieldsFromSubscription({
    status: "trialing", items: { data: [{ current_period_end: 1800000001 }] },
  });
  assert.equal(itemPeriod.planRenewsAt.getTime(), 1800000001 * 1000);
  const ended = plans.planFieldsFromSubscription({ status: "canceled" });
  assert.equal(ended.plan, "free");
  assert.equal(ended.planRenewsAt, null);
  assert.equal(plans.planFieldsFromSubscription(null).plan, "free");
  // Every field the webhook writes is one the rules lock.
  assert.deepEqual(Object.keys(active).sort(), [...plans.PLAN_FIELDS].sort());
});

test("a subscription's price names the plan; metadata does for hand-made ones", () => {
  const sub = (lookup, metadata = {}, interval = "month") => ({
    status: "active", metadata, items: { data: [{ price: { lookup_key: lookup, recurring: { interval } } }] },
  });
  assert.deepEqual(plans.planFromSubscription(sub("club_creator_season_99000", { plan: "pro" })), { plan: "creator", interval: "season" });
  assert.deepEqual(plans.planFromSubscription(sub(null, { plan: "channel" }, "year")), { plan: "channel", interval: "season" });
  assert.deepEqual(plans.planFromSubscription(sub("club_platinum_month_1", {})), { plan: "pro", interval: "month" });
  const partner = plans.planFieldsFromSubscription(sub(null, { plan: "partner", memberLimit: "25000" }));
  assert.equal(partner.plan, "partner");
  assert.equal(partner.memberLimit, 25000);
  assert.equal(plans.planFieldsFromSubscription(sub("club_creator_month_9900")).memberLimit, 2000);
  assert.equal(plans.priceKey("pro", "season"), "club_pro_season_13000");
});

// What a full club costs in the busiest month the pricing was worked out for,
// in pounds a member. Small clubs share less of the cost of a live match.
test("every fixed price keeps 30% in the worst month, and a season is ten months", () => {
  const worstCostPerMember = { pro: 0.0236, creator: 0.0195, channel: 0.019 };
  for (const [name, cost] of Object.entries(worstCostPerMember)) {
    const { month, season, memberLimit } = plans.PLANS[name];
    const price = month / 100;
    // VAT, then cards (1.5% + 20p), Managed Payments (3.5%) and Billing (0.7%).
    const received = price / 1.2 - price * 0.057 - 0.2;
    const kept = (received - memberLimit * cost) / price;
    assert.ok(kept >= 0.3, `${name} keeps ${(kept * 100).toFixed(1)}%`);
    assert.equal(season, month * 10);
  }
});

// ── Emulator ────────────────────────────────────────────────────────────────

const seed = async () => {
  await db.doc("groups/42").set({
    name: "Arsenal", slug: "arsenal", groupClubId: "42", groupType: "club",
    league: "premier-league", status: "active", logo: "l.png", accentColor: "#EF0107",
  });
  for (const uid of ["owner", "fan1", "fan2", "busy"]) {
    await db.doc(`users/${uid}`).set({ displayName: uid, email: `${uid}@example.com` });
  }
};

let store;
let billing;
let addMemberToGroup;
let club;

test("an owner creates a club that follows a hub", async () => {
  await seed();
  club = await store.createPrivateClub(db, "owner", { name: "Highbury Pod", clubId: "42" }, { addMemberToGroup });
  assert.equal(club.slug, "highbury-pod");
  const doc = (await db.doc(`groups/${club.groupId}`).get()).data();
  assert.equal(doc.groupClubId, "42");
  assert.equal(doc.plan, "free");
  assert.equal(doc.visibility, "private");
  assert.equal(doc.league, undefined, "no league key, so joining never swaps the fan's club hub");
  assert.equal((await db.doc(`groupUsers/${club.groupId}/owners/owner`).get()).exists, true);
  assert.equal((await db.doc(`groupSlugs/highbury-pod`).get()).get("groupId"), club.groupId);
}, { emulator: true });

test("a taken, reserved or hub slug is refused", async () => {
  await assert.rejects(
    store.createPrivateClub(db, "fan1", { name: "Highbury Pod", clubId: "42" }, { addMemberToGroup }),
    /already has that web address/,
  );
  await assert.rejects(
    store.createPrivateClub(db, "fan1", { name: "Whatever", slug: "arsenal", clubId: "42" }, { addMemberToGroup }),
    /isn't available/,
  );
  await assert.rejects(
    store.createPrivateClub(db, "fan1", { name: "Admin", clubId: "42" }, { addMemberToGroup }),
    /isn't available/,
  );
  await assert.rejects(
    store.createPrivateClub(db, "fan1", { name: "Real name", clubId: "999" }, { addMemberToGroup }),
    /Premier League club/,
  );
}, { emulator: true });

test("an owner can run three clubs at most", async () => {
  for (const n of [1, 2, 3]) {
    await store.createPrivateClub(db, "busy", { name: `Busy club ${n}`, clubId: "42" }, { addMemberToGroup });
  }
  await assert.rejects(
    store.createPrivateClub(db, "busy", { name: "Busy club 4", clubId: "42" }, { addMemberToGroup }),
    /up to 3/,
  );
}, { emulator: true });

test("a full Free club turns the next joiner away", async () => {
  const group = (await db.doc(`groups/${club.groupId}`).get()).data();
  await store.assertRoomToJoin(db, club.groupId, group); // 1 of 30
  const batch = db.batch();
  for (let i = 0; i < plans.PLANS.free.memberLimit - 1; i += 1) {
    batch.set(db.doc(`groupUsers/${club.groupId}/members/m${i}`), { uid: `m${i}` });
  }
  await batch.commit();
  await assert.rejects(store.assertRoomToJoin(db, club.groupId, group), /is full/);
  // Inside a transaction too, as joinGroupByCode calls it.
  await assert.rejects(
    db.runTransaction((tx) => store.assertRoomToJoin(db, club.groupId, group, tx)),
    /is full/,
  );
  // A club hub never fills.
  await store.assertRoomToJoin(db, "42", (await db.doc("groups/42").get()).data());
}, { emulator: true });

test("Free allows one admin", async () => {
  const group = (await db.doc(`groups/${club.groupId}`).get()).data();
  await store.assertRoomForAdmin(db, club.groupId, group);
  await db.doc(`groupUsers/${club.groupId}/admins/a1`).set({ uid: "a1" });
  await assert.rejects(store.assertRoomForAdmin(db, club.groupId, group), /already has 1 admin\./);
  await store.assertRoomForAdmin(db, club.groupId, { ...group, plan: "pro", planStatus: "active" });
  await db.doc(`groupUsers/${club.groupId}/admins/a1`).delete();
}, { emulator: true });

// A stand-in for the Stripe client: just the calls billing.js makes.
const fakeStripe = (subs) => {
  const made = { prices: [], configs: [], checkouts: [], portals: [] };
  return {
    made,
    subscriptions: { retrieve: async (id) => subs[id] },
    products: { create: async ({ id }) => {
      if (made.prices.some((p) => p.product === id)) {
        throw Object.assign(new Error("exists"), { code: "resource_already_exists" });
      }
      return { id };
    } },
    prices: {
      list: async ({ lookup_keys: [key] }) => ({ data: made.prices.filter((p) => p.lookup_key === key) }),
      create: async (args) => {
        const price = { id: `price_${args.lookup_key}`, ...args };
        made.prices.push(price);
        return price;
      },
    },
    checkout: { sessions: { create: async (args) => {
      made.checkouts.push(args);
      return { url: `https://checkout.test/${args.client_reference_id}` };
    } } },
    billingPortal: {
      configurations: {
        list: async () => ({ data: made.configs }),
        create: async (args) => {
          made.configs.push({ id: `bpc_${made.configs.length}`, ...args });
          return made.configs.at(-1);
        },
      },
      sessions: { create: async (args) => {
        made.portals.push(args);
        return { url: `https://portal.test/${args.customer}` };
      } },
    },
  };
};

test("checkout is for the owner only and points back at the club", async () => {
  const stripe = fakeStripe({});
  await assert.rejects(billing.createCheckout(db, stripe, "fan1", club.groupId), /Only the club's owner/);
  await assert.rejects(billing.createCheckout(db, stripe, "owner", "42"), /Only the club's owner|hubs/);
  const res = await billing.createCheckout(db, stripe, "owner", club.groupId);
  assert.equal(res.url, `https://checkout.test/${club.groupId}`);
  await assert.rejects(billing.createPortal(db, stripe, "owner", club.groupId), /no billing yet/);
}, { emulator: true });

test("each plan is charged at its own price, made in Stripe once", async () => {
  const stripe = fakeStripe({});
  await Promise.all([1, 2].map(() =>
    billing.createCheckout(db, stripe, "owner", club.groupId, { plan: "creator", interval: "season" })));
  await billing.createCheckout(db, stripe, "owner", club.groupId, { plan: "creator", interval: "month" });
  assert.deepEqual(
    stripe.made.prices.map((p) => [p.product, p.unit_amount, p.recurring.interval, p.tax_behavior]),
    [["11votes_club_creator", 99000, "year", "inclusive"], ["11votes_club_creator", 9900, "month", "inclusive"]],
  );
  assert.equal(stripe.made.checkouts[0].line_items[0].price, "price_club_creator_season_99000");
  for (const args of [{ plan: "channel" }, { plan: "partner" }, { plan: "free" }, { plan: "constructor" }, { plan: "pro", interval: "week" }]) {
    await assert.rejects(billing.createCheckout(db, stripe, "owner", club.groupId, args), /set up by email/);
  }
}, { emulator: true });

test("the webhook upgrades the club once, then downgrades it on cancel", async () => {
  const subs = {
    sub_1: {
      id: "sub_1", status: "active", customer: "cus_1",
      current_period_end: 1800000000, cancel_at_period_end: false, metadata: { groupId: club.groupId },
    },
  };
  const stripe = fakeStripe(subs);
  const completed = {
    id: "evt_1", type: "checkout.session.completed",
    data: { object: { mode: "subscription", subscription: "sub_1", client_reference_id: club.groupId } },
  };
  const first = await billing.handleStripeEvent(db, stripe, completed);
  assert.equal(first.handled, true);
  let doc = (await db.doc(`groups/${club.groupId}`).get()).data();
  assert.equal(doc.plan, "pro");
  assert.equal(doc.memberLimit, plans.PLANS.pro.memberLimit);
  assert.equal((await db.doc(`groupBilling/${club.groupId}`).get()).get("customerId"), "cus_1");

  const replay = await billing.handleStripeEvent(db, stripe, completed);
  assert.equal(replay.reason, "duplicate");

  // Now the club has room again.
  await store.assertRoomToJoin(db, club.groupId, doc);

  const portal = await billing.createPortal(db, stripe, "owner", club.groupId);
  assert.equal(portal.url, "https://portal.test/cus_1");
  await assert.rejects(billing.createCheckout(db, stripe, "owner", club.groupId), /already on Pro/);

  // Paying already: moving up changes that subscription, never starts a second.
  subs.sub_1.items = { data: [{ id: "si_1", price: { lookup_key: "club_pro_month_1300" } }] };
  await billing.createCheckout(db, stripe, "owner", club.groupId, { plan: "creator" });
  assert.equal(stripe.made.checkouts.length, 0);
  assert.deepEqual(stripe.made.portals.at(-1).flow_data.subscription_update_confirm, {
    subscription: "sub_1", items: [{ id: "si_1", price: "price_club_creator_month_9900", quantity: 1 }],
  });
  assert.equal(stripe.made.configs.length, 1);
  assert.equal(stripe.made.configs[0].features.subscription_update.products.length, 2);

  // Stripe then tells us about the new price, and the caps follow it.
  subs.sub_1.items.data[0].price.lookup_key = "club_creator_month_9900";
  await billing.handleStripeEvent(db, stripe, {
    id: "evt_up", type: "customer.subscription.updated",
    data: { object: { id: "sub_1", metadata: { groupId: club.groupId } } },
  });
  doc = (await db.doc(`groups/${club.groupId}`).get()).data();
  assert.deepEqual([doc.plan, doc.planInterval, doc.memberLimit], ["creator", "month", 2000]);

  // An out-of-date "updated" event still lands on Stripe's current state.
  subs.sub_1 = { ...subs.sub_1, status: "canceled" };
  await billing.handleStripeEvent(db, stripe, {
    id: "evt_2", type: "customer.subscription.updated",
    data: { object: { id: "sub_1", status: "active", metadata: { groupId: club.groupId } } },
  });
  doc = (await db.doc(`groups/${club.groupId}`).get()).data();
  assert.equal(doc.plan, "free");
  assert.equal(doc.planStatus, "canceled");
}, { emulator: true });

test("an old subscription ending doesn't undo a newer one", async () => {
  const subs = {
    sub_new: { id: "sub_new", status: "active", customer: "cus_1", metadata: { groupId: club.groupId } },
    sub_old: { id: "sub_old", status: "canceled", customer: "cus_1", metadata: { groupId: club.groupId } },
  };
  const stripe = fakeStripe(subs);
  await billing.handleStripeEvent(db, stripe, {
    id: "evt_3", type: "customer.subscription.created", data: { object: { id: "sub_new", metadata: { groupId: club.groupId } } },
  });
  const res = await billing.handleStripeEvent(db, stripe, {
    id: "evt_4", type: "customer.subscription.deleted", data: { object: { id: "sub_old", metadata: { groupId: club.groupId } } },
  });
  assert.equal(res.reason, "stale-subscription");
  assert.equal((await db.doc(`groups/${club.groupId}`).get()).get("plan"), "pro");
}, { emulator: true });

test("a failure releases the event so Stripe's retry runs", async () => {
  const broken = { subscriptions: { retrieve: async () => {
 throw new Error("stripe down");
} } };
  const event = {
    id: "evt_5", type: "customer.subscription.updated", data: { object: { id: "sub_new", metadata: { groupId: club.groupId } } },
  };
  await assert.rejects(billing.handleStripeEvent(db, broken, event), /stripe down/);
  assert.equal((await db.doc("stripeEvents/evt_5").get()).exists, false);
}, { emulator: true });

(async () => {
  if (withEmulator) {
    store = require("../clubs/clubStore");
    billing = require("../clubs/billing");
    ({ addMemberToGroup } = require("../helperFunctions"));
  }
  for (const [name, fn, emulator] of cases) {
    if (emulator && !withEmulator) continue;
    try {
      await fn();
      passed += 1;
      console.log(`  ok  ${name}`);
    } catch (error) {
      failed += 1;
      console.log(`  FAIL ${name}\n       ${error.message}`);
    }
  }
  console.log(`\n${passed} passed, ${failed} failed${withEmulator ? "" : " (emulator cases skipped)"}`);
  process.exit(failed ? 1 : 0);
})();

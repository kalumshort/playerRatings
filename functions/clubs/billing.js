// Stripe for private clubs: Checkout to start a paid plan, the customer portal
// to change or cancel it, and the webhook that keeps the club's plan in step.
//
// Every function takes the Stripe client as an argument, so tests pass a fake
// and only index.js knows about the secret key.
const { PLANS, INTERVALS, CHECKOUT, effectivePlan, priceKey } = require("./plans");
const {
  ClubError,
  isClubOwner,
  billingRef,
  claimStripeEvent,
  releaseStripeEvent,
  applySubscription,
} = require("./clubStore");

const SITE = "https://11votes.com";

// The owner's club, or a ClubError.
const ownedClub = async (db, uid, groupId) => {
  if (!groupId) throw new ClubError("invalid-argument", "Missing club.");
  const [snap, owner] = await Promise.all([
    db.collection("groups").doc(String(groupId)).get(),
    isClubOwner(db, groupId, uid),
  ]);
  if (!snap.exists) throw new ClubError("not-found", "Club not found.");
  if (!owner) throw new ClubError("permission-denied", "Only the club's owner can manage billing.");
  const group = snap.data();
  if (group.groupType === "club" || group.league) {
    throw new ClubError("failed-precondition", "Club hubs don't have plans.");
  }
  return group;
};

// Prices and the portal's settings are made in Stripe the first time they're
// needed, so test mode and live mode set themselves up. Remembered per client.
const known = new WeakMap();
const remember = (stripe, key, make) => {
  if (!known.has(stripe)) known.set(stripe, new Map());
  const cache = known.get(stripe);
  if (!cache.has(key)) {
    // A failure isn't remembered, so the next owner's click tries again.
    cache.set(key, make().catch((error) => {
      cache.delete(key);
      throw error;
    }));
  }
  return cache.get(key);
};

// The Stripe price for a plan, as { id, product }.
const priceFor = (stripe, plan, interval) => remember(stripe, `${plan}/${interval}`, async () => {
  const key = priceKey(plan, interval);
  const found = await stripe.prices.list({ lookup_keys: [key], active: true, limit: 1 });
  if (found.data[0]) return found.data[0];

  const product = `11votes_club_${plan}`;
  try {
    await stripe.products.create({
      id: product,
      name: `11Votes private club: ${PLANS[plan].name}`,
      tax_code: CHECKOUT.taxCode,
    });
  } catch (error) {
    if (error.code !== "resource_already_exists") throw error;
  }
  return stripe.prices.create(
    {
      product,
      currency: CHECKOUT.currency,
      unit_amount: PLANS[plan][interval],
      recurring: { interval: INTERVALS[interval] },
      tax_behavior: CHECKOUT.taxBehavior,
      lookup_key: key,
    },
    // Two owners clicking at once get the same price, not two.
    { idempotencyKey: `price_${key}` },
  );
});

const SELF_SERVE = Object.keys(PLANS).filter((plan) => PLANS[plan].selfServe && PLANS[plan].month > 0);

// What owners can do in Stripe's portal: pay, cancel, and switch between the
// self-serve plans.
const portalConfig = (stripe) => remember(stripe, "portal", async () => {
  const intervals = Object.keys(INTERVALS);
  const version = SELF_SERVE.flatMap((plan) => intervals.map((i) => priceKey(plan, i))).join(",");
  const existing = await stripe.billingPortal.configurations.list({ active: true, limit: 100 });
  const match = existing.data.find((c) => c.metadata?.prices === version);
  if (match) return match;

  const products = await Promise.all(SELF_SERVE.map(async (plan) => {
    const prices = [];
    for (const interval of intervals) prices.push(await priceFor(stripe, plan, interval));
    return { product: `11votes_club_${plan}`, prices: prices.map((p) => p.id) };
  }));
  return stripe.billingPortal.configurations.create({
    metadata: { prices: version },
    business_profile: { privacy_policy_url: `${SITE}/privacy`, terms_of_service_url: `${SITE}/terms` },
    features: {
      customer_update: { enabled: true, allowed_updates: ["email", "address", "name"] },
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      subscription_cancel: { enabled: true, mode: "at_period_end" },
      subscription_update: {
        enabled: true,
        default_allowed_updates: ["price"],
        // Moving up pays the difference there and then.
        proration_behavior: "always_invoice",
        products,
      },
    },
  });
});

// Where to send the owner to get `plan`: Checkout from Free, or Stripe's
// confirmation page when they're already paying for another plan.
const createCheckout = async (db, stripe, uid, groupId, { plan = "pro", interval = "month" } = {}) => {
  const group = await ownedClub(db, uid, groupId);
  if (!SELF_SERVE.includes(plan) || !INTERVALS[interval]) {
    throw new ClubError("invalid-argument", "That plan is set up by email. Get in touch and we'll sort it.");
  }
  const { name } = PLANS[plan];
  const current = effectivePlan(group);
  if (current === plan && (group.planInterval ?? "month") === interval) {
    throw new ClubError("failed-precondition", `This club is already on ${name}. Manage it from billing.`);
  }
  if (current !== "free" && !PLANS[current].selfServe) {
    throw new ClubError("failed-precondition", `Get in touch to change your ${PLANS[current].name} plan.`);
  }

  const billing = await billingRef(db, groupId).get();
  const customerId = billing.exists ? billing.get("customerId") : null;
  const back = `${SITE}/${group.slug}`;
  const price = await priceFor(stripe, plan, interval);

  if (current !== "free") {
    const sub = await stripe.subscriptions.retrieve(billing.get("subscriptionId"));
    const config = await portalConfig(stripe);
    const session = await stripe.billingPortal.sessions.create({
      customer: customerId,
      configuration: config.id,
      return_url: back,
      flow_data: {
        type: "subscription_update_confirm",
        subscription_update_confirm: {
          subscription: sub.id,
          items: [{ id: sub.items.data[0].id, price: price.id, quantity: 1 }],
        },
        after_completion: { type: "redirect", redirect: { return_url: `${back}?billing=success` } },
      },
    });
    return { url: session.url };
  }

  const metadata = { groupId: String(groupId), uid };
  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    line_items: [{ quantity: 1, price: price.id }],
    ...(customerId ? { customer: customerId } : {}),
    client_reference_id: String(groupId),
    metadata,
    subscription_data: { metadata },
    allow_promotion_codes: true,
    success_url: `${back}?billing=success`,
    cancel_url: `${back}?billing=cancelled`,
  });
  return { url: session.url };
};

// Opens the Stripe customer portal and returns its URL.
const createPortal = async (db, stripe, uid, groupId) => {
  const group = await ownedClub(db, uid, groupId);
  const billing = await billingRef(db, groupId).get();
  const customerId = billing.exists ? billing.get("customerId") : null;
  if (!customerId) {
    throw new ClubError("failed-precondition", "This club has no billing yet. Upgrade first.");
  }
  const config = await portalConfig(stripe);
  const session = await stripe.billingPortal.sessions.create({
    customer: customerId,
    configuration: config.id,
    return_url: `${SITE}/${group.slug}`,
  });
  return { url: session.url };
};

const SUBSCRIPTION_EVENTS = [
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
];

// Handles one verified webhook event. Always reads the subscription fresh from
// Stripe, so events arriving out of order still land on the latest state.
const handleStripeEvent = async (db, stripe, event) => {
  const fresh = await claimStripeEvent(db, event.id, event.type);
  if (!fresh) return { handled: false, reason: "duplicate" };

  try {
    let subscriptionId = null;
    let groupId = null;

    if (event.type === "checkout.session.completed") {
      const session = event.data.object;
      if (session.mode !== "subscription") return { handled: false, reason: "not-subscription" };
      subscriptionId = session.subscription;
      groupId = session.client_reference_id || session.metadata?.groupId;
    } else if (SUBSCRIPTION_EVENTS.includes(event.type)) {
      subscriptionId = event.data.object.id;
      groupId = event.data.object.metadata?.groupId;
    } else {
      return { handled: false, reason: "ignored" };
    }

    if (!subscriptionId) return { handled: false, reason: "no-subscription" };
    const sub = await stripe.subscriptions.retrieve(subscriptionId);
    groupId = groupId || sub.metadata?.groupId;
    if (!groupId) return { handled: false, reason: "no-group" };

    const result = await applySubscription(db, groupId, sub);
    return { handled: result.applied, reason: result.reason || null, groupId };
  } catch (error) {
    // Let Stripe's retry try again rather than leaving the event marked done.
    await releaseStripeEvent(db, event.id).catch(() => {});
    throw error;
  }
};

module.exports = { createCheckout, createPortal, handleStripeEvent, SUBSCRIPTION_EVENTS };

// Stripe for private clubs: Checkout to start Pro, the customer portal to
// change or cancel it, and the webhook that keeps the club's plan in step.
//
// Every function takes the Stripe client as an argument, so tests pass a fake
// and only index.js knows about the secret key.
const { PRO_PRICE, PRO_STATUSES } = require("./plans");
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

// Starts a Checkout session for Pro and returns its URL.
const createCheckout = async (db, stripe, uid, groupId) => {
  const group = await ownedClub(db, uid, groupId);
  if (group.plan === "pro" && PRO_STATUSES.includes(group.planStatus)) {
    throw new ClubError("failed-precondition", "This club is already on Pro. Manage it from billing.");
  }
  const billing = await billingRef(db, groupId).get();
  const customerId = billing.exists ? billing.get("customerId") : null;

  const back = `${SITE}/${group.slug}`;
  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: PRO_PRICE.currency,
          unit_amount: PRO_PRICE.unitAmount,
          recurring: { interval: PRO_PRICE.interval },
          tax_behavior: PRO_PRICE.taxBehavior,
          product_data: { name: PRO_PRICE.productName, tax_code: PRO_PRICE.taxCode },
        },
      },
    ],
    ...(customerId ? { customer: customerId } : {}),
    client_reference_id: String(groupId),
    metadata: { groupId: String(groupId), uid },
    subscription_data: { metadata: { groupId: String(groupId), uid } },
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
  const session = await stripe.billingPortal.sessions.create({
    customer: customerId,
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

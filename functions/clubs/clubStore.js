// Private clubs: self-serve creation, member caps and the Stripe-driven plan.
// Firestore only. Stripe calls live in billing.js, so this runs in the emulator.
//
//   groups/{id}              the club (plan fields are server-only)
//   groupSlugs/{slug}        reserves a slug, so two clubs can't race for it
//   groupBilling/{id}        Stripe customer and subscription ids (no client access)
//   stripeEvents/{eventId}   processed webhook events, so a retry is a no-op
const { FieldValue } = require("firebase-admin/firestore");
const {
  PLANS,
  OWNED_CLUB_LIMIT,
  effectivePlan,
  PAID_STATUSES,
  memberLimitFor,
  cleanClubName,
  slugify,
  isValidSlug,
  planFieldsFromSubscription,
  newClubDoc,
} = require("./plans");

/** A failure the caller can show. `code` is an HttpsError code. */
class ClubError extends Error {
  /**
   * @param {string} code HttpsError code
   * @param {string} message shown to the fan
   */
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const ROLE_COLLECTIONS = ["members", "admins", "owners"];

// Everyone in the club, across the three role collections.
const countMembers = async (db, groupId, transaction = null) => {
  const counts = await Promise.all(
    ROLE_COLLECTIONS.map((c) => {
      const q = db.collection("groupUsers").doc(String(groupId)).collection(c).count();
      return transaction ? transaction.get(q) : q.get();
    }),
  );
  return counts.reduce((sum, snap) => sum + snap.data().count, 0);
};

// Throws when the club is full. Called inside the invite transaction, so the
// count and the join are read together.
const assertRoomToJoin = async (db, groupId, group, transaction = null) => {
  const limit = memberLimitFor(group);
  if (limit === null) return;
  const count = await countMembers(db, groupId, transaction);
  if (count >= limit) {
    throw new ClubError(
      "resource-exhausted",
      `${group.name || "This club"} is full (${limit} members). Ask the owner to upgrade it.`,
    );
  }
};

// Throws when an admin invite would take the club past its plan's admin
// allowance. Clubs without a plan (hubs, hand-made clubs) have no allowance.
const assertRoomForAdmin = async (db, groupId, group, transaction) => {
  if (!group?.plan || group.groupType === "club" || group.league) return;
  const limit = PLANS[effectivePlan(group)].adminLimit;
  const q = db.collection("groupUsers").doc(String(groupId)).collection("admins").count();
  const snap = await (transaction ? transaction.get(q) : q.get());
  if (snap.data().count >= limit) {
    throw new ClubError(
      "resource-exhausted",
      `${group.name || "This club"} already has ${limit} admin${limit === 1 ? "" : "s"}. Ask the owner to upgrade it.`,
    );
  }
};

// The club hubs' slugs: a private club can't take one.
const hubSlugs = async (db) => {
  const snap = await db.collection("groups").where("groupType", "==", "club").select("slug").get();
  return snap.docs.map((d) => d.get("slug")).filter(Boolean);
};

// Creates a private club owned by `uid`, following the club hub `clubId`, and
// returns { groupId, slug }. The owner join reuses addMemberToGroup, passed in
// so tests use the real one against the emulator.
const createPrivateClub = async (db, uid, input, { addMemberToGroup }) => {
  const name = cleanClubName(input?.name);
  if (!name) {
    throw new ClubError("invalid-argument", "Give your club a name of 3 to 40 characters.");
  }
  const slug = slugify(input?.slug || name);
  const taken = await hubSlugs(db);
  if (!isValidSlug(slug, taken)) {
    throw new ClubError(
      "invalid-argument",
      "That web address isn't available. Use 3 to 40 letters, numbers or hyphens.",
    );
  }

  const clubId = String(input?.clubId || "");
  const hubSnap = await db
    .collection("groups")
    .where("groupClubId", "==", clubId)
    .where("groupType", "==", "club")
    .limit(1)
    .get();
  const hub = hubSnap.empty ? null : hubSnap.docs[0].data();
  if (!hub || hub.status === "archived") {
    throw new ClubError("invalid-argument", "Pick a Premier League club for your club to follow.");
  }

  const userRef = db.collection("users").doc(uid);
  const [userSnap, owned] = await Promise.all([
    userRef.get(),
    userRef.collection("joinedGroups").where("role", "==", "owner").count().get(),
  ]);
  if (!userSnap.exists) {
    throw new ClubError("failed-precondition", "Finish signing up before you start a club.");
  }
  if (owned.data().count >= OWNED_CLUB_LIMIT) {
    throw new ClubError("resource-exhausted", `You can run up to ${OWNED_CLUB_LIMIT} private clubs.`);
  }

  const groupRef = db.collection("groups").doc();
  const slugRef = db.collection("groupSlugs").doc(slug);
  const ownerName = userSnap.get("displayName") || userSnap.get("name") || "Fan";

  await db.runTransaction(async (tx) => {
    const [slugSnap, clash] = await Promise.all([
      tx.get(slugRef),
      tx.get(db.collection("groups").where("slug", "==", slug).limit(1)),
    ]);
    if (slugSnap.exists || !clash.empty) {
      throw new ClubError("already-exists", "Another club already has that web address. Try another.");
    }
    tx.set(slugRef, { groupId: groupRef.id, createdAt: FieldValue.serverTimestamp() });
    tx.set(groupRef, {
      ...newClubDoc({ name, slug, hub, uid, ownerName }),
      id: groupRef.id,
      createdAt: FieldValue.serverTimestamp(),
    });
  });

  try {
    await addMemberToGroup(db, groupRef.id, uid, "owner");
  } catch (error) {
    // Without an owner the club can't be managed or reached: undo it.
    await Promise.all([groupRef.delete(), slugRef.delete()]);
    throw error;
  }
  return { groupId: groupRef.id, slug };
};

// True when `uid` owns the group. The same test as isGroupOwner in the rules.
const isClubOwner = async (db, groupId, uid) => {
  const snap = await db
    .collection("groupUsers").doc(String(groupId))
    .collection("owners").doc(String(uid))
    .get();
  return snap.exists;
};

const billingRef = (db, groupId) => db.collection("groupBilling").doc(String(groupId));

// Claims a webhook event id. False means it was already handled, so Stripe's
// retries and duplicate deliveries change nothing.
const claimStripeEvent = async (db, eventId, type) => {
  try {
    await db.collection("stripeEvents").doc(String(eventId)).create({
      type,
      receivedAt: FieldValue.serverTimestamp(),
    });
    return true;
  } catch (error) {
    if (error.code === 6 || /already exists/i.test(error.message)) return false;
    throw error;
  }
};

// Forgets a claimed event, so Stripe's retry can process it after a failure.
const releaseStripeEvent = (db, eventId) =>
  db.collection("stripeEvents").doc(String(eventId)).delete();

// Writes a subscription's state onto the club. `sub` should be fresh from
// Stripe (not the event payload), so out-of-order events can't roll it back.
const applySubscription = async (db, groupId, sub) => {
  const groupRef = db.collection("groups").doc(String(groupId));
  const groupSnap = await groupRef.get();
  if (!groupSnap.exists) return { applied: false, reason: "no-group" };

  const billing = await billingRef(db, groupId).get();
  const knownSub = billing.exists ? billing.get("subscriptionId") : null;
  const knownStatus = billing.exists ? billing.get("status") : null;
  // A club has one live subscription. An old one ending must not knock a
  // newer, live one back to Free.
  if (
    knownSub && sub?.id && knownSub !== sub.id &&
    !PAID_STATUSES.includes(sub.status) && PAID_STATUSES.includes(knownStatus)
  ) {
    return { applied: false, reason: "stale-subscription" };
  }

  const customer = typeof sub?.customer === "string" ? sub.customer : sub?.customer?.id;
  await db.runTransaction(async (tx) => {
    tx.update(groupRef, { ...planFieldsFromSubscription(sub), updatedAt: FieldValue.serverTimestamp() });
    tx.set(
      billingRef(db, groupId),
      {
        customerId: customer || null,
        subscriptionId: sub?.id || null,
        status: sub?.status || null,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
  });
  return { applied: true };
};

module.exports = {
  ClubError,
  countMembers,
  assertRoomToJoin,
  assertRoomForAdmin,
  createPrivateClub,
  isClubOwner,
  billingRef,
  claimStripeEvent,
  releaseStripeEvent,
  applySubscription,
};

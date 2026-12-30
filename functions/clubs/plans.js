// Private club plans. Pure: no Firestore, no Stripe, so it is unit-tested.
//
// A self-serve private club starts on Free. The paid plans are Stripe
// subscriptions the owner starts from Settings. Only the stripeWebhook
// function writes the plan fields onto the group doc, and firestore.rules
// stops an owner editing them.
//
// Mirrored for display in src/lib/clubs/plans.ts. Keep the two in step.

// Prices are pence, VAT included. Each is set to keep at least 30% of it after
// VAT, Stripe's fees and running costs in the busiest month a full club could
// have, so raise a member limit only with its price (about 5p a member).
// A season is 12 months for the price of 10.
//
// selfServe: whether the owner can start it from Settings. The others are
// agreed by email and set up as a subscription in the Stripe dashboard, with
// `groupId`, `plan` and (for Partner) `memberLimit` in its metadata.
const PLANS = {
  free: { name: "Free", memberLimit: 30, adminLimit: 1, month: 0, season: 0, selfServe: true },
  pro: { name: "Pro", memberLimit: 250, adminLimit: 5, month: 1300, season: 13000, selfServe: true },
  creator: { name: "Creator", memberLimit: 2000, adminLimit: 10, month: 9900, season: 99000, selfServe: true },
  channel: { name: "Channel", memberLimit: 10000, adminLimit: 20, month: 49900, season: 499000, selfServe: false },
  partner: { name: "Partner", memberLimit: null, adminLimit: 50, month: null, season: null, selfServe: false },
};
const PAID_PLANS = ["pro", "creator", "channel", "partner"];

// How a plan can be paid for, as Stripe's recurring interval.
const INTERVALS = { month: "month", season: "year" };

const CHECKOUT = {
  currency: "gbp",
  // Stripe Managed Payments needs a product tax code. SaaS, personal use.
  taxCode: "txcd_10103000",
  // The advertised price is what the owner pays: VAT comes out of it.
  taxBehavior: "inclusive",
};

const OWNED_CLUB_LIMIT = 3;

// Stripe statuses that still give the paid plan. past_due keeps it while
// Stripe retries the card; unpaid, canceled and incomplete_expired fall back
// to Free.
const PAID_STATUSES = ["active", "trialing", "past_due"];

// The group doc fields only the server may change.
const PLAN_FIELDS = [
  "plan",
  "planStatus",
  "planInterval",
  "planRenewsAt",
  "planCancelAtPeriodEnd",
  "memberLimit",
];

// Every top-level route, plus words that would read as official.
const RESERVED_SLUGS = new Set([
  "admin", "api", "auth", "contact", "data", "join", "mates", "privacy",
  "private-clubs", "profile", "terms", "clubs", "club", "new", "settings",
  "login", "signup", "sign-in", "sign-up", "logout", "about", "help",
  "support", "pricing", "billing", "official", "11votes", "elevenvotes",
  "premier-league", "news", "blog", "press", "static", "assets", "public",
  "manifest", "robots", "sitemap", "icon", "favicon", "u", "user", "users",
]);

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;

// The plan the club is entitled to: Free unless its subscription is good.
const effectivePlan = (group) =>
  PAID_PLANS.includes(group?.plan) && PAID_STATUSES.includes(group?.planStatus) ?
    group.plan :
    "free";

// A Partner's cap is agreed with them. One set up without it gets Channel's.
const partnerLimit = (value) => {
  const limit = Math.floor(Number(value));
  return limit > 0 ? limit : PLANS.channel.memberLimit;
};

// The member cap, or null for no cap. Club hubs and clubs set up by hand
// before plans existed (no `plan` field) have none.
const memberLimitFor = (group) => {
  if (!group || group.groupType === "club" || group.league) return null;
  if (!group.plan) return null;
  const plan = effectivePlan(group);
  return plan === "partner" ? partnerLimit(group.memberLimit) : PLANS[plan].memberLimit;
};

// Names a Stripe price for a plan. The amount is part of it, so changing a
// price above makes a new one and leaves current subscribers on theirs.
const priceKey = (plan, interval) => `club_${plan}_${interval}_${PLANS[plan][interval]}`;
const PRICE_KEY_RE = /^club_([a-z]+)_(month|season)_\d+$/;

// The plan a subscription pays for. Its price says so, and keeps saying so
// after the owner switches plan in Stripe; a hand-made one says it in metadata.
const planFromSubscription = (sub) => {
  const price = sub?.items?.data?.[0]?.price;
  const [, plan, interval] = PRICE_KEY_RE.exec(price?.lookup_key ?? "") ?? [];
  if (PAID_PLANS.includes(plan)) return { plan, interval };
  const named = sub?.metadata?.plan;
  return {
    plan: PAID_PLANS.includes(named) ? named : "pro",
    interval: price?.recurring?.interval === "year" ? "season" : "month",
  };
};

// Trim, squash spaces and strip control characters. Null when unusable.
const cleanClubName = (raw) => {
  if (typeof raw !== "string") return null;
  // eslint-disable-next-line no-control-regex
  const name = raw.replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim();
  if (name.length < 3 || name.length > 40) return null;
  return name;
};

// "The Highbury Pod!" → "the-highbury-pod"
const slugify = (raw) =>
  String(raw || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");

// A slug a private club may take. `takenSlugs` holds the club hubs' slugs, so
// nobody can register a hub's address.
const isValidSlug = (slug, takenSlugs = []) =>
  typeof slug === "string" &&
  SLUG_RE.test(slug) &&
  !slug.includes("--") &&
  !RESERVED_SLUGS.has(slug) &&
  !takenSlugs.includes(slug);

// The group doc fields for a Stripe subscription. A missing or finished
// subscription returns the club to Free.
const planFieldsFromSubscription = (sub) => {
  const status = sub?.status || "canceled";
  const paid = PAID_STATUSES.includes(status);
  const { plan, interval } = paid ? planFromSubscription(sub) : { plan: "free", interval: null };
  // current_period_end sits on the subscription up to API 2025-02-24 and on
  // each item after it. Read both.
  const periodEnd =
    sub?.current_period_end || sub?.items?.data?.[0]?.current_period_end || null;
  return {
    plan,
    planStatus: status,
    planInterval: interval,
    planRenewsAt: paid && periodEnd ? new Date(periodEnd * 1000) : null,
    planCancelAtPeriodEnd: paid ? Boolean(sub?.cancel_at_period_end) : false,
    memberLimit: plan === "partner" ? partnerLimit(sub?.metadata?.memberLimit) : PLANS[plan].memberLimit,
  };
};

// The doc a new self-serve club starts with.
const newClubDoc = ({ name, slug, hub, uid, ownerName }) => ({
  name,
  slug,
  groupClubId: String(hub.groupClubId),
  groupType: "private",
  visibility: "private",
  isPublic: false,
  isGroupOpen: false,
  privateGroup: true,
  logo: hub.logo || hub.logoUrl || null,
  accentColor: hub.accentColor || null,
  ownerId: uid,
  ownerName: ownerName || "Fan",
  plan: "free",
  planStatus: "free",
  planInterval: null,
  planRenewsAt: null,
  planCancelAtPeriodEnd: false,
  memberLimit: PLANS.free.memberLimit,
});

module.exports = {
  PLANS,
  PAID_PLANS,
  INTERVALS,
  CHECKOUT,
  OWNED_CLUB_LIMIT,
  PAID_STATUSES,
  PLAN_FIELDS,
  RESERVED_SLUGS,
  effectivePlan,
  memberLimitFor,
  priceKey,
  planFromSubscription,
  cleanClubName,
  slugify,
  isValidSlug,
  planFieldsFromSubscription,
  newClubDoc,
};

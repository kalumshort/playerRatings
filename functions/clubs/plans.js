// Private club plans. Pure: no Firestore, no Stripe, so it is unit-tested.
//
// A self-serve private club starts on Free. Pro is a Stripe subscription the
// owner starts from Settings. Only the stripeWebhook function writes the plan
// fields onto the group doc, and firestore.rules stops an owner editing them.
//
// Mirrored for display in src/lib/clubs/plans.ts. Keep the limits and the
// price in step.

const PLANS = {
  free: { memberLimit: 30, adminLimit: 1 },
  pro: { memberLimit: 500, adminLimit: 5 },
};

// Charged in Checkout through price_data, so no price has to be created in
// the Stripe dashboard first. Change it here and in the web mirror.
const PRO_PRICE = {
  currency: "gbp",
  unitAmount: 500,
  interval: "month",
  productName: "11Votes private club: Pro",
  // Stripe Managed Payments needs a product tax code. SaaS, personal use.
  taxCode: "txcd_10103000",
  // The advertised £5 is what the fan pays: VAT comes out of it.
  taxBehavior: "inclusive",
};

const OWNED_CLUB_LIMIT = 3;

// Stripe statuses that still give Pro. past_due keeps Pro while Stripe
// retries the card; unpaid, canceled and incomplete_expired fall back to Free.
const PRO_STATUSES = ["active", "trialing", "past_due"];

// The group doc fields only the server may change.
const PLAN_FIELDS = [
  "plan",
  "planStatus",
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

// Free unless the subscription still entitles the club to Pro.
const effectivePlan = (group) =>
  group?.plan === "pro" && PRO_STATUSES.includes(group?.planStatus) ?
    "pro" :
    "free";

// The member cap, or null for no cap. Club hubs and clubs set up by hand
// before plans existed (no `plan` field) have none.
const memberLimitFor = (group) => {
  if (!group || group.groupType === "club" || group.league) return null;
  if (!group.plan) return null;
  return PLANS[effectivePlan(group)].memberLimit;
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
  const pro = PRO_STATUSES.includes(status);
  // current_period_end sits on the subscription up to API 2025-02-24 and on
  // each item after it. Read both.
  const periodEnd =
    sub?.current_period_end || sub?.items?.data?.[0]?.current_period_end || null;
  return {
    plan: pro ? "pro" : "free",
    planStatus: status,
    planRenewsAt: pro && periodEnd ? new Date(periodEnd * 1000) : null,
    planCancelAtPeriodEnd: pro ? Boolean(sub?.cancel_at_period_end) : false,
    memberLimit: PLANS[pro ? "pro" : "free"].memberLimit,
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
  planRenewsAt: null,
  planCancelAtPeriodEnd: false,
  memberLimit: PLANS.free.memberLimit,
});

module.exports = {
  PLANS,
  PRO_PRICE,
  OWNED_CLUB_LIMIT,
  PRO_STATUSES,
  PLAN_FIELDS,
  RESERVED_SLUGS,
  effectivePlan,
  memberLimitFor,
  cleanClubName,
  slugify,
  isValidSlug,
  planFieldsFromSubscription,
  newClubDoc,
};

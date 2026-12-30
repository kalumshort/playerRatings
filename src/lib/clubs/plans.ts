// Private club plans, for display. The server's copy decides:
// functions/clubs/plans.js. test/clubplans.test.mjs checks the two agree.
// Kept free of "@/" imports so plain Node can load it in that test.

export interface Plan {
  name: string;
  /** Null when it's agreed with the club. */
  memberLimit: number | null;
  adminLimit: number;
  /** Pence, VAT included. Null when it's agreed with the club. */
  month: number | null;
  /** 12 months for the price of 10. */
  season: number | null;
  /** Whether an owner can start it from Settings, or it's set up by email. */
  selfServe: boolean;
}

export type PlanName = "free" | "pro" | "creator" | "channel" | "partner";
export type PlanInterval = "month" | "season";

export const PLANS: Record<PlanName, Plan> = {
  free: { name: "Free", memberLimit: 30, adminLimit: 1, month: 0, season: 0, selfServe: true },
  pro: { name: "Pro", memberLimit: 250, adminLimit: 5, month: 1300, season: 13000, selfServe: true },
  creator: { name: "Creator", memberLimit: 2000, adminLimit: 10, month: 9900, season: 99000, selfServe: true },
  channel: { name: "Channel", memberLimit: 10000, adminLimit: 20, month: 49900, season: 499000, selfServe: false },
  partner: { name: "Partner", memberLimit: null, adminLimit: 50, month: null, season: null, selfServe: false },
};

export const PAID_PLANS: PlanName[] = ["pro", "creator", "channel", "partner"];

export const OWNED_CLUB_LIMIT = 3;

export const PAID_STATUSES = ["active", "trialing", "past_due"];

export interface PlanFields {
  plan?: string;
  planStatus?: string;
  planInterval?: string | null;
  planRenewsAt?: { toDate?: () => Date; seconds?: number } | string | number | null;
  planCancelAtPeriodEnd?: boolean;
  memberLimit?: number;
}

/** Free unless the subscription is good. Same rule as the server. */
export const effectivePlan = (group: PlanFields | null | undefined): PlanName =>
  PAID_PLANS.includes(group?.plan as PlanName) && PAID_STATUSES.includes(group?.planStatus ?? "")
    ? (group!.plan as PlanName)
    : "free";

/** The club's member cap. Same rule as memberLimitFor on the server. */
export const memberLimitOf = (group: PlanFields | null | undefined): number => {
  const plan = effectivePlan(group);
  const agreed = Math.floor(Number(group?.memberLimit));
  if (plan === "partner" && agreed > 0) return agreed;
  return PLANS[plan].memberLimit ?? PLANS.channel.memberLimit!;
};

/** 10000 → "10,000" */
export const count = (n: number) => n.toLocaleString("en-GB");

/** "£13 a month", "£4,990 a season", or "Custom" where it's agreed. */
export const priceLabel = (plan: PlanName, interval: PlanInterval = "month") => {
  const pence = PLANS[plan][interval];
  if (pence === null) return "Custom";
  if (pence === 0) return "£0";
  const pounds = (pence / 100).toLocaleString("en-GB", {
    minimumFractionDigits: pence % 100 ? 2 : 0,
  });
  return `£${pounds} a ${interval}`;
};

/** "the-highbury-pod". The server slugifies again; this is the preview. */
export const slugify = (raw: string) =>
  String(raw || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");

/** A Firestore Timestamp, a serialised one, or a date string, as a Date. */
export const toDate = (value: PlanFields["planRenewsAt"]): Date | null => {
  if (!value) return null;
  if (typeof value === "object") {
    if (typeof value.toDate === "function") return value.toDate();
    if (typeof value.seconds === "number") return new Date(value.seconds * 1000);
    return null;
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** One line on the owner's plan card. */
export const planSummary = (group: PlanFields | null | undefined, members: number | null) => {
  const plan = effectivePlan(group);
  const limit = memberLimitOf(group);
  const renews = toDate(group?.planRenewsAt ?? null);
  const when = renews
    ? renews.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })
    : null;
  const { name } = PLANS[plan];
  const used = members === null ? `Up to ${count(limit)} members` : `${count(members)} of ${count(limit)} members`;
  const parts = [name, used];
  if (plan !== "free") {
    if (group?.planStatus === "past_due") parts.push("Payment failed: update your card in billing");
    else if (when) parts.push(`${group?.planCancelAtPeriodEnd ? "Ends" : "Renews"} on ${when}`);
  }
  return { plan, limit, line: parts.join(" · ") };
};

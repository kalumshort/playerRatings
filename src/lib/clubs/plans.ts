// Private club plans, for display. The server's copy decides:
// functions/clubs/plans.js. test/clubplans.test.mjs checks the two agree.
// Kept free of "@/" imports so plain Node can load it in that test.

export const PLANS = {
  free: { memberLimit: 30, adminLimit: 1 },
  pro: { memberLimit: 500, adminLimit: 5 },
} as const;

export const PRO_PRICE = {
  currency: "gbp",
  unitAmount: 500,
  interval: "month",
} as const;

export const OWNED_CLUB_LIMIT = 3;

export const PRO_STATUSES = ["active", "trialing", "past_due"];

export type PlanName = keyof typeof PLANS;

export interface PlanFields {
  plan?: string;
  planStatus?: string;
  planRenewsAt?: { toDate?: () => Date; seconds?: number } | string | number | null;
  planCancelAtPeriodEnd?: boolean;
  memberLimit?: number;
}

/** Free unless the subscription still gives Pro. Same rule as the server. */
export const effectivePlan = (group: PlanFields | null | undefined): PlanName =>
  group?.plan === "pro" && PRO_STATUSES.includes(group?.planStatus ?? "") ? "pro" : "free";

/** "£5 a month" */
export const proPriceLabel = () =>
  `£${(PRO_PRICE.unitAmount / 100).toFixed(PRO_PRICE.unitAmount % 100 ? 2 : 0)} a ${PRO_PRICE.interval}`;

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
  const limit = PLANS[plan].memberLimit;
  const renews = toDate(group?.planRenewsAt ?? null);
  const when = renews
    ? renews.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })
    : null;
  const count = members === null ? `Up to ${limit} members` : `${members} of ${limit} members`;
  if (plan === "free") return { plan, limit, line: `Free · ${count}` };
  if (group?.planStatus === "past_due") {
    return { plan, limit, line: `Pro · ${count} · Payment failed: update your card in billing` };
  }
  if (group?.planCancelAtPeriodEnd && when) return { plan, limit, line: `Pro · ${count} · Ends on ${when}` };
  return { plan, limit, line: `Pro · ${count}${when ? ` · Renews on ${when}` : ""}` };
};

/**
 * When Season Wrapped opens: after full time on the Premier League's final
 * day (30 May 2027, every match kicks off at 16:00 BST).
 *
 * This is the fallback. The live value is `config/season.wrappedOpensAt` in
 * Firestore, read on the server by getSeasonConfigServer, so the date can move
 * without a deploy if the final day is rescheduled for television. Before it
 * the page shows a teaser; admins can preview with ?preview=1.
 *
 * Bump this, and WRAPPED_SEASON, at each season rollover
 * (scripts/season-rollover.mjs prints the reminder).
 */
export const WRAPPED_OPENS_AT = "2027-05-30T17:00:00Z";
export const WRAPPED_SEASON = "2026";

/** How far from the fallback a config value may sit before it's ignored. */
const MAX_DRIFT_MS = 200 * 24 * 60 * 60 * 1000;

/**
 * Validates an opening time from the config doc. Anything unparseable, or
 * wildly far from the fallback (a typo'd year), falls back to the constant.
 */
export function resolveWrappedOpensAt(value: unknown): string {
  if (typeof value !== "string") return WRAPPED_OPENS_AT;
  const at = Date.parse(value);
  if (!Number.isFinite(at)) return WRAPPED_OPENS_AT;
  if (Math.abs(at - Date.parse(WRAPPED_OPENS_AT)) > MAX_DRIFT_MS) return WRAPPED_OPENS_AT;
  return new Date(at).toISOString();
}

export const isWrappedOpen = (
  opensAt: string = WRAPPED_OPENS_AT,
  now: number = Date.now(),
) => now >= Date.parse(opensAt);

/** "30 May". */
export const wrappedOpensLabel = (opensAt: string = WRAPPED_OPENS_AT) =>
  new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    timeZone: "Europe/London",
  }).format(new Date(opensAt));

/** How long after opening the club home keeps pointing at Wrapped. */
const HOME_CARD_DAYS = 75;

/** Whether the club home should show the Wrapped card: open, and until the new season. */
export const showWrappedOnHome = (
  opensAt: string = WRAPPED_OPENS_AT,
  now: number = Date.now(),
) =>
  isWrappedOpen(opensAt, now) &&
  now < Date.parse(opensAt) + HOME_CARD_DAYS * 24 * 60 * 60 * 1000;

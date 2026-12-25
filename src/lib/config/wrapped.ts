/**
 * When Season Wrapped opens: the Premier League's final day. Before it the
 * page shows a teaser; admins can preview with ?preview=1.
 *
 * Bump this, and WRAPPED_SEASON, at each season rollover.
 */
export const WRAPPED_OPENS_AT = "2027-05-23T00:00:00Z";
export const WRAPPED_SEASON = "2026";

export const isWrappedOpen = (now: number = Date.now()) =>
  now >= Date.parse(WRAPPED_OPENS_AT);

/** "23 May". */
export const wrappedOpensLabel = () =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "Europe/London" }).format(
    new Date(WRAPPED_OPENS_AT),
  );

/**
 * Attributed share links.
 *
 * A shared card used to carry the bare page URL, so a fan who arrived from a
 * WhatsApp group looked exactly like one who typed the address. Now the link
 * says it came from a share, what kind of card, how it was sent, and (for a
 * signed-in sharer) a short ref, so shares can be counted as a growth channel
 * and, later, credited to the fan who sent them.
 *
 * Pure, so it's tested without a browser.
 */

/** Length of the ref taken from the sharer's uid: short enough for a tidy
 *  link, long enough to match back to one account. */
export const REF_LENGTH = 10;

const OWN_PARAMS = ["ref", "utm_source", "utm_medium", "utm_campaign"];

/** The public ref for a uid: a prefix, never the whole id. */
export const refFor = (uid: string | null | undefined) =>
  uid ? uid.slice(0, REF_LENGTH) : null;

/**
 * The link to put in a share.
 *
 * Replaces any attribution already on the URL, so re-sharing a page you
 * arrived at from someone else's link credits you, not them.
 */
export function attributedUrl(
  raw: string,
  {
    contentType,
    medium,
    uid,
  }: { contentType?: string; medium?: string | null; uid?: string | null },
): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return raw;
  }
  url.hash = "";
  for (const key of OWN_PARAMS) url.searchParams.delete(key);

  const ref = refFor(uid);
  if (ref) url.searchParams.set("ref", ref);
  url.searchParams.set("utm_source", "share");
  url.searchParams.set("utm_medium", medium || "unknown");
  url.searchParams.set("utm_campaign", contentType || "card");
  return url.toString();
}

export interface ShareAttribution {
  ref: string | null;
  medium: string | null;
  campaign: string | null;
}

/** What a landing URL says about the share that brought the visitor, or null
 *  when they didn't come from one. */
export function readAttribution(
  params: URLSearchParams | null | undefined,
): ShareAttribution | null {
  if (!params || params.get("utm_source") !== "share") return null;
  const clean = (v: string | null) =>
    v && /^[\w-]{1,40}$/.test(v) ? v : null;
  return {
    ref: clean(params.get("ref")),
    medium: clean(params.get("utm_medium")),
    campaign: clean(params.get("utm_campaign")),
  };
}

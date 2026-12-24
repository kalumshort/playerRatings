/**
 * Only same-site paths, so a `?next=` value can't send a fan off-site after
 * signing in. Rejects protocol-relative ("//evil.com") and backslash tricks
 * ("/\evil.com"), which some browsers treat as another host.
 */
export const safeNextPath = (next: string | null | undefined) =>
  next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\")
    ? next
    : "/";

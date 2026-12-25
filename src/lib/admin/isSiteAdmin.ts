import "server-only";

/**
 * Whether a uid may open the /admin pages. Default-deny: with
 * SITE_ADMIN_UIDS unset, nobody passes.
 */
export function isSiteAdmin(uid: string | null | undefined): boolean {
  if (!uid) return false;
  return String(process.env.SITE_ADMIN_UIDS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .includes(uid);
}

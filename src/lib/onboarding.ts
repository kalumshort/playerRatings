/**
 * "Just joined" marker: set when a fan joins a club, read once by the club
 * home to point them at their first call instead of a page of fixtures.
 *
 * sessionStorage, so it belongs to the tab that did the joining and is gone
 * the next time they visit.
 */
const KEY = "11v:justJoined";

export function markJustJoined(groupId: string) {
  try {
    window.sessionStorage.setItem(KEY, String(groupId));
  } catch {
    // Storage blocked: they get the normal club home, which is fine.
  }
}

export function readJustJoined(): string | null {
  try {
    return window.sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function clearJustJoined() {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // Nothing to clear.
  }
}

/** "5h", "2 days", "40 min": how long until predictions close. */
export function closesIn(kickoffSeconds: number, nowMs: number = Date.now()) {
  const mins = Math.max(0, Math.round((kickoffSeconds * 1000 - nowMs) / 60000));
  if (mins < 60) return `${mins} min`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours}h`;
  return `${Math.round(hours / 24)} days`;
}

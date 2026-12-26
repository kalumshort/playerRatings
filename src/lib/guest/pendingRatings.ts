/**
 * Ratings a signed-out fan gave before they had an account.
 *
 * Same idea as pendingPicks, for the full-time window: a guest can rate the
 * players straight away, the scores are held on their device, and the
 * PendingPicksReplayer saves them through handlePlayerRatingSubmit once the fan
 * is a member. Nothing touches Firestore for a guest, so a fan who never signs
 * up never moves an average.
 *
 * One fixture at a time. Rating a second fixture as a guest replaces the first.
 */

const STORAGE_KEY = "11v:pendingRatings";
const EVENT = "11v:pendingRatings";

// Ratings stay open after full time, but a score held for days is from a visit
// the fan has forgotten.
export const MAX_RATING_AGE_MS = 3 * 24 * 60 * 60 * 1000;

export interface PendingRatings {
  v: 1;
  groupId: string;
  matchId: string;
  season: string;
  /** playerId → rating, 1 to 10. */
  ratings: Record<string, number>;
  /** playerId → name, for the lock-in dialog. */
  names: Record<string, string>;
  savedAt: number;
}

type RatingTarget = Pick<PendingRatings, "groupId" | "matchId" | "season">;

const validRating = (n: unknown) =>
  typeof n === "number" && Number.isFinite(n) && n >= 1 && n <= 10;

const hasStorage = () => {
  try {
    return typeof window !== "undefined" && !!window.localStorage;
  } catch {
    return false;
  }
};

export function isPendingRatingsValid(
  record: PendingRatings | null,
  nowMs: number = Date.now(),
): record is PendingRatings {
  if (!record || record.v !== 1) return false;
  if (!record.groupId || !record.matchId || !record.season) return false;
  const values = Object.values(record.ratings ?? {});
  if (!values.length || !values.every(validRating)) return false;
  return nowMs - record.savedAt <= MAX_RATING_AGE_MS;
}

export function readPendingRatings(nowMs: number = Date.now()): PendingRatings | null {
  if (!hasStorage()) return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const record = JSON.parse(raw) as PendingRatings;
    if (!isPendingRatingsValid(record, nowMs)) {
      window.localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return record;
  } catch {
    return null;
  }
}

export function readPendingRatingsFor(groupId: string, matchId: string) {
  const record = readPendingRatings();
  return record && record.groupId === groupId && record.matchId === matchId
    ? record
    : null;
}

export function savePendingRating(
  target: RatingTarget,
  player: { id: string; name?: string },
  rating: number,
): PendingRatings | null {
  if (!hasStorage() || !validRating(rating) || !player.id) return null;
  const existing = readPendingRatingsFor(target.groupId, target.matchId);
  const id = String(player.id);
  const record: PendingRatings = {
    v: 1,
    ...target,
    ratings: { ...(existing?.ratings ?? {}), [id]: rating },
    names: { ...(existing?.names ?? {}), ...(player.name ? { [id]: player.name } : {}) },
    savedAt: Date.now(),
  };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(record));
    notify();
    return record;
  } catch {
    return null;
  }
}

export function clearPendingRatings() {
  if (!hasStorage()) return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    notify();
  } catch {
    // Expires on its own.
  }
}

function notify() {
  try {
    window.dispatchEvent(new Event(EVENT));
  } catch {
    // Cards re-read on mount.
  }
}

export function subscribePendingRatings(callback: () => void) {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) callback();
  };
  window.addEventListener(EVENT, callback);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(EVENT, callback);
    window.removeEventListener("storage", onStorage);
  };
}

/** "Saka 8 · Rice 7.5 · Ødegaard 7 +2 more", for the lock-in dialog. */
export function describePendingRatings(record: PendingRatings | null, show = 3) {
  if (!record) return "";
  const entries = Object.entries(record.ratings);
  const shown = entries.slice(0, show).map(([id, r]) => {
    const name = record.names?.[id] ?? "Player";
    const short = name.includes(" ") ? name.split(" ").slice(-1)[0] : name;
    return `${short} ${r}`;
  });
  const more = entries.length - shown.length;
  return shown.join(" · ") + (more > 0 ? ` +${more} more` : "");
}

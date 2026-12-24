/**
 * Picks a signed-out fan made before they had an account.
 *
 * A guest can tap a winner or set a score; the pick is held here, on their own
 * device, until they sign up. Nothing is written to Firestore for a guest: the
 * aggregates are member-writable only, and a pick from someone who never signs
 * up must not move the crowd's numbers.
 *
 * Once the fan is a member of the club (sign-up auto-joins it), the
 * PendingPicksReplayer sends each pick through the same handlers a member's tap
 * uses, so the aggregate and per-user writes stay idempotent: a replay that runs
 * twice is a no-op the second time.
 *
 * One record at a time. A guest who picks on a second fixture replaces the
 * first, which is the fixture they're looking at now and the one they'll lock in.
 */

const STORAGE_KEY = "11v:pendingPicks";

// A pick older than this is from a visit the fan has forgotten. Replaying it
// would surprise them more than losing it.
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export type WinnerChoice = "home" | "draw" | "away";

export interface PendingPicks {
  v: 1;
  groupId: string;
  matchId: string;
  season: string;
  /** Kickoff in unix seconds. Predictions close here, so a later replay is dropped. */
  kickoff: number;
  winner?: WinnerChoice;
  score?: { home: number; away: number };
  /** Player-to-watch pick. The name is kept so other cards can describe it. */
  playerToWatch?: { id: string; name: string };
  savedAt: number;
}

export type PickInput = Partial<
  Pick<PendingPicks, "winner" | "score" | "playerToWatch">
>;

type PickTarget = Pick<PendingPicks, "groupId" | "matchId" | "season" | "kickoff">;

const hasStorage = () => {
  try {
    return typeof window !== "undefined" && !!window.localStorage;
  } catch {
    // Safari private mode and some in-app browsers throw on access.
    return false;
  }
};

export function isPendingPicksValid(
  record: PendingPicks | null,
  nowMs: number = Date.now(),
): record is PendingPicks {
  if (!record || record.v !== 1) return false;
  if (!record.groupId || !record.matchId || !record.season) return false;
  if (!record.winner && !record.score && !record.playerToWatch?.id) return false;
  if (nowMs - record.savedAt > MAX_AGE_MS) return false;
  if (Number.isFinite(record.kickoff) && nowMs >= record.kickoff * 1000) return false;
  return true;
}

export function readPendingPicks(nowMs: number = Date.now()): PendingPicks | null {
  if (!hasStorage()) return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const record = JSON.parse(raw) as PendingPicks;
    if (!isPendingPicksValid(record, nowMs)) {
      window.localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return record;
  } catch {
    return null;
  }
}

/** The pending record for one fixture, or null if the guest picked elsewhere. */
export function readPendingPicksFor(groupId: string, matchId: string) {
  const record = readPendingPicks();
  if (!record) return null;
  return record.groupId === groupId && record.matchId === matchId ? record : null;
}

export function savePendingPick(
  target: PickTarget,
  pick: PickInput,
): PendingPicks | null {
  if (!hasStorage()) return null;

  const existing = readPendingPicks();
  const sameFixture =
    existing?.groupId === target.groupId && existing?.matchId === target.matchId;

  const record: PendingPicks = {
    v: 1,
    ...target,
    ...(sameFixture
      ? {
          winner: existing!.winner,
          score: existing!.score,
          playerToWatch: existing!.playerToWatch,
        }
      : {}),
    ...pick,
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

export function clearPendingPicks() {
  if (!hasStorage()) return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    notify();
  } catch {
    // Nothing to do: the record expires on its own.
  }
}

// Same-tab subscribers. The `storage` event only fires in other tabs, so the
// cards and the replayer on this page need their own signal.
const EVENT = "11v:pendingPicks";
function notify() {
  try {
    window.dispatchEvent(new Event(EVENT));
  } catch {
    // Old browsers without the Event constructor: the cards re-read on mount.
  }
}

export function subscribePendingPicks(callback: () => void) {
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

export const describeWinnerPick = (
  choice: WinnerChoice,
  teams: { home?: { name?: string }; away?: { name?: string } },
) =>
  choice === "draw"
    ? "a draw"
    : `${teams[choice]?.name ?? (choice === "home" ? "the home side" : "the away side")} to win`;

/** Every held pick in words, for the lock-in dialog: "Arsenal to win · 2-1 · Saka". */
export const describePendingPicks = (
  record: PendingPicks | null,
  teams: { home?: { name?: string }; away?: { name?: string } },
) =>
  record
    ? [
        record.winner ? describeWinnerPick(record.winner, teams) : null,
        record.score ? `${record.score.home}-${record.score.away}` : null,
        record.playerToWatch?.name
          ? `${record.playerToWatch.name} to watch`
          : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";

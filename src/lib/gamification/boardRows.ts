/**
 * Small pure helpers for the fan leaderboards: the pinned "You" row and the
 * predictors' accuracy line. Shared types only, no server imports, so the
 * client board and the tests can both use them.
 */
import type { LeaderboardEntry } from "@/lib/gamification/progressQueries";

export type BoardMetric = "xp" | "predictionPoints" | "weekXp";

/** Below this many called results, a percentage says more about luck than skill. */
export const MIN_RESULTS_FOR_ACCURACY = 3;

export const metricValue = (entry: LeaderboardEntry, metric: BoardMetric) =>
  metric === "predictionPoints"
    ? entry.predictionPoints
    : metric === "weekXp"
      ? entry.weekXp
      : entry.xp;

/** "62% results right", or null with too few called. */
export function resultAccuracy(entry: Pick<LeaderboardEntry, "resultsPredicted" | "resultsCorrect">) {
  const called = Number(entry.resultsPredicted) || 0;
  if (called < MIN_RESULTS_FOR_ACCURACY) return null;
  const right = Math.min(Number(entry.resultsCorrect) || 0, called);
  return `${Math.round((right / called) * 100)}% results right`;
}

/**
 * The fan's own row to pin under a board, or null when they're already
 * visible in it (or not signed in).
 *
 * `state` tells the board what to draw: a ranked row, or a nudge when the fan
 * has nothing on this board yet.
 */
export function pinnedRow(
  entries: LeaderboardEntry[],
  me: LeaderboardEntry | null | undefined,
  metric: BoardMetric,
): { state: "ranked"; entry: LeaderboardEntry } | { state: "unranked" } | null {
  if (!me) return null;
  if (entries.some((e) => e.uid === me.uid)) return null;
  if (metricValue(me, metric) <= 0 || !me.rank) return { state: "unranked" };
  return { state: "ranked", entry: me };
}

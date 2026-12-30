/**
 * The live summary a match page listens to: `matchPulse/{matchId}`, written by
 * functions/gamification/voteQueue.js at most every 15 seconds.
 *
 * Because it trails the vote, a fan's own tap is painted on top until the
 * summary has had time to include it. Kept free of "@/" imports so plain Node
 * can load it in test/live.test.mjs.
 */
import type { LiveStatsDoc } from "./heat";

/** `{ [minute or event]: { [mood or emoji]: count } }` */
export type PickCounts = Record<string, Record<string, number>>;

export interface MatchPulse {
  live: LiveStatsDoc;
  moods: PickCounts;
  reactions: PickCounts;
  /** Server milliseconds. 0 before anything has been published. */
  publishedAt: number;
}

export const EMPTY_PULSE: MatchPulse = { live: {}, moods: {}, reactions: {}, publishedAt: 0 };

/**
 * A summary this much later than a tap is sure to include it: time for the
 * trigger to run and store the vote.
 */
export const SETTLE_MS = 4_000;
/** After this long the tap is in, whether or not another summary arrived. */
export const SETTLE_MAX_MS = 22_000;

/**
 * The crowd's counts with the fan's own picks on top.
 *
 * @param base - Published counts.
 * @param counted - The fan's picks `base` already includes, by key.
 * @param mine - The fan's picks now, by key.
 */
export const overlayPicks = (
  base: PickCounts,
  counted: Record<string, string>,
  mine: Record<string, string>,
): PickCounts => {
  let out = base;
  for (const [key, pick] of Object.entries(mine)) {
    const was = counted[key];
    if (was === pick) continue;
    if (out === base) out = { ...base };
    const row = { ...(out[key] ?? {}) };
    if (was) {
      row[was] = (row[was] ?? 0) - 1;
      if (row[was] <= 0) delete row[was];
    }
    row[pick] = (row[pick] ?? 0) + 1;
    out[key] = row;
  }
  return out;
};

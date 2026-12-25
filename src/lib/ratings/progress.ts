/**
 * How far a fan is through rating a match, counting players they chose to skip.
 *
 * The submit button used to need every player rated, coach included, so a fan
 * who missed the first half, or a sub who got two minutes, was stuck. Now a
 * player can be skipped ("didn't see enough of them"): the skip lives on the
 * fan's own match doc as `skipped.{playerId}: true`, adds nothing to any
 * average, and counts as done here. A rating always wins over a skip.
 */

export type SkipMap = Record<string, boolean> | null | undefined;
export type RatingMap = Record<string, unknown> | null | undefined;

export const isSkipped = (skipped: SkipMap, playerId: string | number) =>
  skipped?.[String(playerId)] === true;

export interface RatingProgress {
  rated: number;
  skipped: number;
  remaining: number;
  /** Everyone rated or skipped, and at least one actually rated. */
  canSubmit: boolean;
}

export function ratingProgress(
  playerIds: Array<string | number>,
  ratings: RatingMap,
  skipped: SkipMap,
): RatingProgress {
  let rated = 0;
  let skippedCount = 0;
  for (const raw of playerIds) {
    const id = String(raw);
    if (ratings?.[id] != null) rated++;
    else if (isSkipped(skipped, id)) skippedCount++;
  }
  const remaining = playerIds.length - rated - skippedCount;
  return {
    rated,
    skipped: skippedCount,
    remaining,
    canSubmit: remaining === 0 && rated > 0,
  };
}

/** Rated or skipped ids, as one map, for the thumbnail rail and resume point. */
export function doneMap(ratings: RatingMap, skipped: SkipMap): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [id, on] of Object.entries(skipped ?? {})) if (on === true) out[id] = "skipped";
  for (const [id, value] of Object.entries(ratings ?? {})) if (value != null) out[id] = value;
  return out;
}

/** "3 players left" / "1 player left". */
export const remainingLabel = (n: number) => `${n} player${n === 1 ? "" : "s"} left`;

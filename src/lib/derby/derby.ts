/**
 * Both sets of fans on one match: each club's prediction split, top-rated
 * players and Fan Man of the Match, side by side.
 *
 * Pure, so it's tested without Firestore. Takes each side's FanVerdict (built
 * by buildFanVerdict) and prediction doc.
 */

export const DERBY_MIN_VOTES = 5;

export interface SidePrediction {
  /** Percentages, from this club's fans: their own side to win, draw, the other side. */
  own: number;
  draw: number;
  other: number;
  total: number;
}

export interface DerbySide {
  clubId: string;
  name: string;
  slug: string;
  prediction: SidePrediction | null;
  /** Fans' top three rated players, already sorted by buildFanVerdict. */
  top: { id: string; name: string; average: number; votes: number }[];
  motm: { name: string; share: number; votes: number } | null;
  raters: number;
}

export function sidePrediction(
  result: { home?: number; draw?: number; away?: number; totalVotes?: number } | null | undefined,
  side: "home" | "away",
): SidePrediction | null {
  const total = Number(result?.totalVotes) || 0;
  if (total < DERBY_MIN_VOTES) return null;
  const pct = (n: unknown) => Math.round(((Number(n) || 0) / total) * 100);
  const home = pct(result?.home);
  const away = pct(result?.away);
  return {
    own: side === "home" ? home : away,
    draw: pct(result?.draw),
    other: side === "home" ? away : home,
    total,
  };
}

export function derbySide({
  clubId,
  name,
  slug,
  side,
  predictions,
  verdict,
}: {
  clubId: string;
  name: string;
  slug: string;
  side: "home" | "away";
  predictions: any;
  verdict: {
    rows: { id: string; name: string; isCoach: boolean; average: number; votes: number }[];
    raters: number;
    motm: { name: string; share: number; votes: number } | null;
  } | null;
}): DerbySide {
  return {
    clubId,
    name,
    slug,
    prediction: sidePrediction(predictions?.result, side),
    top: (verdict?.rows ?? [])
      .filter((r) => !r.isCoach)
      .slice(0, 3)
      .map(({ id, name: n, average, votes }) => ({ id, name: n, average, votes })),
    motm: verdict?.motm ? { name: verdict.motm.name, share: verdict.motm.share, votes: verdict.motm.votes } : null,
    raters: verdict?.raters ?? 0,
  };
}

/** One line for the page and its snippet, or null when neither side has enough. */
export function derbySentence(home: DerbySide, away: DerbySide): string | null {
  const parts: string[] = [];
  if (home.prediction && away.prediction) {
    parts.push(
      `${home.prediction.own}% of ${home.name} fans backed their side; ${away.prediction.own}% of ${away.name} fans backed theirs.`,
    );
  }
  if (home.motm && away.motm && home.raters >= DERBY_MIN_VOTES && away.raters >= DERBY_MIN_VOTES) {
    parts.push(`Fan Men of the Match: ${home.motm.name} and ${away.motm.name}.`);
  }
  return parts.length ? parts.join(" ") : null;
}

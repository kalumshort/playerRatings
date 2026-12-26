/**
 * Mates league tables. Pure, for the page and the Node tests.
 */

export type BoardMetric = "xp" | "predictionPoints" | "weekXp";

export interface MateRow {
  uid: string;
  name: string;
  club: { name: string; slug: string | null; logoUrl: string | null } | null;
  xp: number;
  predictionPoints: number;
  weekXp: number;
}

export const METRIC_LABELS: Record<BoardMetric, string> = {
  xp: "Season XP",
  predictionPoints: "Prediction Points",
  weekXp: "This week",
};

/** Ranked rows; ties share a rank and are ordered by name. */
export function rankBoard(rows: MateRow[], metric: BoardMetric) {
  const sorted = [...rows].sort((a, b) => b[metric] - a[metric] || a.name.localeCompare(b.name));
  let rank = 0;
  let last: number | null = null;
  return sorted.map((row, i) => {
    if (row[metric] !== last) {
      rank = i + 1;
      last = row[metric];
    }
    return { ...row, rank };
  });
}

/**
 * One fan's season across their clubs, from their userSeasonProgress rows.
 * The club shown is the one they've earned most XP in.
 */
export function summariseRows(
  uid: string,
  rows: { season?: string; groupId?: string; xp?: number; predictionPoints?: number; weekXp?: number; displayName?: string | null }[],
  season: string,
) {
  const mine = rows.filter((r) => String(r.season) === String(season));
  let top: (typeof mine)[number] | null = null;
  for (const r of mine) if (!top || (Number(r.xp) || 0) > (Number(top.xp) || 0)) top = r;
  return {
    uid,
    name: rows.find((r) => r.displayName)?.displayName || "Anonymous fan",
    groupId: top?.groupId ?? null,
    xp: mine.reduce((s, r) => s + (Number(r.xp) || 0), 0),
    predictionPoints: mine.reduce((s, r) => s + (Number(r.predictionPoints) || 0), 0),
    weekXp: mine.reduce((s, r) => s + (Number(r.weekXp) || 0), 0),
  };
}

export const joinUrl = (code: string) => `https://11votes.com/mates/join/${code}`;

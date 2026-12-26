/**
 * Season predictions on the web. Pure, for server components, the form and
 * the Node tests. Keep POINTS in step with functions/seasonPicks/picks.js.
 * MIN_VOTES duplicates MIN_VOTES_FOR_SPLIT (the tests can't resolve "@/").
 */

export const MIN_VOTES = 5;
export const MAX_POSITION = 20;
export const POINTS = { exactPosition: 50, nearPosition: 20, topScorer: 40, playerOfSeason: 30 };

export interface SeasonPick {
  position?: number | null;
  topScorer?: string | null;
  playerOfSeason?: string | null;
}

export interface SeasonPicksTotals {
  total: number;
  position: Record<string, number>;
  topScorer: Record<string, number>;
  playerOfSeason: Record<string, number>;
}

export interface SeasonPicksResult {
  position: number | null;
  topScorers: string[];
  playerOfSeason: string | null;
}

export const EMPTY_TOTALS: SeasonPicksTotals = { total: 0, position: {}, topScorer: {}, playerOfSeason: {} };

export function ordinal(n: number) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}

export function isPicksOpen(lockAt: number | null, nowMs = Date.now()) {
  return lockAt !== null && nowMs < lockAt;
}

/** The most-picked answers, largest first, with whole-number shares. */
export function topPicks(counts: Record<string, number>, total: number, n = 3) {
  return Object.entries(counts ?? {})
    .filter(([, c]) => c > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, n)
    .map(([key, count]) => ({ key, count, share: total > 0 ? Math.round((count / total) * 100) : 0 }));
}

/** The crowd's average predicted finish, one decimal, or null. */
export function averagePosition(totals: SeasonPicksTotals) {
  let sum = 0;
  let n = 0;
  for (const [pos, count] of Object.entries(totals.position ?? {})) {
    sum += Number(pos) * count;
    n += count;
  }
  return n >= MIN_VOTES ? Math.round((sum / n) * 10) / 10 : null;
}

/** "Arsenal fans predict a 3rd-place finish", or null below the minimum. */
export function crowdSentence(totals: SeasonPicksTotals, clubName: string) {
  if ((totals.total ?? 0) < MIN_VOTES) return null;
  const [top] = topPicks(totals.position, Object.values(totals.position).reduce((a, b) => a + b, 0), 1);
  if (!top) return null;
  return `${clubName} fans predict a ${ordinal(Number(top.key))}-place finish (${top.share}% of ${totals.total} fans)`;
}

/** Points for a pick against the result, as the reconcile scores them. */
export function scorePick(pick: SeasonPick | null, result: SeasonPicksResult | null) {
  const out = { position: 0, topScorer: 0, playerOfSeason: 0, total: 0 };
  if (!pick || !result) return out;
  if (pick.position && result.position) {
    const off = Math.abs(pick.position - result.position);
    out.position = off === 0 ? POINTS.exactPosition : off === 1 ? POINTS.nearPosition : 0;
  }
  if (pick.topScorer && result.topScorers.includes(pick.topScorer)) out.topScorer = POINTS.topScorer;
  if (pick.playerOfSeason && pick.playerOfSeason === result.playerOfSeason) out.playerOfSeason = POINTS.playerOfSeason;
  out.total = out.position + out.topScorer + out.playerOfSeason;
  return out;
}

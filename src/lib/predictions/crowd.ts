/**
 * "You vs the crowd": one line under a locked-in pick saying where the fan
 * stands against everyone else at their club.
 *
 * Silent below the same 5-vote floor the splits use: "You're with 100% of
 * fans" from two votes is the kind of number this app doesn't print.
 */

// Same floor as MIN_VOTES_FOR_SPLIT in src/lib/utils/socialProof.ts. Kept as a
// literal, like fanVerdict.ts does, so this file runs under the plain-Node
// test suites, which can't resolve the @/ alias.
const MIN_VOTES_FOR_SPLIT = 5;

export type Outcome = "home" | "draw" | "away";

const pct = (n: number, total: number) => Math.round((n / total) * 100);

/**
 * Where a winner pick sits in the crowd.
 *
 * @param choice - The fan's pick.
 * @param counts - The crowd totals, the fan's own vote included.
 * @param teamName - Names for "back Arsenal"; the draw needs none.
 */
export function winnerCrowdLine(
  choice: Outcome | null | undefined,
  counts: Partial<Record<Outcome | "totalVotes", number>> | null | undefined,
  teamName: (side: "home" | "away") => string,
): string | null {
  const total = Number(counts?.totalVotes) || 0;
  if (!choice || total < MIN_VOTES_FOR_SPLIT) return null;

  const mine = Number(counts?.[choice]) || 0;
  // The totals are computed server-side and land a moment after the vote.
  // Until the fan's own vote is in them, say nothing rather than "0%".
  if (mine < 1) return null;
  const share = pct(mine, total);
  const others = (["home", "draw", "away"] as const).filter((o) => o !== choice);
  const isTop = others.every((o) => mine >= (Number(counts?.[o]) || 0));
  const backing = choice === "draw" ? "expect a draw" : `back ${teamName(choice)}`;

  if (share >= 50) return `You're with the majority: ${share}% ${backing}.`;
  if (isTop) return `Most fans agree with you: ${share}% ${backing}.`;
  return `You're in the ${share}% who ${backing}.`;
}

/**
 * How many others called the same scoreline.
 *
 * @param score - The fan's "2-1".
 * @param scores - The crowd's scoreline counts, the fan's own included.
 */
export function scoreCrowdLine(
  score: string | null | undefined,
  scores: Record<string, number> | null | undefined,
): string | null {
  if (!score || !scores) return null;
  const total = Object.values(scores).reduce((a, b) => a + (Number(b) || 0), 0);
  if (total < MIN_VOTES_FOR_SPLIT) return null;

  const mine = Number(scores[score]) || 0;
  // Not counted yet (see winnerCrowdLine): stay quiet.
  if (mine < 1) return null;
  const same = mine - 1;
  if (same === 0) return `Nobody else went ${score}. Bold.`;
  const share = pct(same + 1, total);
  return `${share}% of fans went ${score} too.`;
}

/** The pre-match nudge to come back. */
export const COME_BACK_LINE = "Back at full time to see if you were right.";

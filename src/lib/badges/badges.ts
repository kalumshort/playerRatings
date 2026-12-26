/**
 * Badges: milestones a fan has reached this season, read from things the app
 * already scores. Nothing here is self-reported beyond what XP and prediction
 * points already trust.
 *
 * Pure: the facts are counted by the caller (see seasonFacts in
 * src/lib/badges/facts.ts), so the thresholds are tested without Firestore.
 */

export interface SeasonFacts {
  /** Matches with any XP. */
  matches: number;
  /** Finished matches where the fan called the winner correctly. */
  correctResults: number;
  exactScores: number;
  perfectXis: number;
  /** Matches where the fan used all five feature areas. */
  fullNineties: number;
  /** Matches the fan rated players in. */
  ratedMatches: number;
  bestStreak: number;
  /** Referred fans who took part. */
  referrals: number;
}

export interface Badge {
  id: string;
  label: string;
  description: string;
  earned: boolean;
  /** "3/5" while working towards it. */
  progress: string | null;
}

interface BadgeDef {
  id: string;
  label: string;
  description: string;
  fact: keyof SeasonFacts;
  target: number;
}

export const BADGES: BadgeDef[] = [
  { id: "first-call", label: "First call", description: "Take part in a match", fact: "matches", target: 1 },
  { id: "called-it", label: "Called it", description: "Call five results right", fact: "correctResults", target: 5 },
  { id: "spot-on", label: "Spot on", description: "Predict an exact scoreline", fact: "exactScores", target: 1 },
  { id: "perfect-xi", label: "Perfect XI", description: "Name all eleven starters", fact: "perfectXis", target: 1 },
  { id: "full-ninety", label: "Full ninety", description: "Predict, pick, react, vote live and rate in one match", fact: "fullNineties", target: 1 },
  { id: "five-in-a-row", label: "Five in a row", description: "Take part in five club matches running", fact: "bestStreak", target: 5 },
  { id: "ever-present", label: "Ever-present", description: "Take part in ten club matches running", fact: "bestStreak", target: 10 },
  { id: "critic", label: "Critic", description: "Rate the players in ten matches", fact: "ratedMatches", target: 10 },
  { id: "bring-a-mate", label: "Bring a mate", description: "A fan you invited takes part", fact: "referrals", target: 1 },
];

export function badgesFor(facts: SeasonFacts): Badge[] {
  return BADGES.map((b) => {
    const have = Math.max(0, Number(facts[b.fact]) || 0);
    const earned = have >= b.target;
    return {
      id: b.id,
      label: b.label,
      description: b.description,
      earned,
      progress: earned || b.target === 1 ? null : `${Math.min(have, b.target)}/${b.target}`,
    };
  });
}

export const earnedCount = (badges: Badge[]) => badges.filter((b) => b.earned).length;

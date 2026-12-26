import { computeMatchXp } from "@/lib/gamification/computeMatchXp";
import { computePredictionPoints } from "@/lib/gamification/computePredictionPoints";
import type { SeasonFacts } from "./badges";

/**
 * Counts a fan's season facts for badges from their own match docs, scored
 * with the same functions the leaderboards use.
 *
 * @param matchDocs matchId → the fan's per-match doc
 * @param fixtures the club's full fixture docs (lineups are needed for the XI)
 */
export function seasonFacts({
  matchDocs,
  fixtures,
  clubId,
  progress,
}: {
  matchDocs: Record<string, any>;
  fixtures: any[];
  clubId: string | number;
  progress: { matchesParticipated?: number; bestStreak?: number; referralsQualified?: number };
}): SeasonFacts {
  const byId = new Map(fixtures.map((f) => [String(f?.id ?? f?.fixture?.id), f]));
  const facts: SeasonFacts = {
    matches: Number(progress.matchesParticipated) || 0,
    correctResults: 0,
    exactScores: 0,
    perfectXis: 0,
    fullNineties: 0,
    ratedMatches: 0,
    bestStreak: Number(progress.bestStreak) || 0,
    referrals: Number(progress.referralsQualified) || 0,
  };

  let participated = 0;
  for (const [matchId, doc] of Object.entries(matchDocs ?? {})) {
    const xp = computeMatchXp(doc);
    if (xp.xp > 0) participated++;
    if (xp.fullNinety) facts.fullNineties++;
    if (doc?.players && Object.keys(doc.players).some((k) => !k.startsWith("coach_"))) {
      facts.ratedMatches++;
    }
    const { lines, resolved } = computePredictionPoints(doc, byId.get(matchId), clubId);
    if (!resolved) continue;
    const earned = (key: string) => (lines.find((l) => l.key === key)?.earned ?? 0) > 0;
    if (earned("correctResult")) facts.correctResults++;
    if (earned("exactScore")) facts.exactScores++;
    if (earned("perfectXi")) facts.perfectXis++;
  }
  // The nightly row lags a day; the fan's own docs don't.
  facts.matches = Math.max(facts.matches, participated);
  return facts;
}

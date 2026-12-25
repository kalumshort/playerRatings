/**
 * Season Wrapped: a fan's season and their club's, in a few numbers worth
 * posting. The biggest sharing moment of the year, timed for the final day.
 *
 * Pure, so it's tested without Firestore. Every number is read from data the
 * app already keeps: the fan's own match docs, their season leaderboard row,
 * and the club's season ratings.
 */

import type { SeasonRow } from "@/lib/seo/playerSeason";
import type { ManagerSeason } from "@/lib/manager/approval";

/** Season votes a player needs to be named Player of the Season. Higher than
 *  the 5 used for snippets: this is an award. */
export const POTS_MIN_VOTES = 10;

const FINISHED = ["FT", "AET", "PEN"];

export interface PersonalWrapped {
  matches: number;
  xp: number;
  predictionPoints: number;
  bestStreak: number;
  /** Results called right, of those that could be scored. */
  results: { correct: number; called: number };
  /** The player this fan rated highest on average (twice or more if they can). */
  favourite: { playerId: string; name: string; average: number; times: number } | null;
  /** Who they voted Man of the Match most often. */
  motmPick: { playerId: string; name: string; times: number } | null;
  /** Matches they rated players in. */
  ratedMatches: number;
}

const outcome = (goals: any) => {
  const h = Number(goals?.home);
  const a = Number(goals?.away);
  if (!Number.isFinite(h) || !Number.isFinite(a)) return null;
  return h > a ? "home" : a > h ? "away" : "draw";
};

export function personalWrapped({
  matchDocs,
  progress,
  fixtures,
  names,
}: {
  /** matchId → the fan's per-match doc. */
  matchDocs: Record<string, any>;
  progress: { seasonXp?: number; matchesParticipated?: number; predictionPoints?: number; bestStreak?: number };
  /** The club's fixtures (slim is enough: status and goals). */
  fixtures: any[];
  /** playerId → name. */
  names: Record<string, string>;
}): PersonalWrapped {
  const byId = new Map(fixtures.map((f) => [String(f?.id), f]));
  let correct = 0;
  let called = 0;
  let ratedMatches = 0;
  const given: Record<string, { sum: number; n: number }> = {};
  const motm: Record<string, number> = {};

  for (const [matchId, doc] of Object.entries(matchDocs ?? {})) {
    const d = doc || {};
    const f = byId.get(String(matchId));
    if (d.result && f && FINISHED.includes(f.fixture?.status?.short)) {
      const actual = outcome(f.goals);
      if (actual) {
        called++;
        if (d.result === actual) correct++;
      }
    }
    if (d.players && typeof d.players === "object") {
      let any = false;
      for (const [pid, rating] of Object.entries(d.players)) {
        const r = Number(rating);
        if (!Number.isFinite(r) || pid.startsWith("coach_")) continue;
        any = true;
        given[pid] ??= { sum: 0, n: 0 };
        given[pid].sum += r;
        given[pid].n++;
      }
      if (any) ratedMatches++;
    }
    if (d.motmVote) motm[String(d.motmVote)] = (motm[String(d.motmVote)] ?? 0) + 1;
  }

  // Favourite: rated at least twice when anyone was, so one 10 doesn't win it.
  const candidates = Object.entries(given).filter(([pid]) => names[pid]);
  const repeat = candidates.filter(([, g]) => g.n >= 2);
  const pool = repeat.length ? repeat : candidates;
  let favourite: PersonalWrapped["favourite"] = null;
  for (const [pid, g] of pool) {
    const average = Math.round((g.sum / g.n) * 10) / 10;
    if (
      !favourite ||
      average > favourite.average ||
      (average === favourite.average && g.n > favourite.times)
    ) {
      favourite = { playerId: pid, name: names[pid], average, times: g.n };
    }
  }

  let motmPick: PersonalWrapped["motmPick"] = null;
  for (const [pid, times] of Object.entries(motm)) {
    if (!names[pid]) continue;
    if (!motmPick || times > motmPick.times) motmPick = { playerId: pid, name: names[pid], times };
  }

  return {
    matches: Number(progress?.matchesParticipated) || 0,
    xp: Number(progress?.seasonXp) || 0,
    predictionPoints: Number(progress?.predictionPoints) || 0,
    bestStreak: Number(progress?.bestStreak) || 0,
    results: { correct, called },
    favourite,
    motmPick,
    ratedMatches,
  };
}

export interface ClubWrapped {
  playerOfSeason: SeasonRow | null;
  /** The next two, for the podium. */
  runnersUp: SeasonRow[];
  manager: { name: string; average: number; votes: number } | null;
  /** Fans who took part this season. */
  fans: number;
}

export function clubWrapped({
  rows,
  manager,
  fans,
}: {
  rows: SeasonRow[];
  manager: ManagerSeason | null | undefined;
  fans: number;
}): ClubWrapped {
  const eligible = rows.filter((r) => r.votes >= POTS_MIN_VOTES);
  return {
    playerOfSeason: eligible[0] ?? null,
    runnersUp: eligible.slice(1, 3),
    manager:
      manager && manager.seasonAverage !== null
        ? { name: manager.name, average: manager.seasonAverage, votes: manager.totalVotes }
        : null,
    fans,
  };
}

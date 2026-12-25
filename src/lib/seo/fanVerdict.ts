/**
 * A club's fans' verdict on one finished match: every rated player's average,
 * the Fan Man of the Match, and how many fans it's based on.
 *
 * Built on the server from the same docs the ratings UI reads, so the verdict
 * is in the page's HTML. Until now it only existed after the browser fetched
 * it, which meant Google indexed a fixture page with no ratings on it: the one
 * thing nobody else on the internet publishes.
 *
 * Pure, so it's tested without Firestore.
 */

export interface RatingDoc {
  totalRating?: number;
  totalSubmits?: number;
}

export interface MotmDoc {
  motmTotalVotes?: number;
  playerVotes?: Record<string, number>;
}

export interface VerdictRow {
  /** Rating doc id: an API player id, or `coach_<id>` for the manager. */
  id: string;
  name: string;
  /** API player id for the player page link; null for the coach. */
  playerId: string | null;
  isCoach: boolean;
  average: number;
  votes: number;
}

export interface FanVerdict {
  rows: VerdictRow[];
  /** The most votes any one row has: the number of fans who rated. */
  raters: number;
  motm: { id: string; name: string; votes: number; share: number } | null;
  motmVotes: number;
}

/** id → name for everyone the club could have rated in this match. */
function namesFor(fixture: any, clubId: string | number) {
  const names: Record<string, string> = {};
  const team = (fixture?.lineups ?? []).find(
    (t: any) => Number(t?.team?.id) === Number(clubId),
  );
  for (const entry of [...(team?.startXI ?? []), ...(team?.substitutes ?? [])]) {
    const p = entry?.player;
    if (p?.id && p?.name) names[String(p.id)] = p.name;
  }
  if (team?.coach?.id && team?.coach?.name) {
    names[`coach_${team.coach.id}`] = team.coach.name;
  }
  // Subs who came on, in case the team sheet was never stored.
  for (const e of fixture?.events ?? []) {
    if (e?.type === "subst" && Number(e?.team?.id) === Number(clubId)) {
      if (e?.assist?.id && e?.assist?.name) names[String(e.assist.id)] = e.assist.name;
      if (e?.player?.id && e?.player?.name) names[String(e.player.id)] ??= e.player.name;
    }
  }
  return names;
}

export function buildFanVerdict({
  fixture,
  clubId,
  players,
  motm,
  squadNames = {},
}: {
  fixture: any;
  clubId: string | number;
  players: Record<string, RatingDoc> | null | undefined;
  motm: MotmDoc | null | undefined;
  /** Fallback names (season squad) for anyone missing from the team sheet. */
  squadNames?: Record<string, string>;
}): FanVerdict {
  const names = { ...squadNames, ...namesFor(fixture, clubId) };

  const rows: VerdictRow[] = Object.entries(players ?? {})
    .map(([id, doc]) => {
      const votes = Number(doc?.totalSubmits) || 0;
      const total = Number(doc?.totalRating) || 0;
      const isCoach = id.startsWith("coach_");
      return {
        id,
        name: names[id] ?? "",
        playerId: isCoach ? null : id,
        isCoach,
        votes,
        average: votes > 0 ? Math.round((total / votes) * 10) / 10 : 0,
      };
    })
    // A rating we can't put a name to is no use to a reader.
    .filter((r) => r.votes > 0 && r.name)
    .sort((a, b) => {
      if (a.isCoach !== b.isCoach) return a.isCoach ? 1 : -1;
      return b.average - a.average || b.votes - a.votes || a.name.localeCompare(b.name);
    });

  const raters = rows.reduce((max, r) => Math.max(max, r.votes), 0);

  const motmVotes = Number(motm?.motmTotalVotes) || 0;
  let best: FanVerdict["motm"] = null;
  if (motmVotes > 0) {
    for (const [id, count] of Object.entries(motm?.playerVotes ?? {})) {
      const votes = Number(count) || 0;
      const name = names[id];
      if (!name || votes <= 0) continue;
      if (!best || votes > best.votes) {
        best = { id, name, votes, share: Math.round((votes / motmVotes) * 100) };
      }
    }
  }

  return { rows, raters, motm: best, motmVotes };
}

/**
 * Fewest raters before the verdict is quoted outside the page (the meta
 * description and the share card). "Rated 10.0, based on 1 fan" in a Google
 * snippet reads as thin, not honest. Same threshold as MIN_VOTES_FOR_SPLIT in
 * src/lib/utils/socialProof.ts; kept here so this file stays import-free and
 * testable without the path alias. The table on the page shows any count.
 */
export const MIN_RATERS_FOR_HEADLINE = 5;

/** Whether the verdict has enough raters to quote. */
export const isQuotable = (verdict: FanVerdict) =>
  verdict.raters >= MIN_RATERS_FOR_HEADLINE;

/** "Saka" for "B. Saka", for headlines where the full form reads stiffly. */
export const shortName = (name: string) => name.split(" ").pop() || name;

/**
 * One sentence of the verdict for the meta description, or null when there
 * isn't one worth quoting.
 */
export function verdictSentence(verdict: FanVerdict, clubName: string): string | null {
  if (!isQuotable(verdict)) return null;
  const top = verdict.rows.find((r) => !r.isCoach);
  const motm = verdict.motm;
  let sentence: string | null = null;
  if (motm && top && top.id !== motm.id) {
    sentence = `${clubName} fans voted ${motm.name} Man of the Match (${motm.share}% of votes) and rated ${top.name} highest at ${top.average.toFixed(1)}`;
  } else if (motm) {
    const avg = top && top.id === motm.id ? `, rated ${top.average.toFixed(1)}` : "";
    sentence = `${clubName} fans voted ${motm.name} Man of the Match (${motm.share}% of votes)${avg}`;
  } else if (top) {
    sentence = `${clubName} fans rated ${top.name} highest at ${top.average.toFixed(1)}`;
  }
  if (!sentence) return null;
  const fans = verdict.raters === 1 ? "1 fan" : `${verdict.raters} fans`;
  return `${sentence}. Based on ${fans}.`;
}

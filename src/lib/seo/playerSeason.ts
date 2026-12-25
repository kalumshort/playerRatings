/**
 * A club's season player ratings as a table, for the server-rendered block on
 * the player-stats page: every rated player, their fans' average and how many
 * votes it's from.
 *
 * Pure, so it's tested without Firestore.
 */

/** Fewest votes before a player's average is quoted in a snippet. */
export const MIN_VOTES = 5;

/** Placeholder/system account the stats page already leaves out. */
const EXCLUDED = new Set(["4720"]);

export interface SeasonRow {
  playerId: string;
  name: string;
  position: string | null;
  average: number;
  votes: number;
}

/** id → {name, position} from a squad doc's activeSquad and seasonSquad. */
export function squadIndex(squad: any): Record<string, { name: string; position: string | null }> {
  const out: Record<string, { name: string; position: string | null }> = {};
  for (const list of [squad?.seasonSquad, squad?.activeSquad]) {
    if (!Array.isArray(list)) continue;
    for (const p of list) {
      if (p?.id && p?.name) out[String(p.id)] = { name: p.name, position: p.position ?? null };
    }
  }
  return out;
}

export function buildSeasonTable({
  ratings,
  squad,
}: {
  ratings: Record<string, { totalRating?: number; totalSubmits?: number }>;
  squad: any;
}): SeasonRow[] {
  const names = squadIndex(squad);
  return Object.entries(ratings ?? {})
    .filter(([id]) => !id.startsWith("coach_") && !EXCLUDED.has(id) && names[id])
    .map(([id, doc]) => {
      const votes = Number(doc?.totalSubmits) || 0;
      return {
        playerId: id,
        name: names[id].name,
        position: names[id].position,
        votes,
        average: votes > 0 ? Math.round(((Number(doc?.totalRating) || 0) / votes) * 10) / 10 : 0,
      };
    })
    .filter((r) => r.votes > 0)
    .sort((a, b) => b.average - a.average || b.votes - a.votes || a.name.localeCompare(b.name));
}

/** "Arsenal fans rate B. Saka highest this season at 7.9 (12 votes)", or
 *  null when nobody has MIN_VOTES yet. */
export function seasonTableSentence(rows: SeasonRow[], clubName: string): string | null {
  const top = rows.find((r) => r.votes >= MIN_VOTES);
  if (!top) return null;
  return `${clubName} fans rate ${top.name} highest this season at ${top.average.toFixed(1)} (${top.votes} votes).`;
}

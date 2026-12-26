/**
 * Fan Player of the Month: the player the club's fans rated highest across a
 * calendar month's matches.
 *
 * Built from the per-player match totals the rating trigger keeps
 * (players/{id}/matches/{matchId}). A match only counts for a player once
 * AWARD_MIN_VOTES fans rated them in it, and a player needs AWARD_MIN_MATCHES
 * such matches in the month (or every match, in a month with fewer), so one
 * cameo with three generous votes can't win a month.
 *
 * Pure, so it's tested without Firestore. No "@/" imports for the same reason.
 */

export const AWARD_MIN_VOTES = 5;
export const AWARD_MIN_MATCHES = 2;
const FINISHED = new Set(["FT", "AET", "PEN"]);

export type PerMatch = Record<string, { totalRating?: number; totalSubmits?: number }>;

export interface FixtureSummary {
  id: string;
  timestamp: number;
  fixture?: { status?: { short?: string } };
}

export interface AwardRow {
  playerId: string;
  name: string;
  average: number;
  matches: number;
  votes: number;
}

export interface MonthAward {
  /** "2026-12" */
  key: string;
  /** "December 2026" */
  label: string;
  /** The club's finished matches in the month. */
  matchCount: number;
  /** The month is still being played. */
  inProgress: boolean;
  winner: AwardRow | null;
  /** Up to three, the winner first. */
  podium: AwardRow[];
}

const KEY_FMT = new Intl.DateTimeFormat("en-GB", {
  year: "numeric",
  month: "2-digit",
  timeZone: "Europe/London",
});
const LABEL_FMT = new Intl.DateTimeFormat("en-GB", {
  year: "numeric",
  month: "long",
  timeZone: "Europe/London",
});

/** "2026-12" in UK time, so a 23:30 kick-off on the 31st stays in its month. */
export function monthKey(unixSeconds: number): string {
  const parts = KEY_FMT.formatToParts(new Date(unixSeconds * 1000));
  const y = parts.find((p) => p.type === "year")?.value;
  const m = parts.find((p) => p.type === "month")?.value;
  return `${y}-${m}`;
}

export const monthLabel = (unixSeconds: number) =>
  LABEL_FMT.format(new Date(unixSeconds * 1000));

/** Average of the player's match averages: each match weighs the same. */
const round1 = (n: number) => Math.round(n * 10) / 10;

export function buildMonthlyAwards({
  ratings,
  fixtures,
  names,
  nowSeconds = Math.floor(Date.now() / 1000),
}: {
  /** playerId → matchId → totals. Coach ids are ignored. */
  ratings: Record<string, PerMatch>;
  fixtures: FixtureSummary[];
  names: Record<string, string>;
  nowSeconds?: number;
}): MonthAward[] {
  const finished = fixtures.filter(
    (f) => f?.timestamp && FINISHED.has(String(f.fixture?.status?.short ?? "")),
  );
  const monthOf = new Map(finished.map((f) => [String(f.id), monthKey(f.timestamp)]));

  const months = new Map<string, { label: string; matchIds: Set<string> }>();
  for (const f of finished) {
    const key = monthKey(f.timestamp);
    if (!months.has(key)) months.set(key, { label: monthLabel(f.timestamp), matchIds: new Set() });
    months.get(key)!.matchIds.add(String(f.id));
  }

  // month → player → match averages and votes
  const tallies = new Map<string, Map<string, { avgs: number[]; votes: number }>>();
  for (const [playerId, perMatch] of Object.entries(ratings)) {
    if (playerId.startsWith("coach_")) continue;
    for (const [matchId, t] of Object.entries(perMatch ?? {})) {
      const key = monthOf.get(String(matchId));
      const submits = Number(t?.totalSubmits) || 0;
      if (!key || submits < AWARD_MIN_VOTES) continue;
      const avg = (Number(t?.totalRating) || 0) / submits;
      if (!(avg > 0)) continue;
      if (!tallies.has(key)) tallies.set(key, new Map());
      const byPlayer = tallies.get(key)!;
      const row = byPlayer.get(playerId) ?? { avgs: [], votes: 0 };
      row.avgs.push(avg);
      row.votes += submits;
      byPlayer.set(playerId, row);
    }
  }

  const currentKey = monthKey(nowSeconds);
  const out: MonthAward[] = [];
  for (const [key, { label, matchIds }] of months) {
    const need = Math.min(AWARD_MIN_MATCHES, matchIds.size);
    const rows: AwardRow[] = [];
    for (const [playerId, { avgs, votes }] of tallies.get(key) ?? []) {
      if (avgs.length < need) continue;
      rows.push({
        playerId,
        name: names[playerId] ?? "Unknown player",
        average: round1(avgs.reduce((a, b) => a + b, 0) / avgs.length),
        matches: avgs.length,
        votes,
      });
    }
    // Ties go to the player more fans rated, then more matches.
    rows.sort((a, b) => b.average - a.average || b.votes - a.votes || b.matches - a.matches);
    out.push({
      key,
      label,
      matchCount: matchIds.size,
      inProgress: key === currentKey,
      winner: rows[0] ?? null,
      podium: rows.slice(0, 3),
    });
  }
  return out.sort((a, b) => b.key.localeCompare(a.key));
}

/** "Arsenal fans' Player of the Month for December 2026: Saka, 8.1". */
export function awardSentence(m: MonthAward, clubName: string): string | null {
  if (!m.winner) return null;
  const verb = m.inProgress ? "is leading" : "won";
  return `${m.winner.name} ${verb} ${clubName} fans' Player of the Month for ${m.label}, rated ${m.winner.average.toFixed(1)} across ${m.winner.matches} matches.`;
}

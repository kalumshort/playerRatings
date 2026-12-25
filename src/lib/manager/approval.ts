/**
 * The manager's approval rating: how a club's fans have rated the manager,
 * match by match, across a season.
 *
 * The coach is already rated with the players at every match (rating doc id
 * `coach_<id>`), so this is a read of data that exists, not a new vote. It's
 * the most quotable number the app has: "Arsenal fans rate Arteta 7.4, down
 * from 8.1 a month ago."
 *
 * Pure, so it's tested without Firestore.
 */

/** Fewest votes before a number is quoted (headline, card, trend). Same bar as
 *  the prediction split and the fixture verdict. */
export const MIN_VOTES = 5;

/** How many recent matches the "form" figure covers. */
export const FORM_MATCHES = 5;

export interface ManagerMatch {
  matchId: string;
  /** Kick-off, unix seconds. */
  timestamp: number;
  opponent: string;
  home: boolean;
  /** "2–1" from the club's side, or null if unplayed. */
  score: string | null;
  result: "W" | "D" | "L" | null;
  average: number;
  votes: number;
}

export interface ManagerSeason {
  coachId: string;
  name: string;
  photo: string | null;
  /** Oldest first. */
  matches: ManagerMatch[];
  totalVotes: number;
  /** Vote-weighted across the season, or null below MIN_VOTES. */
  seasonAverage: number | null;
  /** Vote-weighted over the last FORM_MATCHES rated matches. */
  formAverage: number | null;
  /** formAverage minus the average of the matches before it. */
  trend: number | null;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Vote-weighted average of the given matches, or null below MIN_VOTES. */
function weighted(matches: { totalRating: number; votes: number }[]) {
  const votes = matches.reduce((s, m) => s + m.votes, 0);
  if (votes < MIN_VOTES) return null;
  return round1(matches.reduce((s, m) => s + m.totalRating, 0) / votes);
}

export interface RatedSeason {
  /** Oldest first. */
  matches: ManagerMatch[];
  totalVotes: number;
  seasonAverage: number | null;
  formAverage: number | null;
  trend: number | null;
}

/**
 * One person's season from their per-match ratings: each rated match with its
 * result from the club's side, plus vote-weighted season and recent-form
 * averages. Used for the manager and for players alike.
 *
 * @param perMatch matchId → {totalRating, totalSubmits}
 * @param fixtures the club's fixtures (any order), as stored
 * @param clubId the club the person plays for
 */
export function seasonFromRatings(
  perMatch: Record<string, { totalRating?: number; totalSubmits?: number }>,
  fixtures: any[],
  clubId: string | number,
): RatedSeason {
  const club = Number(clubId);
  const byId = new Map(fixtures.map((f) => [String(f?.id ?? f?.fixture?.id), f]));
  const rows: (ManagerMatch & { totalRating: number })[] = [];

  for (const [matchId, doc] of Object.entries(perMatch ?? {})) {
    const votes = Number(doc?.totalSubmits) || 0;
    const totalRating = Number(doc?.totalRating) || 0;
    const f = byId.get(String(matchId));
    if (!f || votes <= 0) continue;

    const isHome = Number(f.teams?.home?.id) === club;
    const us = isHome ? f.goals?.home : f.goals?.away;
    const them = isHome ? f.goals?.away : f.goals?.home;
    const played = typeof us === "number" && typeof them === "number";

    rows.push({
      matchId: String(matchId),
      timestamp: Number(f.fixture?.timestamp ?? f.timestamp) || 0,
      opponent: (isHome ? f.teams?.away?.name : f.teams?.home?.name) ?? "",
      home: isHome,
      score: played ? `${us}–${them}` : null,
      result: played ? (us > them ? "W" : us < them ? "L" : "D") : null,
      average: round1(totalRating / votes),
      votes,
      totalRating,
    });
  }
  rows.sort((a, b) => a.timestamp - b.timestamp);

  const recent = rows.slice(-FORM_MATCHES);
  const before = rows.slice(0, -FORM_MATCHES);
  const seasonAverage = weighted(rows);
  const formAverage = weighted(recent);
  const beforeAverage = weighted(before);

  return {
    matches: rows.map(({ totalRating: _t, ...m }) => m),
    totalVotes: rows.reduce((s, m) => s + m.votes, 0),
    seasonAverage,
    formAverage,
    trend:
      formAverage !== null && beforeAverage !== null
        ? round1(formAverage - beforeAverage)
        : null,
  };
}

/**
 * @param ratings coachId → matchId → {totalRating, totalSubmits}
 * @param fixtures the club's fixtures (any order), as stored
 * @param clubId the club whose manager this is
 */
export function buildManagerSeasons({
  ratings,
  fixtures,
  clubId,
}: {
  ratings: Record<string, Record<string, { totalRating?: number; totalSubmits?: number }>>;
  fixtures: any[];
  clubId: string | number;
}): ManagerSeason[] {
  const club = Number(clubId);
  const byId = new Map(fixtures.map((f) => [String(f?.id ?? f?.fixture?.id), f]));

  const seasons: ManagerSeason[] = [];
  for (const [coachId, perMatch] of Object.entries(ratings)) {
    const season = seasonFromRatings(perMatch, fixtures, clubId);
    if (season.matches.length === 0) continue;

    // The manager's name, from the latest team sheet that has it.
    let name = "";
    let photo: string | null = null;
    for (const m of season.matches) {
      const lineup = (byId.get(m.matchId)?.lineups ?? []).find(
        (t: any) => Number(t?.team?.id) === club,
      );
      if (lineup?.coach && `coach_${lineup.coach.id}` === coachId) {
        name = lineup.coach.name || name;
        photo = lineup.coach.photo || photo;
      }
    }
    if (!name) continue;

    seasons.push({ coachId, name, photo, ...season });
  }

  // The current manager first: whoever was rated most recently.
  return seasons.sort(
    (a, b) => (b.matches.at(-1)?.timestamp ?? 0) - (a.matches.at(-1)?.timestamp ?? 0),
  );
}

/** "Arsenal fans rate Arteta 7.4 this season", or null below the bar. */
export function managerSentence(m: ManagerSeason, clubName: string): string | null {
  if (m.seasonAverage === null) return null;
  const surname = m.name.split(" ").pop() || m.name;
  let s = `${clubName} fans rate ${surname} ${m.seasonAverage.toFixed(1)} this season`;
  if (m.formAverage !== null && m.trend !== null && m.trend !== 0) {
    s += `, ${m.formAverage.toFixed(1)} over the last ${FORM_MATCHES} (${m.trend > 0 ? "up" : "down"} ${Math.abs(m.trend).toFixed(1)})`;
  }
  return `${s}. Based on ${m.totalVotes} votes.`;
}

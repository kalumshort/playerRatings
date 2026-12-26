import "server-only";

import {
  getClubFixtureSummariesServer,
  getFixturesByClubServer,
  getSeasonSquadNamesServer,
  getUserSeasonMatchDocsServer,
} from "@/lib/firebase/firebase-admin-queries";
import { getUserProgress } from "@/lib/gamification/progressQueries";
import { levelFromXp } from "@/lib/gamification/xpConfig";
import { personalWrapped, type PersonalWrapped } from "@/lib/wrapped/wrapped";
import { badgesFor, type Badge } from "./badges";
import { seasonFacts } from "./facts";

export interface FanSeason {
  personal: PersonalWrapped;
  levelName: string;
  level: number;
  totalXp: number;
  badges: Badge[];
}

/** A fan's season at one club: their numbers, level and badges. */
export async function loadFanSeason(
  uid: string,
  groupId: string,
  clubId: string,
  season: string,
): Promise<FanSeason> {
  // Slim fixtures for the results count (normalised status), full ones for
  // the XI, which needs the team sheets.
  const [progress, matchDocs, slim, fixtures, names] = await Promise.all([
    getUserProgress(uid, groupId, season),
    getUserSeasonMatchDocsServer(uid, groupId, season),
    getClubFixtureSummariesServer(clubId, season),
    getFixturesByClubServer(clubId, season),
    getSeasonSquadNamesServer(clubId, season),
  ]);
  const personal = personalWrapped({ matchDocs, progress, fixtures: slim, names });
  const facts = seasonFacts({ matchDocs, fixtures, clubId, progress });
  const level = levelFromXp(progress.totalXp);
  return {
    personal: { ...personal, matches: Math.max(personal.matches, facts.matches) },
    levelName: level.name,
    level: level.level,
    totalXp: progress.totalXp,
    badges: badgesFor(facts),
  };
}

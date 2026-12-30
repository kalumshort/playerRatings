import "server-only";
import { adminDb } from "./admin";
import { Fixture } from "@/types/football";
import { cache } from "react";
import { unstable_cache } from "next/cache";
import {
  ClubDirectory,
  EMPTY_CLUB_DIRECTORY,
  normaliseClubDirectory,
} from "@/lib/clubDirectory";
import { CURRENT_SEASON } from "@/lib/config/season";
import { WRAPPED_OPENS_AT, resolveWrappedOpensAt } from "@/lib/config/wrapped";
import {
  EMPTY_SHOWCASE,
  FEATURE_CLUBS,
  HomepageShowcase,
  ShowcaseClub,
  ShowcaseEvent,
  ShowcasePlayer,
} from "@/lib/homepageShowcase";
import type { LeagueStandings } from "@/lib/league/standings";
import type { CupBracket } from "@/lib/league/bracket";
import {
  buildLiveTable,
  toTableFixture,
  uncountedResults,
  type LiveTable,
  type UncountedResults,
  type TableFixture,
} from "@/lib/league/liveTable";
import { summariseSeason, type CompetitionRecord } from "@/lib/utils/football-logic";
import { competitionById } from "@/lib/config/competitions";
import { buildManagerSeasons, type ManagerSeason } from "@/lib/manager/approval";
import { buildMonthlyAwards, type MonthAward } from "@/lib/awards/awards";
import { sortPolls, type TransferPoll } from "@/lib/transfers/polls";
import { plainDeep, slimFixtures } from "@/lib/seo/slimFixtures";
import {
  EMPTY_TOTALS,
  type SeasonPicksResult,
  type SeasonPicksTotals,
} from "@/lib/seasonPicks/picks";

/**
 * Builds the directory straight from `groups`, for the window between deploying
 * this code and updateFixtures first writing config/clubDirectory. Without it
 * the club picker would render empty until the next 00:00 run. Server-only: the
 * client can't run this query, because the groups read rule calls get() on a
 * wildcard the list has no way to bind.
 */
async function buildClubDirectoryFromGroups(): Promise<ClubDirectory> {
  const snapshot = await adminDb
    .collection("groups")
    .where("league", "==", "premier-league")
    .get();

  return normaliseClubDirectory({
    season: CURRENT_SEASON,
    clubs: snapshot.docs
      .filter((doc) => /^\d+$/.test(doc.id) && doc.data().isPublic !== false)
      .map((doc) => ({ teamId: doc.id, ...doc.data() })),
  });
}

/**
 * The club list for the picker and the marketing homepage. One doc read,
 * rebuilt nightly by the updateFixtures Cloud Function. Wrapped in cache() so
 * a single render pays for it once.
 *
 * Never throws — a club picker that 500s is worse than one that comes up short.
 */
export const getClubDirectoryServer = cache(
  async (): Promise<ClubDirectory> => {
    try {
      const snapshot = await adminDb
        .collection("config")
        .doc("clubDirectory")
        .get();

      if (snapshot.exists) return normaliseClubDirectory(snapshot.data());

      return await buildClubDirectoryFromGroups();
    } catch (error) {
      console.error("❌ Club directory fetch failed:", error);
      return EMPTY_CLUB_DIRECTORY;
    }
  },
);

/** Event types the pulse chart draws a marker for. */
const SHOWCASE_EVENT_TYPES = ["Goal", "Card", "subst"];

/**
 * How many recent fixtures to scan for the feature clubs.
 *
 * One query, filtered in memory, rather than a per-club query: a
 * `where(homeTeamId).orderBy(timestamp)` would need a composite index, and
 * five of them would need five. This window has to be wide enough that each of
 * the five clubs appears in it — they play weekly, so ~120 recent fixtures
 * across all competitions comfortably covers a month.
 */
const SHOWCASE_FIXTURE_WINDOW = 120;

/**
 * How many players to keep per position, per club.
 *
 * Must be a per-position quota, not a flat `slice(0, n)`. activeSquad comes
 * back in GK-DEF-MID-FWD order, so a flat slice of a 30-man squad kept the
 * keepers and defenders and cut every striker — which then made the
 * attacker-first panels lead with fringe midfielders.
 *
 * Totals ~22: enough to fill an XI in any of the 19 formations with slack,
 * without shipping five full squads in the server-rendered payload.
 */
const SHOWCASE_POSITION_QUOTA: Record<string, number> = {
  Goalkeeper: 2,
  Defender: 7,
  Midfielder: 8,
  Attacker: 5,
};

/** How long the showcase is cached for. See getHomepageShowcase. */
const SHOWCASE_TTL_SECONDS = 3600;

const logoFor = (id: number | string) =>
  `https://media.api-sports.io/football/teams/${id}.png`;

/** Goals and cards, then subs — see buildEvents. */
const goalCount = (data: any) =>
  (data?.events || []).filter((e: any) => e?.type === "Goal").length;

/**
 * Goals and cards first, then subs fill any remaining slots — a straight
 * chronological slice gets swallowed by the wall of half-time substitutions
 * and the chart ends up showing no goals at all.
 */
function buildEvents(data: any): ShowcaseEvent[] {
  const usable = (data?.events || []).filter(
    (event: any) =>
      event?.time?.elapsed != null && SHOWCASE_EVENT_TYPES.includes(event.type),
  );

  return [
    ...usable.filter((e: any) => e.type !== "subst"),
    ...usable.filter((e: any) => e.type === "subst"),
  ]
    .slice(0, 8)
    .map((event: any) => ({
      time: { elapsed: event.time.elapsed, extra: event.time.extra ?? null },
      type: event.type,
      detail: event.detail ?? "",
      player: { name: event.player?.name ?? "" },
      assist: { name: event.assist?.name ?? "" },
    }))
    .sort((a, b) => a.time.elapsed - b.time.elapsed);
}

const toShowcasePlayer = (player: any): ShowcasePlayer => ({
  id: String(player.id),
  name: player.name,
  photo: player.photo || "",
  position: player.position || "",
});

/**
 * Byte size of API-Football's "no headshot" placeholder.
 *
 * The CDN answers 200 with this grey silhouette for any real player id it has
 * no photo for, so a failed <img> load can't be used to detect it — only the
 * size can. Verified fixed at 5192 bytes across eight unrelated player ids
 * (a genuinely non-existent id 404s instead, so this never mislabels one).
 *
 * If the CDN ever reskins the placeholder this stops matching, and the only
 * consequence is that photo-less players stop being demoted — the panels keep
 * working. Failing that way round is deliberate.
 */
const PLACEHOLDER_PHOTO_BYTES = 5192;

/** How long to wait on the CDN before giving up on a photo check. */
const PHOTO_CHECK_TIMEOUT_MS = 3000;

/**
 * Memo across requests within a server instance. Player photos essentially
 * never change, and this keeps a cache miss on the showcase from re-checking
 * faces it has already seen.
 */
const photoCheckCache = new Map<string, boolean>();

/**
 * Marks which players actually have a headshot.
 *
 * Runs inside the cached loader, so this costs one round of HEAD requests per
 * hour rather than per page view. Fails open: any network error leaves the
 * player unmarked, which `outfieldHighlights` treats as usable — a possibly
 * grey avatar beats dropping a real player over a flaky request.
 */
async function verifyPhotos(players: ShowcasePlayer[]): Promise<void> {
  await Promise.all(
    players.map(async (player) => {
      if (!player.photo) {
        player.hasPhoto = false;
        return;
      }

      const cached = photoCheckCache.get(player.photo);
      if (cached !== undefined) {
        player.hasPhoto = cached;
        return;
      }

      try {
        const response = await fetch(player.photo, {
          method: "HEAD",
          signal: AbortSignal.timeout(PHOTO_CHECK_TIMEOUT_MS),
        });

        const bytes = Number(response.headers.get("content-length"));
        const ok =
          response.ok && bytes > 0 && bytes !== PLACEHOLDER_PHOTO_BYTES;

        photoCheckCache.set(player.photo, ok);
        player.hasPhoto = ok;
      } catch {
        // Leave unmarked — see the fail-open note above.
      }
    }),
  );
}

/**
 * A positionally balanced slice of a squad, keeping the source order within
 * each position so the first-choice players come first.
 *
 * Players whose position isn't one of the four known values are kept up to the
 * midfielder quota — free-text positions do occur, and dropping them silently
 * would thin out a squad for no visible reason.
 */
function pickSquad(activeSquad: any[]): ShowcasePlayer[] {
  const taken: Record<string, number> = {};
  const picked: ShowcasePlayer[] = [];

  for (const player of activeSquad) {
    if (!player?.id || !player?.name) continue;

    const position = player.position || "Midfielder";
    const quota = SHOWCASE_POSITION_QUOTA[position] ?? 2;

    if ((taken[position] ?? 0) >= quota) continue;
    taken[position] = (taken[position] ?? 0) + 1;
    picked.push(toShowcasePlayer(player));
  }

  return picked;
}

/**
 * Real entities for the marketing homepage demos, one club per feature row.
 *
 * Each of the five clubs in FEATURE_CLUBS gets its own crest, its own squad and
 * its own real recent match, so the five panels show five recognisable teams
 * instead of repeating whichever club happened to play most recently.
 *
 * Cost: one fixture query plus five squad doc reads. `/` is a dynamic route
 * (it reads the session cookie), so without the unstable_cache wrapper below
 * that would run on every single homepage request. React's `cache()` only
 * dedupes within one request, which is not the problem here.
 *
 * Never throws and never partially fails — a club with no squad is simply
 * dropped, and the homepage renders fully with none of this, which is what
 * happens on a cold season.
 */
async function loadHomepageShowcase(): Promise<HomepageShowcase> {
  try {
    const fixturesRef = adminDb
      .collection("fixtures")
      .doc(CURRENT_SEASON)
      .collection("fixtures");

    const nowSeconds = Math.floor(Date.now() / 1000);

    // select() keeps the payload to the fields used here. Fixture docs also
    // carry lineups and full match statistics, which would make reading a
    // window of them far heavier than it needs to be.
    const fields = ["teams", "events", "status", "timestamp"] as const;

    // Finished matches only: they are the only ones carrying a real `events`
    // array, which the pulse and reactions panels are built from.
    const snapshot = await fixturesRef
      .where("timestamp", "<", nowSeconds)
      .orderBy("timestamp", "desc")
      .limit(SHOWCASE_FIXTURE_WINDOW)
      .select(...fields)
      .get();

    const directory = await getClubDirectoryServer();
    const nameById = new Map(
      directory.clubs.map((club) => [String(club.teamId), club.name]),
    );

    const squadDocs = await Promise.all(
      FEATURE_CLUBS.map((club) =>
        adminDb
          .collection("teamSquads")
          .doc(club.teamId)
          .collection("season")
          .doc(CURRENT_SEASON)
          .get()
          .catch(() => null),
      ),
    );

    const clubs: ShowcaseClub[] = [];

    FEATURE_CLUBS.forEach((featureClub, i) => {
      const squadDoc = squadDocs[i];
      const squad = pickSquad(squadDoc?.data()?.activeSquad || []);

      // No squad means no faces, and every panel for this row is about the
      // players. Drop the club rather than render an empty pitch.
      if (squad.length === 0) return;

      // This club's best recent match: most goals, so the pulse chart has a
      // shape and the reactions feed has something to react to. The docs
      // arrive newest-first and the sort is stable, so ties fall back to the
      // most recent.
      const candidates = snapshot.docs.filter((doc) => {
        const teams = doc.data().teams;
        return (
          String(teams?.home?.id) === featureClub.teamId ||
          String(teams?.away?.id) === featureClub.teamId
        );
      });

      const best = [...candidates].sort(
        (a, b) => goalCount(b.data()) - goalCount(a.data()),
      )[0];

      const data = best?.data();
      const home = data?.teams?.home;
      const away = data?.teams?.away;

      clubs.push({
        teamId: featureClub.teamId,
        name: nameById.get(featureClub.teamId) || featureClub.name,
        logo: logoFor(featureClub.teamId),
        squad,
        fixture:
          best && home?.id && away?.id
            ? {
                matchId: best.id,
                homeName: home.name || "",
                homeLogo: home.logo || logoFor(home.id),
                awayName: away.name || "",
                awayLogo: away.logo || logoFor(away.id),
              }
            : null,
        events: data ? buildEvents(data) : [],
      });
    });

    // Only the outfielders — they are the ones the face-led panels pick from,
    // and keepers are never surfaced as a headshot.
    await verifyPhotos(
      clubs.flatMap((club) =>
        club.squad.filter((player) => player.position !== "Goalkeeper"),
      ),
    );

    return { clubs };
  } catch (error) {
    console.error("❌ Homepage showcase fetch failed:", error);
    return EMPTY_SHOWCASE;
  }
}

/**
 * Cached across requests for an hour. The underlying data only changes when
 * the nightly job runs, so serving a slightly stale showcase is free, while
 * re-reading it per homepage view is not.
 *
 * `cache()` still wraps it so repeated calls inside one render share a result.
 */
export const getHomepageShowcase = cache(
  unstable_cache(loadHomepageShowcase, ["homepage-showcase", CURRENT_SEASON], {
    revalidate: SHOWCASE_TTL_SECONDS,
    tags: ["homepage-showcase"],
  }),
);

export async function getFixturesByClubServer(
  clubId: string,
  currentYear: string,
): Promise<Fixture[]> {
  try {
    const teamIdNumber = Number(clubId);

    const fixturesRef = adminDb
      .collection("fixtures")
      .doc(currentYear)
      .collection("fixtures");

    // ✅ Get Filter safely from the admin module
    const admin = await import("firebase-admin").then((m) => m.default ?? m);
    const Filter = admin.firestore.Filter;

    const snapshot = await fixturesRef
      .where(
        Filter.or(
          Filter.where("homeTeamId", "==", teamIdNumber),
          Filter.where("awayTeamId", "==", teamIdNumber),
        ),
      )
      .orderBy("timestamp", "desc")
      .get();

    return snapshot.docs
      .map(
        (doc) =>
          ({
            id: doc.id,
            ...doc.data(),
          }) as Fixture,
      )
      .filter((fixture) => !["1371777", "1402829"].includes(fixture.id));
  } catch (error) {
    console.error("❌ Server Fetch Error:", error);
    return [];
  }
}
/**
 * The official table for one competition-season.
 *
 * One document read. What comes back is the *official* table — it only
 * reflects finished matches, and the API lags them. Turning it into the live
 * table a fan sees happens at render time, over this base.
 *
 * cache()d because the page and its generateMetadata both want it.
 */
export const getLeagueStandingsServer = cache(
  async (
    leagueId: string | number,
    season: string,
  ): Promise<LeagueStandings | null> => {
    try {
      const snapshot = await adminDb
        .collection("leagues")
        .doc("season")
        .collection(season)
        .doc(String(leagueId))
        .collection("table")
        .doc("current")
        .get();

      if (!snapshot.exists) return null;

      const data = snapshot.data() as any;

      // Timestamps can't cross the server/client boundary.
      return {
        ...data,
        fetchedAt: data?.fetchedAt?.toDate?.().toISOString() ?? null,
        updatedAt: undefined,
      } as LeagueStandings;
    } catch (error) {
      console.error("❌ League standings fetch failed:", error);
      return null;
    }
  },
);

/**
 * A competition's knockout bracket.
 *
 * One document read: functions/bracket.js has already paired the legs, worked
 * out the aggregates and scaffolded the rounds that are not drawn yet, so
 * nothing here has to reason about fixtures.
 */
export const getCupBracketServer = cache(
  async (
    leagueId: string | number,
    season: string,
  ): Promise<CupBracket | null> => {
    try {
      const snapshot = await adminDb
        .collection("leagues")
        .doc("season")
        .collection(season)
        .doc(String(leagueId))
        .collection("bracket")
        .doc("current")
        .get();

      if (!snapshot.exists) return null;

      const data = snapshot.data() as any;

      // Timestamps can't cross the server/client boundary.
      return {
        ...data,
        builtAt: undefined,
        updatedAt: undefined,
      } as CupBracket;
    } catch (error) {
      console.error("❌ Cup bracket fetch failed:", error);
      return null;
    }
  },
);

/**
 * How far back to look for results the official table may not hold yet.
 *
 * Wider than the live poller's 4-hour hot zone, because the lag being covered
 * is the provider's, not ours: a Saturday 15:00 result can still be missing
 * from a table fetched that evening.
 */
const LIVE_WINDOW_LOOKBACK_SECONDS = 36 * 60 * 60;
const LIVE_WINDOW_LOOKAHEAD_SECONDS = 60 * 60;

/**
 * The competition's fixtures that could move its table right now.
 *
 * Narrow by design: everything outside this window is either already in the
 * official table or has not kicked off, and the overlay ignores both.
 */
async function getLeagueWindowFixtures(
  leagueId: string | number,
  season: string,
): Promise<TableFixture[]> {
  try {
    const now = Math.floor(Date.now() / 1000);

    const snapshot = await adminDb
      .collection("fixtures")
      .doc(season)
      .collection("fixtures")
      // A number, not a string: updateJob writes `fixtureObj.league.id`
      // unconverted, the same way it writes the team ids.
      .where("leagueId", "==", Number(leagueId))
      .where("timestamp", ">=", now - LIVE_WINDOW_LOOKBACK_SECONDS)
      .where("timestamp", "<=", now + LIVE_WINDOW_LOOKAHEAD_SECONDS)
      .get();

    return snapshot.docs
      .map((doc) => toTableFixture(doc.data()))
      .filter((fixture): fixture is TableFixture => fixture !== null);
  } catch (error) {
    // A missing index or a failed read must not cost the official table.
    console.error("❌ League window fixtures fetch failed:", error);
    return [];
  }
}

/**
 * Every fixture a competition has this season.
 *
 * Needed in full — not windowed — to work out which finished results the
 * official table has not absorbed: `row.all.played` counts a club's whole
 * season, so it is only comparable against the whole season.
 *
 * That is a read per fixture, so it is cached across requests rather than
 * charged to every page view. Sixty seconds of staleness costs at most a
 * short delay before a just-finished result appears, and the client's own
 * listener covers the case that matters most — a match finishing while
 * someone is watching the table.
 */
const loadSeasonFixtures = async (
  leagueId: string | number,
  season: string,
): Promise<TableFixture[]> => {
  try {
    const snapshot = await adminDb
      .collection("fixtures")
      .doc(season)
      .collection("fixtures")
      .where("leagueId", "==", Number(leagueId))
      .get();

    return snapshot.docs
      .map((doc) => toTableFixture(doc.data()))
      .filter((fixture): fixture is TableFixture => fixture !== null);
  } catch (error) {
    console.error("❌ Season fixtures fetch failed:", error);
    return [];
  }
};

const getSeasonFixturesCached = (leagueId: string | number, season: string) =>
  unstable_cache(
    () => loadSeasonFixtures(leagueId, season),
    ["league-season-fixtures", String(leagueId), season],
    { revalidate: 60, tags: ["league-season-fixtures"] },
  )();

/**
 * The table as it stands right now, official base plus what we can see.
 *
 * Two reads with different shapes, for two different jobs: the season decides
 * which finished results are still missing from the official table, and a
 * recent window supplies the matches that could be moving. Handing the client
 * the uncounted ids means it can keep the table current from the window alone,
 * without streaming a season of fixtures to every browser.
 */
export const getLeagueTableServer = cache(
  async (
    leagueId: string | number,
    season: string,
  ): Promise<{
    standings: LeagueStandings;
    live: LiveTable;
    uncounted: UncountedResults;
  } | null> => {
    const standings = await getLeagueStandingsServer(leagueId, season);
    if (!standings) return null;

    const [seasonFixtures, windowFixtures] = await Promise.all([
      getSeasonFixturesCached(leagueId, season),
      getLeagueWindowFixtures(leagueId, season),
    ]);

    const uncounted = uncountedResults(standings, seasonFixtures);

    return {
      standings,
      live: buildLiveTable(standings, windowFixtures, uncounted),
      uncounted,
    };
  },
);

/**
 * Which competitions a club is in this season.
 *
 * Derived from the club's own fixtures rather than the league catalogue,
 * because the catalogue holds league membership only — a cup's team list is
 * every club that entered it, several hundred rows of noise. Fixtures are also
 * self-correcting: a club knocked out in round two still shows the round it
 * played, and European qualification appears the moment the fixtures land.
 *
 * Includes competitions with nothing played yet, which summariseSeason does
 * not: it only counts finished matches, because it is computing a W/D/L
 * record. A club drawn into Europe in August has a full bracket to look at
 * months before it plays there, and answering "no cup matches" until then
 * would be true and useless.
 *
 * `table` / `bracket` say what the app can render for each, which is what the
 * competition switcher needs to know.
 */
export const getClubCompetitionsServer = cache(
  async (
    clubId: string,
    season: string,
  ): Promise<Array<CompetitionRecord & { table: boolean; bracket: boolean }>> => {
    try {
      // Shares the cached fixture read the schedule page already does.
      const fixtures = await getFixturesByClubServer(clubId, season);
      const summary = summariseSeason(fixtures, clubId);

      const byId = new Map(
        summary.competitions.map((competition) => [
          competition.leagueId,
          competition,
        ]),
      );

      // Every competition the club has a fixture in, played or not, newest
      // fixture first so a scheduled competition still sorts sensibly.
      for (const fixture of fixtures) {
        const leagueId = Number((fixture as any)?.league?.id);
        if (!Number.isInteger(leagueId) || byId.has(leagueId)) continue;

        byId.set(leagueId, {
          leagueId,
          name: (fixture as any)?.league?.name ?? "",
          logo: (fixture as any)?.league?.logo,
          w: 0,
          d: 0,
          l: 0,
          gf: 0,
          ga: 0,
          played: 0,
        });
      }

      return [...byId.values()]
        .sort((a, b) => b.played - a.played || a.name.localeCompare(b.name))
        .map((competition) => {
          const config = competitionById(competition.leagueId);
          return {
            ...competition,
            table: config?.table === true,
            bracket: config?.bracket === true,
          };
        });
    } catch (error) {
      console.error("❌ Club competitions fetch failed:", error);
      return [];
    }
  },
);

// cache()d because layout, page and generateMetadata all resolve the same slug
// within one render — and every season-aware route now needs the group's
// archived status before it can pick a season.
export const getGroupBySlugServer = cache(async (slug: string) => {
  try {
    const snapshot = await adminDb
      .collection("groups")
      .where("slug", "==", slug)
      .limit(1)
      .get();

    if (snapshot.empty) {
      return null;
    }

    const groupDoc = snapshot.docs[0];
    const data = groupDoc.data();

    return {
      ...data,
      id: groupDoc.id,
      // 1. Convert Firestore Timestamps to ISO Strings
      updatedAt: data.updatedAt?.toDate()
        ? data.updatedAt.toDate().toISOString()
        : null,
      createdAt: data.createdAt?.toDate()
        ? data.createdAt.toDate().toISOString()
        : null,
      // Add any other specific date fields here...
    } as any;
  } catch (error) {
    console.error("❌ Error fetching group by slug:", error);
    return null;
  }
});

export async function getFixtureByIdServer(
  matchId: string,
  currentYear: string,
) {
  try {
    // Path: fixtures -> {year} -> fixtures -> {matchId}
    const fixtureRef = adminDb
      .collection("fixtures")
      .doc(currentYear)
      .collection("fixtures")
      .doc(matchId);

    const doc = await fixtureRef.get();

    if (!doc.exists) {
      console.warn(
        `[Admin] ⚠️ Fixture not found: ${matchId} for year ${currentYear}`,
      );
      return null;
    }

    // Return the data with the ID injected. Timestamps become millis: the push
    // milestones are stamped on this doc (`notified`), and one Timestamp
    // reaching a client component takes the whole match page down.
    return { id: doc.id, ...plainDeep(doc.data()) } as Fixture;
  } catch (error) {
    console.error("❌ [Admin] Error fetching fixture by ID:", error);
    // Returning null allows the Page Component to trigger notFound()
    return null;
  }
}
/**
 * Whether a user holds any role in a group: member, admin or owner.
 *
 * Mirrors `hasGroupRole` in firestore.rules, which checks the same three
 * groupUsers/{groupId}/{role}s/{uid} docs. This used to read `members` only,
 * so the owner and admins of a private club — stored under `owners/` and
 * `admins/` — were shown the private placeholder on their own club's pages.
 *
 * Deliberately NOT users/{uid}/joinedGroups: users/** is self-writable, so a
 * gate built on it would let anyone grant themselves access to a private club.
 * groupUsers is written only by Cloud Functions.
 */
export async function isGroupMemberServer(groupId: string, userId: string) {
  if (!groupId || !userId) return false;

  try {
    const groupUsers = adminDb.collection("groupUsers").doc(String(groupId));
    const docs = await adminDb.getAll(
      groupUsers.collection("members").doc(userId),
      groupUsers.collection("admins").doc(userId),
      groupUsers.collection("owners").doc(userId),
    );

    return docs.some((doc) => doc.exists);
  } catch (error) {
    console.error("❌ [Admin] Error checking membership:", error);
    return false;
  }
}

/**
 * Role-agnostic membership check.
 *
 * isGroupMemberServer() only looks at groupUsers/{id}/members, so it misses
 * admins and owners. users/{uid}/joinedGroups/{groupId} is written for every
 * role, and is the same doc joinGroupByCode tests before it rejects a re-join.
 */
export async function hasJoinedGroupServer(groupId: string, userId: string) {
  try {
    const membershipDoc = await adminDb
      .collection("users")
      .doc(userId)
      .collection("joinedGroups")
      .doc(String(groupId))
      .get();

    return membershipDoc.exists;
  } catch (error) {
    console.error("❌ [Admin] Error checking joined group:", error);
    return false;
  }
}

/**
 * Server-side fetch for match predictions (Winner, Score, MOTM predictions)
 */
export async function getMatchPredictionsServer(
  groupId: string,
  matchId: string,
  currentYear: string,
) {
  try {
    const doc = await adminDb
      .collection("groups")
      .doc(groupId)
      .collection("seasons")
      .doc(currentYear)
      .collection("predictions")
      .doc(matchId)
      .get();

    return doc.exists ? { id: doc.id, ...doc.data() } : null;
  } catch (error) {
    console.error("❌ [Admin] Error fetching match predictions:", error);
    return null;
  }
}

/**
 * Server-side fetch for player ratings (Collection) and MOTM aggregate (Document)
 */
export async function getMatchPlayerRatingsServer(
  groupId: string,
  matchId: string,
  currentYear: string,
) {
  try {
    const baseRef = adminDb
      .collection("groups")
      .doc(groupId)
      .collection("seasons")
      .doc(currentYear);

    // One doc: the MOTM tally, and every player's totals in a `players` map.
    const matchRef = baseRef.collection("playerRatings").doc(matchId);
    const matchDoc = await matchRef.get();
    const { players: map, ...motm } = matchDoc.data() ?? {};

    // Keyed by playerId, matching the client thunk and the shape the store
    // declares.
    const players: Record<string, any> = {};
    if (map) {
      Object.entries(map).forEach(([id, totals]) => {
        players[id] = { id, ...(totals as object) };
      });
    } else {
      // Rated before the map existed: a doc per player.
      const playersSnapshot = await matchRef.collection("players").get();
      playersSnapshot.docs.forEach((doc) => {
        players[doc.id] = { id: doc.id, ...doc.data() };
      });
    }

    return {
      players,
      motm: matchDoc.exists ? { id: matchDoc.id, ...motm } : null,
    };
  } catch (error) {
    console.error("❌ [Admin] Error fetching match player ratings:", error);
    return { players: {}, motm: null };
  }
}

export type InvitePreview =
  | {
      valid: true;
      code: string;
      groupId: string;
      groupName: string;
      groupLogo: string | null;
      groupSlug: string | null;
      role: string;
    }
  | { valid: false; reason: "invalid" | "expired" | "exhausted" };

/**
 * Reads an invite code for the /join/[code] preview.
 *
 * Rules deny every client read of groupInvites to non-owners, so a would-be
 * joiner can only see the group behind a code through the Admin SDK. The
 * validity checks mirror evaluateInvite() in functions/index.js — keep the two
 * in step, or the page will offer a Join button that redemption then refuses.
 *
 * A missing code and a deactivated one both return "invalid", so this can't be
 * used to enumerate which codes exist.
 */
export async function getInvitePreview(code: string): Promise<InvitePreview> {
  const normalised = String(code || "")
    .trim()
    .toUpperCase();

  if (!normalised) return { valid: false, reason: "invalid" };

  try {
    const inviteDoc = await adminDb
      .collection("groupInvites")
      .doc(normalised)
      .get();

    if (!inviteDoc.exists) return { valid: false, reason: "invalid" };

    const invite = inviteDoc.data() as any;

    if (invite.active === false) return { valid: false, reason: "invalid" };

    if (invite.expiresAt && invite.expiresAt.toMillis() <= Date.now()) {
      return { valid: false, reason: "expired" };
    }

    if (invite.maxUses != null && (invite.usageCount || 0) >= invite.maxUses) {
      return { valid: false, reason: "exhausted" };
    }

    // groupName/groupLogo/groupSlug are denormalised onto the invite, but codes
    // created before that fall back to the group doc rather than showing blanks.
    let { groupName, groupLogo, groupSlug } = invite;

    if (!groupName || !groupSlug) {
      const groupDoc = await adminDb
        .collection("groups")
        .doc(String(invite.groupId))
        .get();

      if (!groupDoc.exists) return { valid: false, reason: "invalid" };

      const group = groupDoc.data() as any;
      groupName = groupName || group.name || "a private club";
      groupLogo = groupLogo || group.logoUrl || null;
      groupSlug = groupSlug || group.slug || null;
    }

    return {
      valid: true,
      code: normalised,
      groupId: String(invite.groupId),
      groupName,
      groupLogo: groupLogo || null,
      groupSlug: groupSlug || null,
      role: invite.role || "member",
    };
  } catch (error) {
    console.error("❌ [Admin] Error reading invite:", error);
    return { valid: false, reason: "invalid" };
  }
}

/**
 * One player out of a club's squad for a season.
 *
 * The `players` collection this used to be read from does not cover the
 * squads — the nightly job writes them to `teamSquads/{clubId}/season/{season}`
 * as `activeSquad` / `seasonSquad` arrays — which is why every player page
 * titled itself "Player Not Found".
 *
 * `seasonSquad` is the fallback rather than the primary because it accumulates:
 * it keeps players who have since left the club, and their pages still carry a
 * season of ratings, so they must stay resolvable by name.
 *
 * cache()d — generateMetadata and the page body both resolve the same player
 * within one render.
 */
export const getSquadPlayerServer = cache(
  async (
    clubId: string | number | null | undefined,
    season: string,
    playerId: string,
  ) => {
    if (!clubId) return null;

    try {
      const squadDoc = await adminDb
        .collection("teamSquads")
        .doc(String(clubId))
        .collection("season")
        .doc(String(season))
        .get();

      if (!squadDoc.exists) return null;

      const data = squadDoc.data();
      const find = (list: unknown) =>
        Array.isArray(list)
          ? list.find((p: any) => String(p?.id) === String(playerId))
          : undefined;

      return find(data?.activeSquad) ?? find(data?.seasonSquad) ?? null;
    } catch (error) {
      console.error("❌ Error resolving squad player:", error);
      return null;
    }
  },
);

/**
 * The slug of the club the fan calls home — the header logo's destination.
 *
 * Resolved on the server rather than read from Redux, because the header
 * renders above the club layout that populates the store: subscribing it to
 * Redux made it a listener for a dispatch that happens during another
 * component's render (see GroupClientInitializer). This also means the logo
 * points at the right club in the very first HTML, before hydration.
 *
 * cache()d, and built on the already-cache()d getUserData, so the root layout
 * and the page it wraps share one read.
 */
export const getUserHomeSlugServer = cache(async (userId: string) => {
  try {
    const userData = await getUserData(userId);
    const groupId = userData?.activeGroup;
    if (!groupId) return null;

    const groupDoc = await adminDb.collection("groups").doc(groupId).get();
    return groupDoc.exists ? (groupDoc.data()?.slug ?? null) : null;
  } catch (error) {
    console.error("❌ Error resolving home slug:", error);
    return null;
  }
});

export const getUserData = cache(async (userId: string) => {
  const userDoc = await adminDb.collection("users").doc(userId).get();
  if (!userDoc.exists) return null;

  const rawData = userDoc.data();
  // Return plain object to avoid serialization errors with Firestore Timestamps
  return JSON.parse(
    JSON.stringify({
      ...rawData,
      lastLogin: rawData?.lastLogin?.toMillis() || null,
      createdAt: rawData?.createdAt?.toMillis() || null,
    }),
  );
});

/**
 * id → name for everyone in a club's season squad. The fan verdict uses it to
 * name a rated player who is missing from the stored team sheet.
 * cache()d: the page and its metadata both build the verdict.
 */
export const getSeasonSquadNamesServer = cache(
  async (
    clubId: string | number | null | undefined,
    season: string,
  ): Promise<Record<string, string>> => {
    if (!clubId) return {};
    try {
      const squadDoc = await adminDb
        .collection("teamSquads")
        .doc(String(clubId))
        .collection("season")
        .doc(String(season))
        .get();
      const data = squadDoc.data() ?? {};
      const names: Record<string, string> = {};
      for (const list of [data.seasonSquad, data.activeSquad]) {
        if (!Array.isArray(list)) continue;
        for (const p of list) if (p?.id && p?.name) names[String(p.id)] = p.name;
      }
      return names;
    } catch (error) {
      console.error("❌ Error reading season squad names:", error);
      return {};
    }
  },
);

/**
 * The two group docs the full-time story is told from: the live per-player
 * fan reactions and the mood curve. Read on the server so a finished match's
 * story is in the HTML instead of a loading skeleton. Both are group-readable
 * aggregates with nothing personal in them.
 */
export async function getFullTimeStoryServer(
  groupId: string,
  matchId: string,
  season: string,
): Promise<{ liveStats: Record<string, any>; moods: Record<string, any> | null }> {
  try {
    const base = adminDb
      .collection("groups")
      .doc(String(groupId))
      .collection("seasons")
      .doc(String(season));
    const [stats, moods] = await Promise.all([
      base.collection("livePlayerStats").doc(String(matchId)).get(),
      base.collection("fixtureMoods").doc(String(matchId)).get(),
    ]);
    // Plain JSON: Timestamps can't cross into a client component.
    const plain = (value: unknown) =>
      JSON.parse(
        JSON.stringify(value ?? null, (_k, v) =>
          typeof v?.toMillis === "function" ? v.toMillis() : v,
        ),
      );
    return {
      liveStats: stats.exists ? plain(stats.data()) : {},
      moods: moods.exists ? plain(moods.data()) : null,
    };
  } catch (error) {
    console.error("❌ Error reading full-time story:", error);
    return { liveStats: {}, moods: null };
  }
}

/**
 * Every manager rating a club's fans have given this season:
 * coachId → matchId → {totalRating, totalSubmits}.
 *
 * Read from the per-player history (`players/coach_<id>/matches`), which the
 * rating write keeps alongside the per-match docs. The coach docs themselves
 * may not exist (only their subcollection does), so listDocuments() rather
 * than a query: it returns those missing parents too.
 */
async function loadManagerRatings(groupId: string, season: string) {
  return loadRatingHistory(groupId, season, (id) => id.startsWith("coach_"));
}

/** Per-match rating totals for every rated id that passes `keep`. */
async function loadRatingHistory(
  groupId: string,
  season: string,
  keep: (id: string) => boolean,
) {
  const out: Record<string, Record<string, { totalRating: number; totalSubmits: number }>> = {};
  const playersRef = adminDb
    .collection("groups")
    .doc(String(groupId))
    .collection("seasons")
    .doc(String(season))
    .collection("players");
  const refs = (await playersRef.listDocuments()).filter((r) => keep(r.id));
  await Promise.all(
    refs.map(async (ref) => {
      const snap = await ref.collection("matches").get();
      const perMatch: Record<string, { totalRating: number; totalSubmits: number }> = {};
      for (const d of snap.docs) {
        const data = d.data();
        perMatch[d.id] = {
          totalRating: Number(data.totalRating) || 0,
          totalSubmits: Number(data.totalSubmits) || 0,
        };
      }
      out[ref.id] = perMatch;
    }),
  );
  return out;
}

/**
 * The manager approval page's data: each manager's season, built from their
 * ratings and the club's fixtures.
 *
 * Cached for ten minutes as the finished, slim result: the fixture docs it
 * reads embed lineups and events, and none of that needs re-reading per view.
 * Never throws; an empty list renders the page's empty state.
 */
export const getManagerSeasonsServer = cache(
  (groupId: string, clubId: string, season: string) =>
    unstable_cache(
      async (): Promise<ManagerSeason[]> => {
        try {
          const [ratings, fixtures] = await Promise.all([
            loadManagerRatings(groupId, season),
            getFixturesByClubServer(clubId, season),
          ]);
          return buildManagerSeasons({ ratings, fixtures, clubId });
        } catch (error) {
          console.error("❌ Manager seasons read failed:", error);
          return [];
        }
      },
      ["manager-seasons", String(groupId), String(clubId), String(season)],
      { revalidate: 600 },
    )(),
);

/**
 * Fan Player of the Month for each month of the season, newest first. Cached
 * for an hour: it reads every player's rating history.
 */
export const getMonthlyAwardsServer = cache(
  (groupId: string, clubId: string, season: string) =>
    unstable_cache(
      async (): Promise<MonthAward[]> => {
        try {
          const [ratings, fixtures, names] = await Promise.all([
            loadRatingHistory(groupId, season, (id) => !id.startsWith("coach_")),
            getClubFixtureSummariesServer(clubId, season),
            getSeasonSquadNamesServer(clubId, season),
          ]);
          return buildMonthlyAwards({ ratings, fixtures, names });
        } catch (error) {
          console.error("❌ Monthly awards read failed:", error);
          return [];
        }
      },
      ["monthly-awards", String(groupId), String(clubId), String(season)],
      { revalidate: 3600 },
    )(),
);

/** Firestore Timestamps to millis, so a doc can cross to a client component. */
const plain = (data: Record<string, any> | undefined) =>
  Object.fromEntries(
    Object.entries(data ?? {}).map(([k, v]) => [
      k,
      typeof (v as any)?.toMillis === "function" ? (v as any).toMillis() : v,
    ]),
  );

/**
 * A club's squad doc for a season, as the client's squad slice stores it, so
 * pages can seed it into the store during the server render. Null when there
 * is none.
 */
export const getSeasonSquadServer = cache(
  async (clubId: string | number | null | undefined, season: string) => {
    if (!clubId) return null;
    try {
      const snap = await adminDb
        .collection("teamSquads")
        .doc(String(clubId))
        .collection("season")
        .doc(String(season))
        .get();
      if (!snap.exists) return null;
      const data = plain(snap.data());
      // The client thunk stores lastUpdated as an ISO string.
      if (typeof data.lastUpdated === "number") {
        data.lastUpdated = new Date(data.lastUpdated).toISOString();
      }
      return data;
    } catch (error) {
      console.error("❌ Season squad read failed:", error);
      return null;
    }
  },
);

/**
 * Every player's season totals for a group: playerId → season doc
 * (`totalRating`, `totalSubmits`, ...). The same docs the client's season
 * ratings fetch reads, shaped the same way, so they can seed the store.
 * Cached for a minute: about 26 docs, wanted by every club home visit.
 */
export const getSeasonPlayerRatingsServer = cache(
  async (groupId: string, season: string): Promise<Record<string, any>> => {
    try {
      return await unstable_cache(
        async () => {
          const snap = await adminDb
            .collection("groups")
            .doc(String(groupId))
            .collection("seasons")
            .doc(String(season))
            .collection("players")
            .get();
          const out: Record<string, any> = {};
          for (const d of snap.docs) out[d.id] = { ...plain(d.data()), id: d.id };
          return out;
        },
        ["season-player-ratings", String(groupId), String(season)],
        { revalidate: 60 },
      )();
    } catch (error) {
      console.error("❌ Season player ratings read failed:", error);
      return {};
    }
  },
);

/** One player's per-match totals this season: matchId → {totalRating, totalSubmits}. */
export const getPlayerMatchRatingsServer = cache(
  async (groupId: string, season: string, playerId: string) => {
    const out: Record<string, { totalRating: number; totalSubmits: number }> = {};
    try {
      const snap = await adminDb
        .collection("groups")
        .doc(String(groupId))
        .collection("seasons")
        .doc(String(season))
        .collection("players")
        .doc(String(playerId))
        .collection("matches")
        .get();
      for (const d of snap.docs) {
        const data = d.data();
        out[d.id] = {
          totalRating: Number(data.totalRating) || 0,
          totalSubmits: Number(data.totalSubmits) || 0,
        };
      }
    } catch (error) {
      console.error("❌ Player match ratings read failed:", error);
    }
    return out;
  },
);

/**
 * A club's fixtures for a season, slimmed to what a results list needs (no
 * lineups, events or stats). Cached for ten minutes: a full fixture doc is
 * large, and a player page only needs the opponent and the score.
 */
export const getClubFixtureSummariesServer = cache(
  (clubId: string | number, season: string) =>
    unstable_cache(
      async () => {
        const fixtures = await getFixturesByClubServer(String(clubId), season);
        return fixtures.map((f: any) => ({
          id: String(f.id),
          timestamp: Number(f.timestamp ?? f.fixture?.timestamp) || 0,
          fixture: {
            timestamp: Number(f.fixture?.timestamp ?? f.timestamp) || 0,
            status: { short: f.fixture?.status?.short ?? f.status ?? "" },
          },
          teams: {
            home: { id: f.teams?.home?.id, name: f.teams?.home?.name ?? "" },
            away: { id: f.teams?.away?.id, name: f.teams?.away?.name ?? "" },
          },
          goals: { home: f.goals?.home ?? null, away: f.goals?.away ?? null },
        }));
      },
      ["club-fixture-summaries", String(clubId), String(season)],
      { revalidate: 600 },
    )(),
);

/** A fan's own per-match docs for a season at one club: matchId → doc. */
export const getUserSeasonMatchDocsServer = cache(
  async (uid: string, groupId: string, season: string) => {
    const out: Record<string, any> = {};
    try {
      const snap = await adminDb
        .collection("users")
        .doc(uid)
        .collection("groups")
        .doc(String(groupId))
        .collection("seasons")
        .doc(String(season))
        .collection("matches")
        .get();
      for (const d of snap.docs) out[d.id] = plain(d.data());
    } catch (error) {
      console.error("❌ User season matches read failed:", error);
    }
    return out;
  },
);

/**
 * The live season settings from `config/season`: today, just when Season
 * Wrapped opens. Written by scripts/season-rollover.mjs (or by hand in the
 * console to move the date). Cached for ten minutes; a missing doc or a bad
 * value falls back to the constant in src/lib/config/wrapped.ts.
 */
export const getSeasonConfigServer = cache(() =>
  unstable_cache(
    async () => {
      try {
        const snap = await adminDb.doc("config/season").get();
        const lock = snap.data()?.seasonPicksLockAt;
        return {
          wrappedOpensAt: resolveWrappedOpensAt(snap.data()?.wrappedOpensAt),
          // Millis, or null when season predictions aren't open this season.
          seasonPicksLockAt: typeof lock?.toMillis === "function" ? (lock.toMillis() as number) : null,
          current: snap.data()?.current ? String(snap.data()?.current) : null,
        };
      } catch (error) {
        console.error("❌ Season config read failed:", error);
        return { wrappedOpensAt: resolveWrappedOpensAt(null), seasonPicksLockAt: null, current: null };
      }
    },
    // The fallback is in the key, so changing the constant takes effect at
    // once instead of after a stale cached copy expires.
    ["season-config", "v2", WRAPPED_OPENS_AT],
    { revalidate: 600 },
  )(),
);

/**
 * A club's transfer polls, newest first: open ones and those closed in the
 * last 60 days. Cached for a minute; the vote card listens to its own poll
 * live, so the cached totals only need to be close. Never throws.
 */
export const getTransferPollsServer = cache((groupId: string) =>
  unstable_cache(
    async (): Promise<TransferPoll[]> => {
      try {
        const since = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);
        const snap = await adminDb
          .collection("groups")
          .doc(String(groupId))
          .collection("polls")
          .where("createdAt", ">=", since)
          .orderBy("createdAt", "desc")
          .limit(30)
          .get();
        return sortPolls(snap.docs.map((doc) => toTransferPoll(groupId, doc.id, doc.data())));
      } catch (error) {
        console.error("❌ Transfer polls read failed:", error);
        return [];
      }
    },
    ["transfer-polls", String(groupId)],
    { revalidate: 60 },
  )(),
);

function toTransferPoll(groupId: string, id: string, data: Record<string, any>): TransferPoll {
  const millis = (v: any) => (typeof v?.toMillis === "function" ? v.toMillis() : Number(v) || 0);
  return {
    id,
    groupId: String(groupId),
    kind: data.kind,
    playerId: data.playerId ?? null,
    playerName: String(data.playerName ?? ""),
    date: String(data.date ?? ""),
    fee: data.fee ?? null,
    otherClub: {
      id: data.otherClub?.id ?? null,
      name: data.otherClub?.name ?? null,
      logo: data.otherClub?.logo ?? null,
    },
    source: data.source === "admin" ? "admin" : "feed",
    totalVotes: Number(data.totalVotes) || 0,
    scoreSum: Number(data.scoreSum) || 0,
    tally: data.tally ?? {},
    closed: data.closed === true,
    createdAt: millis(data.createdAt),
    closesAt: millis(data.closesAt),
  };
}

/**
 * A club's season-prediction crowd totals and, once the season is over, the
 * real answers. Cached for a minute. Never throws.
 */
export const getSeasonPicksServer = cache((groupId: string, season: string) =>
  unstable_cache(
    async (): Promise<{ totals: SeasonPicksTotals; result: SeasonPicksResult | null }> => {
      try {
        const base = adminDb.collection("groups").doc(String(groupId)).collection("seasons").doc(String(season));
        const [totalsSnap, resultSnap] = await Promise.all([
          base.collection("seasonPicksTotals").doc("current").get(),
          base.collection("seasonPicksResult").doc("current").get(),
        ]);
        const t = totalsSnap.data() ?? {};
        const r = resultSnap.data();
        return {
          totals: {
            total: Number(t.total) || 0,
            position: t.position ?? {},
            topScorer: t.topScorer ?? {},
            playerOfSeason: t.playerOfSeason ?? {},
          },
          result: r
            ? {
                position: Number.isInteger(r.position) ? r.position : null,
                topScorers: Array.isArray(r.topScorers) ? r.topScorers.map(String) : [],
                playerOfSeason: r.playerOfSeason ? String(r.playerOfSeason) : null,
              }
            : null,
        };
      } catch (error) {
        console.error("❌ Season picks read failed:", error);
        return { totals: EMPTY_TOTALS, result: null };
      }
    },
    ["season-picks", String(groupId), String(season)],
    { revalidate: 60 },
  )(),
);

/**
 * The club's fixtures trimmed by slimFixtures: the club pages' server render,
 * and /api/club-fixtures for the browser. Cached for a minute; a match page
 * follows its own fixture live.
 */
export const getClubHomeFixturesServer = cache((clubId: string, season: string) =>
  unstable_cache(
    async () => slimFixtures(await getFixturesByClubServer(String(clubId), String(season))),
    ["club-home-fixtures", String(clubId), String(season)],
    { revalidate: 60 },
  )(),
);

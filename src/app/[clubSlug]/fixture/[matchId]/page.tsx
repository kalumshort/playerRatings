import Link from "next/link";
import { Box } from "@mui/material";
import { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import {
  getFixtureByIdServer,
  getFullTimeStoryServer,
  getGroupBySlugServer,
  getClubDirectoryServer,
  getMatchPlayerRatingsServer,
  getMatchPredictionsServer,
  getSeasonSquadNamesServer,
  isGroupMemberServer,
} from "@/lib/firebase/firebase-admin-queries";
import FanVerdictTable from "@/components/seo/FanVerdictTable";
import { buildFanVerdict, verdictSentence } from "@/lib/seo/fanVerdict";
import { isFinished } from "@/lib/utils/football-logic";
import FixtureClientWrapper from "@/components/client/Fixture/FixtureClientWrapper";
import { getUserIdFromSession } from "@/lib/auth-server";
import PrivateGroupPlaceholder from "@/components/ui/PrivateGroupPlaceholder";
import {
  archivedClubSeason,
  isArchivedSeason,
  resolveSeason,
  CURRENT_SEASON,
} from "@/lib/config/season";
import JsonLd from "@/components/seo/JsonLd";
import { breadcrumbJsonLd, sportsEventJsonLd } from "@/lib/seo/jsonLd";
import { fixtureDescription, fixtureTitle } from "@/lib/seo/fixtureMeta";

// generateMetadata and the page both need the fixture and, for a finished
// match, the verdict. cache() makes that one read each per request.
const fixtureFor = cache(getFixtureByIdServer);
const ratingsFor = cache(getMatchPlayerRatingsServer);

/** The club's fan verdict, for a finished match the group can show. */
const verdictFor = cache(async (group: any, fixture: any, matchId: string, season: string) => {
  if (!isFinished(fixture) || !group?.groupClubId) return null;
  const [ratings, squadNames] = await Promise.all([
    ratingsFor(group.id, matchId, season),
    getSeasonSquadNamesServer(group.groupClubId, season),
  ]);
  return buildFanVerdict({
    fixture,
    clubId: group.groupClubId,
    players: ratings?.players,
    motm: ratings?.motm as any,
    squadNames,
  });
});

interface PageProps {
  params: Promise<{ clubSlug: string; matchId: string }>;
  searchParams: Promise<{ season?: string }>;
}

export async function generateMetadata({
  params,
  searchParams,
}: PageProps): Promise<Metadata> {
  const { clubSlug, matchId } = await params;
  // getGroupBySlugServer is cache()d, so this shares the page's own lookup.
  const group = await getGroupBySlugServer(clubSlug);
  const season = resolveSeason(
    (await searchParams).season,
    archivedClubSeason(group),
  );

  try {
    const fixture = await fixtureFor(matchId, season);
    if (!fixture) return { title: "Match Not Found" };

    const { home, away } = fixture.teams;
    // `groupName` mirrors the fallback in [clubSlug]/page.tsx — a few older
    // club docs predate the `name` field. The last resort is the home side
    // rather than the slug: a slug is lowercase and hyphenated, and would read
    // as "manchester-united Fan Ratings".
    const clubName = group?.name || group?.groupName || home.name;
    const canonical = `https://11votes.com/${clubSlug}/fixture/${matchId}`;

    // A public club's finished match leads its description with the actual
    // verdict ("Arsenal fans voted Saka Man of the Match (42%)..."): a
    // snippet nobody else can show. Private clubs keep the generic line, since
    // metadata is served to anyone who asks.
    const verdict =
      group?.isPublic === true
        ? await verdictFor(group, fixture, matchId, season)
        : null;
    const lead = verdict ? verdictSentence(verdict, clubName) : null;

    return {
      // `absolute` opts out of the layout's "%s | 11Votes" template. The title
      // already names the club and runs close to the truncation limit, and
      // Google appends the site name itself from the homepage's WebSite
      // JSON-LD — so the suffix costs ten characters and buys nothing here.
      title: { absolute: fixtureTitle({ fixture, clubName }) },
      description: fixtureDescription({ fixture, clubName, lead }),
      openGraph: {
        // Per-club, so a link shared out of the Chelsea hub resolves back to
        // the Chelsea hub rather than collapsing into one shared card. The
        // image comes from opengraph-image.tsx alongside this page.
        url: canonical,
      },
      // Self-referential, and deliberately so. The same fixture under two club
      // slugs is NOT duplicate content: predictions and ratings are fetched per
      // group (getMatchPredictionsServer(group.id, ...)), so each club's page
      // shows its own fans' consensus. What makes that claim credible to a
      // crawler is the per-club title and description above — see fixtureMeta.
      alternates: {
        canonical,
      },
      // Archived seasons aren't in the sitemap and must not compete
      // with the canonical current-season URLs.
      ...(isArchivedSeason(season) && {
        robots: { index: false, follow: true },
      }),
    };
  } catch (error) {
    console.error("[Metadata Error]:", error);
    return { title: "Error Loading Match" };
  }
}

export default async function FixturePage({
  params,
  searchParams,
}: PageProps) {
  const { clubSlug, matchId } = await params;

  // 1. Resolve Group & User Identity
  const [group, userId] = await Promise.all([
    getGroupBySlugServer(clubSlug),
    getUserIdFromSession(),
  ]);

  if (!group) {
    console.error(`[NOT_FOUND]: Group not found for slug "${clubSlug}"`);
    notFound();
  }

  // Resolved after the group: an archived club falls back to its last active
  // season, so a bare fixture link still finds the match.
  const season = resolveSeason(
    (await searchParams).season,
    archivedClubSeason(group),
  );

  // 2. Security Check
  const isPublic = group.isPublic === true;
  const isAuthorized =
    isPublic || (userId ? await isGroupMemberServer(group.id, userId) : false);

  if (!isAuthorized) {
    console.warn(
      `[AUTH_DENIED]: User ${userId} unauthorized for group ${group.id}`,
    );
    return <PrivateGroupPlaceholder name={group.name} />;
  }

  // 3. Parallel Data Fetching
  const [fixture, predictions, ratingsData] = await Promise.all([
    fixtureFor(matchId, season),
    getMatchPredictionsServer(group.id, matchId, season),
    ratingsFor(group.id, matchId, season),
  ]);

  if (!fixture) {
    console.error(
      `[NOT_FOUND]: Fixture data missing for matchId "${matchId}" in year ${season}`,
    );
    notFound();
  }

  // Finished matches: the verdict table and the full-time story, both read
  // here so they're in the HTML rather than fetched after hydration.
  const finished = isFinished(fixture);
  const [verdict, fullTimeStory] = finished
    ? await Promise.all([
        verdictFor(group, fixture, matchId, season),
        getFullTimeStoryServer(group.id, matchId, season),
      ])
    : [null, null];
  const clubName = group.name || group.groupName || fixture.teams.home.name;

  // Both clubs on 11Votes: link to the side-by-side page (current season only,
  // public hubs only, where the other side's numbers are public too).
  let otherSide: { name: string } | null = null;
  if (isPublic && season === CURRENT_SEASON) {
    const directory = await getClubDirectoryServer();
    const ids = new Set(directory.clubs.map((c) => String(c.teamId)));
    const ownId = String(group.groupClubId ?? group.id);
    const homeId = String(fixture.teams.home.id);
    const awayId = String(fixture.teams.away.id);
    if (ids.has(homeId) && ids.has(awayId) && (ownId === homeId || ownId === awayId)) {
      otherSide = { name: ownId === homeId ? fixture.teams.away.name : fixture.teams.home.name };
    }
  }

  return (
    <>
      <JsonLd
        data={[
          sportsEventJsonLd({
            homeName: fixture.teams.home.name,
            awayName: fixture.teams.away.name,
            homeLogo: fixture.teams.home.logo,
            awayLogo: fixture.teams.away.logo,
            startDate: fixture.fixture?.date,
            status: fixture.fixture?.status?.short,
            venue: fixture.fixture?.venue?.name,
            url: `/${clubSlug}/fixture/${matchId}`,
            matchId,
            competition: fixture.league?.name,
            round: fixture.league?.round,
            season,
            image: `/${clubSlug}/fixture/${matchId}/opengraph-image`,
          }),
          breadcrumbJsonLd([
            { name: "Home", path: "" },
            { name: group.name, path: `/${clubSlug}` },
            {
              name: `${fixture.teams.home.name} v ${fixture.teams.away.name}`,
              path: `/${clubSlug}/fixture/${matchId}`,
            },
          ]),
        ]}
      />
      <FixtureClientWrapper
        initialFixture={fixture}
        initialPredictions={predictions}
        initialRatings={ratingsData}
        initialFullTimeStory={fullTimeStory}
        group={group}
        matchId={matchId}
        currentYear={season}
      />
      {verdict && (
        <FanVerdictTable
          verdict={verdict}
          clubName={clubName}
          clubSlug={clubSlug}
          matchup={`${fixture.teams.home.name} v ${fixture.teams.away.name}`}
        />
      )}
      {otherSide && (
        <Box sx={{ maxWidth: 900, mx: "auto", px: 2, pb: 4, textAlign: "center" }}>
          <Link href={`/match/${matchId}`} style={{ color: "inherit", fontWeight: 700 }}>
            How did {otherSide.name} fans call it? See both sides →
          </Link>
        </Box>
      )}
    </>
  );
}

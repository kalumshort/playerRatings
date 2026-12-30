import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getUserIdFromSession } from "@/lib/auth-server";
import SeasonOverview from "@/components/client/Schedule/SeasonOverview";
import ScheduleView from "@/components/client/Schedule/ScheduleView";
import {
  getClubHomeFixturesServer,
  getGroupBySlugServer,
  isGroupMemberServer,
} from "@/lib/firebase/firebase-admin-queries";
import { getPlayed, summariseSeason } from "@/lib/utils/football-logic";
import PrivateGroupPlaceholder from "@/components/ui/PrivateGroupPlaceholder";
import { Box } from "@mui/material";
import {
  archivedClubSeason,
  CURRENT_SEASON,
  isArchivedSeason,
  resolveSeason,
} from "@/lib/config/season";
import CalendarSubscribe from "@/components/client/Schedule/CalendarSubscribe";

interface PageProps {
  params: Promise<{ clubSlug: string }>;
  searchParams: Promise<{ season?: string }>;
}

/**
 * This route had no metadata at all, so it rendered with no <title>.
 *
 * The canonical deliberately drops `?season=`: the bare URL is the current
 * season, and archived seasons are noindexed rather than pointed at it, since
 * they show genuinely different fixtures.
 */
export async function generateMetadata({
  params,
  searchParams,
}: PageProps): Promise<Metadata> {
  const { clubSlug } = await params;
  // getGroupBySlugServer is cache()d, so this shares the page's own lookup.
  const group = await getGroupBySlugServer(clubSlug);
  if (!group) return { title: "Club Not Found" };

  const season = resolveSeason(
    (await searchParams).season,
    archivedClubSeason(group),
  );

  return {
    title: `${group.name} Fixtures & Results`,
    description: `Every ${group.name} fixture and result this season — league, cups and Europe — with fan ratings for each match.`,
    alternates: { canonical: `https://11votes.com/${clubSlug}/schedule` },
    ...(isArchivedSeason(season) && {
      robots: { index: false, follow: true },
    }),
  };
}

export default async function SchedulePage({
  params,
  searchParams,
}: PageProps) {
  // 1. Await params (Required in Next.js 15)
  const { clubSlug } = await params;
  const { season: seasonParam } = await searchParams;

  // 2. FETCH GROUP FIRST
  const group = await getGroupBySlugServer(clubSlug);
  if (!group) notFound();

  // 3. CHECK VISIBILITY (Server-Side Gatekeeping)
  // `!== true`, matching the club home: a group doc without the field is
  // private, not open. The old check read `group.members`, a field no group
  // doc has, so every member of a private club was shown the placeholder.
  if (group.isPublic !== true) {
    const userId = await getUserIdFromSession(); // Rely on cookies, not useAuth
    const isMember = userId
      ? await isGroupMemberServer(group.id, userId)
      : false;

    if (!isMember) {
      return <PrivateGroupPlaceholder name={group.name} />;
    }
  }

  // 4. DATA FETCHING (Only happens if authorized)
  // Allowlisted before it reaches a Firestore path. An archived club falls back
  // to its last active season, so a bare /schedule shows real fixtures rather
  // than an empty current season.
  const season = resolveSeason(seasonParam, archivedClubSeason(group));
  const clubId = group.groupClubId;
  const fixtures = await getClubHomeFixturesServer(String(clubId), season);

  // 5. DATA PROCESSING
  const summary = summariseSeason(fixtures, clubId);
  const played = getPlayed(fixtures, clubId);

  return (
    <Box
      component="main"
      sx={{
        // The page scrolls normally now. This used to be a bounded dvh column
        // wrapping an inner-scrolling panel with the scrollbar hidden, which
        // left the list with no scroll affordance and a nested scroll region
        // that fought the browser on both mobile and desktop.
        maxWidth: 1200,
        mx: "auto",
        px: { xs: 1, md: 3 },
        pt: 2,
        pb: 8,
      }}
    >
      <SeasonOverview summary={summary} played={played} season={season} />
      <ScheduleView
        initialFixtures={fixtures}
        season={season}
        clubId={clubId}
      />
      {/* The feed only serves public clubs, and only the current season. */}
      {group.isPublic === true && season === CURRENT_SEASON && (
        <CalendarSubscribe clubSlug={clubSlug} clubName={group.name} />
      )}
    </Box>
  );
}

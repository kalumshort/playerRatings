import { Box, Button, Container, Paper, Stack, Typography } from "@mui/material";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import {
  getClubFixtureSummariesServer,
  getGroupBySlugServer,
  getSeasonConfigServer,
  getManagerSeasonsServer,
  getSeasonPlayerRatingsServer,
  getSeasonSquadServer,
  getUserSeasonMatchDocsServer,
  isGroupMemberServer,
} from "@/lib/firebase/firebase-admin-queries";
import { getClubFanCount, getUserProgress } from "@/lib/gamification/progressQueries";
import { levelFromXp } from "@/lib/gamification/xpConfig";
import { getUserIdFromSession } from "@/lib/auth-server";
import { isSiteAdmin } from "@/lib/admin/isSiteAdmin";
import { formatSeason } from "@/lib/config/season";
import { WRAPPED_SEASON, isWrappedOpen, wrappedOpensLabel } from "@/lib/config/wrapped";
import { buildSeasonTable, squadIndex } from "@/lib/seo/playerSeason";
import { POTS_MIN_VOTES, clubWrapped, personalWrapped } from "@/lib/wrapped/wrapped";
import PrivateGroupPlaceholder from "@/components/ui/PrivateGroupPlaceholder";
import WrappedPersonalCard from "@/components/client/Wrapped/WrappedPersonalCard";
import WrappedSignIn from "@/components/client/Wrapped/WrappedSignIn";

interface PageProps {
  params: Promise<{ clubSlug: string }>;
  searchParams: Promise<{ preview?: string }>;
}

/** Open to everyone from the final day; before that, admins with ?preview=1. */
async function canShow(opensAt: string, preview?: string) {
  if (isWrappedOpen(opensAt)) return true;
  return preview === "1" && isSiteAdmin(await getUserIdFromSession());
}

/** The club's season: Player of the Season, the manager, how many took part. */
async function loadClub(group: any) {
  const season = WRAPPED_SEASON;
  const clubId = String(group.groupClubId ?? group.id);
  const [squad, ratings, managers, fans] = await Promise.all([
    getSeasonSquadServer(clubId, season),
    getSeasonPlayerRatingsServer(group.id, season),
    getManagerSeasonsServer(group.id, clubId, season),
    getClubFanCount(group.id, season),
  ]);
  return {
    clubId,
    squad,
    club: clubWrapped({ rows: buildSeasonTable({ ratings, squad }), manager: managers[0], fans }),
  };
}

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const { clubSlug } = await params;
  const group = await getGroupBySlugServer(clubSlug);
  if (!group) return { title: "Club Not Found" };
  const label = formatSeason(WRAPPED_SEASON);
  const open = isWrappedOpen((await getSeasonConfigServer()).wrappedOpensAt);
  const pots =
    open && group.isPublic === true ? (await loadClub(group)).club.playerOfSeason : null;
  return {
    title: `${group.name} Season Wrapped ${label}`,
    description: pots
      ? `${group.name} fans' Player of the Season ${label}: ${pots.name}, rated ${pots.average.toFixed(1)} over ${pots.votes} votes. See your own season too.`
      : `${group.name} fans' ${label} season in numbers: Player of the Season, the manager's rating, and your own season.`,
    alternates: { canonical: `https://11votes.com/${clubSlug}/wrapped` },
    // Indexed once it's open; a teaser page isn't worth a result.
    ...(!open && { robots: { index: false, follow: true } }),
    ...((await searchParams).preview && { robots: { index: false, follow: false } }),
  };
}

/**
 * Season Wrapped: the club's season and, for a signed-in member, their own.
 */
export default async function WrappedPage({ params, searchParams }: PageProps) {
  const { clubSlug } = await params;
  const { preview } = await searchParams;
  const group = await getGroupBySlugServer(clubSlug);
  if (!group) notFound();

  const uid = await getUserIdFromSession();
  const member = uid ? await isGroupMemberServer(group.id, uid) : false;
  if (group.isPublic !== true && !member) {
    return <PrivateGroupPlaceholder name={group.name} />;
  }

  const label = formatSeason(WRAPPED_SEASON);
  const clubName = group.name || group.groupName || "";

  const { wrappedOpensAt } = await getSeasonConfigServer();
  if (!(await canShow(wrappedOpensAt, preview))) {
    return (
      <Container maxWidth="sm" sx={{ py: { xs: 4, md: 8 }, textAlign: "center" }}>
        <Typography variant="overline" sx={{ color: "primary.main" }}>
          Season Wrapped
        </Typography>
        <Typography variant="h4" component="h1" sx={{ fontWeight: 800, mb: 1.5 }}>
          Your {label} Wrapped opens on {wrappedOpensLabel(wrappedOpensAt)}
        </Typography>
        <Typography color="text.secondary" sx={{ mb: 3 }}>
          On the final day: {clubName} fans&apos; Player of the Season, the
          manager&apos;s rating, and your own season in numbers. Every match you
          take part in until then counts.
        </Typography>
        {/* A plain href, not component={Link}: this is a server component, and
            a function can't cross into the client Button as a prop. */}
        <Button href={`/${clubSlug}`} variant="contained" disableElevation>
          Go to the next match
        </Button>
      </Container>
    );
  }

  const { clubId, squad, club } = await loadClub(group);

  let personal = null;
  let levelName = "";
  if (uid && member) {
    const [progress, matchDocs, fixtures] = await Promise.all([
      getUserProgress(uid, group.id, WRAPPED_SEASON),
      getUserSeasonMatchDocsServer(uid, group.id, WRAPPED_SEASON),
      getClubFixtureSummariesServer(clubId, WRAPPED_SEASON),
    ]);
    const names = Object.fromEntries(
      Object.entries(squadIndex(squad)).map(([id, p]) => [id, p.name]),
    );
    personal = personalWrapped({ matchDocs, progress, fixtures, names });
    levelName = levelFromXp(progress.totalXp).name;
  }

  return (
    <Container maxWidth="md" sx={{ py: { xs: 3, md: 5 } }}>
      <Typography variant="overline" sx={{ color: "primary.main" }}>
        Season Wrapped {label}
      </Typography>
      <Typography variant="h4" component="h1" sx={{ fontWeight: 800, mb: 3 }}>
        {clubName} fans&apos; season
      </Typography>

      <Paper component="section" sx={{ p: { xs: 2, md: 3 }, mb: 4 }}>
        <Typography variant="overline" sx={{ color: "text.secondary" }}>
          Fans&apos; Player of the Season
        </Typography>
        {club.playerOfSeason ? (
          <>
            <Typography variant="h3" component="h2" sx={{ fontWeight: 800 }}>
              <Link href={`/${clubSlug}/players/${club.playerOfSeason.playerId}`} style={{ color: "inherit" }}>
                {club.playerOfSeason.name}
              </Link>
            </Typography>
            <Typography color="text.secondary">
              Rated {club.playerOfSeason.average.toFixed(1)} over {club.playerOfSeason.votes} votes.
            </Typography>
            {club.runnersUp.length > 0 && (
              <Typography variant="body2" sx={{ mt: 1.5 }}>
                Then{" "}
                {club.runnersUp
                  .map((r) => `${r.name} (${r.average.toFixed(1)})`)
                  .join(" and ")}
                .
              </Typography>
            )}
          </>
        ) : (
          <Typography color="text.secondary">
            No player reached {POTS_MIN_VOTES} votes this season, so there&apos;s no award yet.
          </Typography>
        )}

        <Stack direction={{ xs: "column", sm: "row" }} spacing={3} sx={{ mt: 3 }}>
          {club.manager && (
            <Box>
              <Typography variant="overline" sx={{ color: "text.secondary" }}>
                Manager rating
              </Typography>
              <Typography sx={{ fontWeight: 800 }}>
                <Link href={`/${clubSlug}/manager`} style={{ color: "inherit" }}>
                  {club.manager.name}: {club.manager.average.toFixed(1)}
                </Link>
              </Typography>
            </Box>
          )}
          <Box>
            <Typography variant="overline" sx={{ color: "text.secondary" }}>
              Fans who took part
            </Typography>
            <Typography sx={{ fontWeight: 800 }}>{club.fans.toLocaleString()}</Typography>
          </Box>
        </Stack>
      </Paper>

      <Typography variant="h6" component="h2" sx={{ fontWeight: 800, mb: 1.5 }}>
        Your season
      </Typography>
      {personal ? (
        personal.matches > 0 ? (
          <WrappedPersonalCard data={personal} clubName={clubName} seasonLabel={label} levelName={levelName} />
        ) : (
          <Paper sx={{ p: 3, textAlign: "center" }}>
            <Typography color="text.secondary">
              You didn&apos;t take part in a match this season. Next season starts
              in August.
            </Typography>
          </Paper>
        )
      ) : uid ? (
        <Paper sx={{ p: 3, textAlign: "center" }}>
          <Typography color="text.secondary">
            Your Wrapped is with your own club. This page is {clubName}&apos;s.
          </Typography>
        </Paper>
      ) : (
        <WrappedSignIn groupId={group.id} groupName={clubName} />
      )}
    </Container>
  );
}

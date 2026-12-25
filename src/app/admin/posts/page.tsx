import { Box, Button, Container, Paper, Stack, Typography } from "@mui/material";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { adminDb } from "@/lib/firebase/admin";
import {
  getClubDirectoryServer,
  getGroupBySlugServer,
  getManagerSeasonsServer,
  getMatchPlayerRatingsServer,
  getSeasonConfigServer,
  getSeasonPlayerRatingsServer,
  getSeasonSquadNamesServer,
  getSeasonSquadServer,
} from "@/lib/firebase/firebase-admin-queries";
import { getUserIdFromSession } from "@/lib/auth-server";
import { isSiteAdmin } from "@/lib/admin/isSiteAdmin";
import { selectJoinableClubs } from "@/lib/clubDirectory";
import { CURRENT_SEASON, formatSeason } from "@/lib/config/season";
import { WRAPPED_SEASON, isWrappedOpen } from "@/lib/config/wrapped";
import { buildSeasonTable } from "@/lib/seo/playerSeason";
import { clubWrapped } from "@/lib/wrapped/wrapped";
import { buildFanVerdict, verdictSentence } from "@/lib/seo/fanVerdict";
import { managerSentence } from "@/lib/manager/approval";
import {
  managerCaption,
  previewCaption,
  resultCaption,
  wrappedCaption,
} from "@/lib/admin/captions";
import CopyCaption from "./CopyCaption";

// Checked here too, so a signed-out visitor's 404 doesn't carry a title that
// says the page exists.
export async function generateMetadata(): Promise<Metadata> {
  const admin = isSiteAdmin(await getUserIdFromSession());
  return {
    title: admin ? "Ready to post" : "Page not found",
    robots: { index: false, follow: false },
  };
}

/** Results from the last few days, previews for the next few. */
const BACK_DAYS = 4;
const AHEAD_DAYS = 3;
const FINISHED = ["FT", "AET", "PEN"];

const KICKOFF = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/London",
});

interface Post {
  key: string;
  kind: "Result" | "Preview" | "Manager" | "Wrapped";
  title: string;
  image: string;
  caption: string;
}

/**
 * "Ready to post": each club's latest share cards with a suggested caption,
 * so the social posts stop being made by hand. The images are the live OG
 * cards, so what's posted matches what a shared link previews as.
 *
 * Admins only (SITE_ADMIN_UIDS); anyone else gets a 404, not a hint that
 * the page exists.
 */
export default async function ReadyToPostPage() {
  const uid = await getUserIdFromSession();
  if (!isSiteAdmin(uid)) notFound();

  const season = CURRENT_SEASON;
  const nowSec = Math.floor(Date.now() / 1000);
  const [directory, fixturesSnap] = await Promise.all([
    getClubDirectoryServer(),
    adminDb
      .collection("fixtures")
      .doc(season)
      .collection("fixtures")
      .where("timestamp", ">=", nowSec - BACK_DAYS * 86400)
      .where("timestamp", "<=", nowSec + AHEAD_DAYS * 86400)
      .get(),
  ]);
  const fixtures = fixturesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }));
  const clubs = selectJoinableClubs(directory).sort((a, b) => a.name.localeCompare(b.name));

  // Wrapped posts from a week before it opens, so launch day's captions can
  // be drafted; the Player of the Season only once it's open.
  const { wrappedOpensAt } = await getSeasonConfigServer();
  const wrappedOpen = isWrappedOpen(wrappedOpensAt);
  const wrappedSoon = isWrappedOpen(wrappedOpensAt, Date.now() + 7 * 86400 * 1000);

  const sections = await Promise.all(
    clubs.map(async (club) => {
      const group: any = await getGroupBySlugServer(club.slug);
      if (!group || group.isPublic !== true) return null;
      const clubId = Number(group.groupClubId ?? club.teamId);
      const mine = fixtures
        .filter((f) => Number(f.teams?.home?.id) === clubId || Number(f.teams?.away?.id) === clubId)
        .sort((a, b) => a.timestamp - b.timestamp);
      const last = [...mine].reverse().find((f) => FINISHED.includes(f.fixture?.status?.short));
      const next = mine.find((f) => f.timestamp > nowSec);
      const posts: Post[] = [];

      if (last) {
        const [ratings, squadNames] = await Promise.all([
          getMatchPlayerRatingsServer(group.id, last.id, season),
          getSeasonSquadNamesServer(clubId, season),
        ]);
        const verdict = buildFanVerdict({
          fixture: last,
          clubId,
          players: ratings?.players as any,
          motm: ratings?.motm as any,
          squadNames,
        });
        const home = last.teams.home.name;
        const away = last.teams.away.name;
        posts.push({
          key: `r${last.id}`,
          kind: "Result",
          title: `${home} ${last.goals?.home ?? 0}–${last.goals?.away ?? 0} ${away}`,
          image: `/${club.slug}/fixture/${last.id}/opengraph-image`,
          caption: resultCaption({
            clubName: club.name,
            clubSlug: club.slug,
            matchId: last.id,
            home,
            away,
            score: `${last.goals?.home ?? 0}–${last.goals?.away ?? 0}`,
            lead: verdictSentence(verdict, club.name),
          }),
        });
      }

      if (next) {
        posts.push({
          key: `p${next.id}`,
          kind: "Preview",
          title: `${next.teams.home.name} v ${next.teams.away.name}`,
          image: `/${club.slug}/fixture/${next.id}/opengraph-image`,
          caption: previewCaption({
            clubSlug: club.slug,
            matchId: next.id,
            home: next.teams.home.name,
            away: next.teams.away.name,
            kickoff: KICKOFF.format(new Date(next.timestamp * 1000)),
          }),
        });
      }

      const [manager] = await getManagerSeasonsServer(group.id, String(clubId), season);
      const sentence = manager ? managerSentence(manager, club.name) : null;
      if (sentence) {
        posts.push({
          key: `m${club.slug}`,
          kind: "Manager",
          title: manager.name,
          image: `/${club.slug}/manager/opengraph-image`,
          caption: managerCaption({ clubSlug: club.slug, sentence }),
        });
      }

      if (wrappedSoon) {
        const pots = wrappedOpen
          ? clubWrapped({
              rows: buildSeasonTable({
                ratings: await getSeasonPlayerRatingsServer(group.id, WRAPPED_SEASON),
                squad: await getSeasonSquadServer(String(clubId), WRAPPED_SEASON),
              }),
              manager: null,
              fans: 0,
            }).playerOfSeason
          : null;
        posts.push({
          key: `w${club.slug}`,
          kind: "Wrapped",
          title: pots ? pots.name : "Opens on the final day",
          image: `/${club.slug}/wrapped/opengraph-image`,
          caption: wrappedCaption({
            clubName: club.name,
            clubSlug: club.slug,
            seasonLabel: formatSeason(WRAPPED_SEASON),
            playerOfSeason: pots,
          }),
        });
      }

      return posts.length ? { club, posts } : null;
    }),
  );

  const ready = sections.filter(Boolean) as { club: { name: string; slug: string }; posts: Post[] }[];

  return (
    <Container maxWidth="lg" sx={{ py: { xs: 3, md: 5 } }}>
      <Typography variant="h4" component="h1" sx={{ fontWeight: 800, mb: 0.5 }}>
        Ready to post
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 4 }}>
        Results from the last {BACK_DAYS} days, previews for the next {AHEAD_DAYS},
        and each manager&apos;s rating once 5 fans have voted. Save the image,
        copy the caption.
      </Typography>

      {ready.length === 0 && (
        <Typography color="text.secondary">Nothing in the window right now.</Typography>
      )}

      <Stack spacing={5}>
        {ready.map(({ club, posts }) => (
          <Box key={club.slug}>
            <Typography variant="h6" component="h2" sx={{ fontWeight: 800, mb: 1.5 }}>
              {club.name}
            </Typography>
            <Box
              sx={{
                display: "grid",
                gridTemplateColumns: { xs: "1fr", md: "repeat(3, 1fr)" },
                gap: 2,
              }}
            >
              {posts.map((post) => (
                <Paper key={post.key} sx={{ p: 1.5, display: "flex", flexDirection: "column", gap: 1 }}>
                  <Typography variant="overline" sx={{ color: "text.secondary", lineHeight: 1.4 }}>
                    {post.kind} · {post.title}
                  </Typography>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={post.image}
                    alt={`${post.kind} card: ${post.title}`}
                    loading="lazy"
                    style={{ width: "100%", aspectRatio: "1200 / 630", borderRadius: 8 }}
                  />
                  <Box
                    component="pre"
                    sx={{
                      m: 0,
                      p: 1,
                      fontFamily: "inherit",
                      fontSize: "0.8rem",
                      whiteSpace: "pre-wrap",
                      bgcolor: "action.hover",
                      borderRadius: 1,
                      flex: 1,
                    }}
                  >
                    {post.caption}
                  </Box>
                  <Stack direction="row" spacing={1}>
                    <CopyCaption text={post.caption} />
                    <Button size="small" href={post.image} target="_blank" rel="noopener">
                      Open image
                    </Button>
                  </Stack>
                </Paper>
              ))}
            </Box>
          </Box>
        ))}
      </Stack>
    </Container>
  );
}

import { Box, Container, LinearProgress, Paper, Stack, Typography } from "@mui/material";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import {
  getGroupBySlugServer,
  getSeasonConfigServer,
  getSeasonPicksServer,
  getSeasonSquadServer,
  isGroupMemberServer,
} from "@/lib/firebase/firebase-admin-queries";
import { getUserIdFromSession } from "@/lib/auth-server";
import { CURRENT_SEASON, formatSeason } from "@/lib/config/season";
import PrivateGroupPlaceholder from "@/components/ui/PrivateGroupPlaceholder";
import JsonLd from "@/components/seo/JsonLd";
import { breadcrumbJsonLd } from "@/lib/seo/jsonLd";
import { squadIndex } from "@/lib/seo/playerSeason";
import {
  MIN_VOTES,
  POINTS,
  averagePosition,
  crowdSentence,
  isPicksOpen,
  ordinal,
  topPicks,
} from "@/lib/seasonPicks/picks";
import SeasonPicksForm from "@/components/client/SeasonPicks/SeasonPicksForm";

interface PageProps {
  params: Promise<{ clubSlug: string }>;
}

const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "Europe/London" });

async function load(clubSlug: string) {
  const group = await getGroupBySlugServer(clubSlug);
  if (!group) return null;
  const config = await getSeasonConfigServer();
  const season = config.current ?? CURRENT_SEASON;
  const clubName = group.name || group.groupName || "";
  return { group, config, season, clubName };
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { clubSlug } = await params;
  const ctx = await load(clubSlug);
  if (!ctx) return { title: "Club Not Found" };
  const { group, season, clubName } = ctx;
  const { totals } = group.isPublic === true ? await getSeasonPicksServer(group.id, season) : { totals: null };
  const lead = totals ? crowdSentence(totals, clubName) : null;
  return {
    title: `${clubName} Season Predictions ${formatSeason(season)}: Where Will They Finish?`,
    description:
      lead ??
      `${clubName} fans predict the final league position, the top scorer and the Player of the Season.`,
    alternates: { canonical: `https://11votes.com/${clubSlug}/predictions` },
  };
}

/**
 * Season predictions: final position, top scorer, Player of the Season.
 * Server-rendered crowd verdict; the fan's own picks hydrate in the form.
 */
export default async function SeasonPredictionsPage({ params }: PageProps) {
  const { clubSlug } = await params;
  const [ctx, userId] = await Promise.all([load(clubSlug), getUserIdFromSession()]);
  if (!ctx) notFound();
  const { group, config, season, clubName } = ctx;

  const isMember = userId ? await isGroupMemberServer(group.id, userId) : false;
  if (group.isPublic !== true && !isMember) return <PrivateGroupPlaceholder name={group.name} />;

  const clubId = String(group.groupClubId ?? group.id);
  const [{ totals, result }, squad] = await Promise.all([
    getSeasonPicksServer(group.id, season),
    getSeasonSquadServer(clubId, season),
  ]);
  const index = squadIndex(squad);
  const players = Object.entries(index)
    .map(([id, p]) => ({ id, name: p.name, position: p.position }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const nameOf = (id: string) => index[id]?.name ?? "Unknown";

  const open = isPicksOpen(config.seasonPicksLockAt);
  const enough = totals.total >= MIN_VOTES;
  const positionTotal = Object.values(totals.position).reduce((a, b) => a + b, 0);
  const scorerTotal = Object.values(totals.topScorer).reduce((a, b) => a + b, 0);
  const potsTotal = Object.values(totals.playerOfSeason).reduce((a, b) => a + b, 0);
  const avg = averagePosition(totals);

  const Bars = ({ rows, label }: { rows: { key: string; share: number }[]; label: (k: string) => string }) => (
    <Stack spacing={1}>
      {rows.map((row) => (
        <Box key={row.key}>
          <Stack direction="row" justifyContent="space-between">
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{label(row.key)}</Typography>
            <Typography variant="body2" sx={{ fontWeight: 700 }}>{row.share}%</Typography>
          </Stack>
          <LinearProgress variant="determinate" value={row.share} sx={{ height: 8, borderRadius: 999, mt: 0.5 }} />
        </Box>
      ))}
    </Stack>
  );

  return (
    <>
      <JsonLd
        data={breadcrumbJsonLd([
          { name: "Home", path: "" },
          { name: clubName, path: `/${clubSlug}` },
          { name: "Season Predictions", path: `/${clubSlug}/predictions` },
        ])}
      />
      <Container maxWidth="md" sx={{ py: { xs: 3, md: 5 } }}>
        <Box sx={{ mb: 3 }}>
          <Typography variant="overline" sx={{ color: "primary.main" }}>
            Season predictions {formatSeason(season)}
          </Typography>
          <Typography variant="h4" component="h1" sx={{ fontWeight: 800, mb: 0.5 }}>
            Where will {clubName} finish?
          </Typography>
          <Typography color="text.secondary">
            {open && config.seasonPicksLockAt
              ? `Picks lock on ${DATE.format(config.seasonPicksLockAt)}. `
              : result
                ? "The season's over. Here's how the fans did. "
                : "Picks are locked. Points land when the season ends. "}
            Exact finish {POINTS.exactPosition} points (one place out {POINTS.nearPosition}), top
            scorer {POINTS.topScorer}, Player of the Season {POINTS.playerOfSeason}. They count
            towards your Prediction Points.
          </Typography>
        </Box>

        <Stack spacing={2}>
          <SeasonPicksForm
            groupId={group.id}
            clubName={clubName}
            season={season}
            players={players}
            open={open}
            isMember={isMember}
            result={result}
          />

          {result && (
            <Paper sx={{ p: { xs: 2, md: 3 } }}>
              <Typography variant="h6" component="h2" sx={{ fontWeight: 800, mb: 1 }}>
                How it ended
              </Typography>
              <Typography>Finished: {result.position ? ordinal(result.position) : "—"}</Typography>
              <Typography>Top scorer: {result.topScorers.map(nameOf).join(", ") || "—"}</Typography>
              <Typography>Fans&apos; Player of the Season: {result.playerOfSeason ? nameOf(result.playerOfSeason) : "—"}</Typography>
            </Paper>
          )}

          <Paper sx={{ p: { xs: 2, md: 3 } }}>
            <Typography variant="h6" component="h2" sx={{ fontWeight: 800, mb: 0.5 }}>
              What {clubName} fans predict
            </Typography>
            {!enough ? (
              <Typography color="text.secondary">
                {totals.total === 0
                  ? "Be one of the first to call it."
                  : `${totals.total} ${totals.total === 1 ? "fan has" : "fans have"} made their picks. The crowd's verdict shows at ${MIN_VOTES}.`}
              </Typography>
            ) : (
              <Stack spacing={3} sx={{ mt: 1 }}>
                <Typography color="text.secondary">Based on {totals.total} fans{avg !== null ? `. Average predicted finish: ${avg.toFixed(1)}` : ""}.</Typography>
                <Box>
                  <Typography sx={{ fontWeight: 700, mb: 1 }}>Final position</Typography>
                  <Bars rows={topPicks(totals.position, positionTotal)} label={(k) => ordinal(Number(k))} />
                </Box>
                <Box>
                  <Typography sx={{ fontWeight: 700, mb: 1 }}>Top scorer</Typography>
                  <Bars rows={topPicks(totals.topScorer, scorerTotal)} label={nameOf} />
                </Box>
                <Box>
                  <Typography sx={{ fontWeight: 700, mb: 1 }}>Player of the Season</Typography>
                  <Bars rows={topPicks(totals.playerOfSeason, potsTotal)} label={nameOf} />
                </Box>
              </Stack>
            )}
          </Paper>
        </Stack>
      </Container>
    </>
  );
}

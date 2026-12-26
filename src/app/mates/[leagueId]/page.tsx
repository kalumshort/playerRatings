import { Avatar, Box, Container, Paper, Stack, Tab, Tabs, Typography } from "@mui/material";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getUserIdFromSession } from "@/lib/auth-server";
import { getMateLeague, getMateLeagueBoard } from "@/lib/mates/server";
import { getSeasonConfigServer } from "@/lib/firebase/firebase-admin-queries";
import { CURRENT_SEASON, formatSeason } from "@/lib/config/season";
import { METRIC_LABELS, rankBoard, type BoardMetric } from "@/lib/mates/board";
import { InviteBox, LeagueOwnerTools, MatesSignIn } from "@/components/client/Mates/MatesClient";

interface PageProps {
  params: Promise<{ leagueId: string }>;
  searchParams: Promise<{ board?: string }>;
}

export const metadata: Metadata = { title: "Mates league", robots: { index: false, follow: false } };

const METRICS: BoardMetric[] = ["xp", "predictionPoints", "weekXp"];

export default async function MateLeaguePage({ params, searchParams }: PageProps) {
  const { leagueId } = await params;
  const metric = (METRICS as string[]).includes((await searchParams).board ?? "")
    ? ((await searchParams).board as BoardMetric)
    : "xp";
  const uid = await getUserIdFromSession();
  if (!uid) {
    return (
      <Container maxWidth="sm" sx={{ py: 5 }}>
        <MatesSignIn prompt="Sign in to see this league." />
      </Container>
    );
  }
  const data = await getMateLeague(leagueId);
  if (!data || !data.memberUids.includes(uid)) notFound();
  const { league, memberUids } = data;

  const season = (await getSeasonConfigServer()).current ?? CURRENT_SEASON;
  const rows = rankBoard(await getMateLeagueBoard(league.id, memberUids, season), metric);
  const isOwner = league.ownerId === uid;

  return (
    <Container maxWidth="md" sx={{ py: { xs: 3, md: 5 } }}>
      <Typography variant="overline" sx={{ color: "primary.main" }}>
        Mates league · {formatSeason(season)}
      </Typography>
      <Typography variant="h4" component="h1" sx={{ fontWeight: 800, mb: 2 }}>
        {league.name}
      </Typography>

      <Stack spacing={2}>
        <Paper sx={{ overflow: "hidden" }}>
          <Tabs value={metric} variant="fullWidth" aria-label="League table">
            {METRICS.map((m) => (
              <Tab key={m} value={m} label={METRIC_LABELS[m]} href={`/mates/${league.id}?board=${m}`} />
            ))}
          </Tabs>
          <Stack component="ol" sx={{ listStyle: "none", m: 0, p: 0 }}>
            {rows.map((row) => (
              <Stack
                component="li"
                key={row.uid}
                direction="row"
                alignItems="center"
                spacing={1.5}
                sx={{
                  px: 2,
                  py: 1.25,
                  borderTop: 1,
                  borderColor: "divider",
                  bgcolor: row.uid === uid ? "action.hover" : undefined,
                }}
              >
                <Typography sx={{ width: 28, fontWeight: 800, color: "text.secondary" }}>{row.rank}</Typography>
                <Avatar src={row.club?.logoUrl ?? undefined} alt="" sx={{ width: 28, height: 28, bgcolor: "transparent" }} />
                <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 700 }} noWrap>
                    {row.name}
                    {row.uid === uid ? " (you)" : ""}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {row.club?.name ?? "No club yet"}
                  </Typography>
                </Box>
                <Typography sx={{ fontWeight: 800, fontFamily: "'Space Mono', monospace" }}>
                  {row[metric].toLocaleString("en-GB")}
                </Typography>
              </Stack>
            ))}
          </Stack>
        </Paper>
        <Typography variant="caption" color="text.secondary">
          XP comes from taking part in your own club&apos;s matches; Prediction Points from calling
          results, scores and the XI. &quot;This week&quot; updates overnight.
        </Typography>

        <InviteBox code={league.code} leagueName={league.name} />
        <LeagueOwnerTools
          leagueId={league.id}
          isOwner={isOwner}
          members={isOwner ? rows.filter((r) => r.uid !== uid).map((r) => ({ uid: r.uid, name: r.name })) : []}
        />
      </Stack>
    </Container>
  );
}

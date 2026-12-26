import { Container, Paper, Stack, Typography } from "@mui/material";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { getUserIdFromSession } from "@/lib/auth-server";
import { getMateLeague, getMateLeagueByCode } from "@/lib/mates/server";
import { JoinMateLeagueButton, MatesSignIn } from "@/components/client/Mates/MatesClient";

interface PageProps {
  params: Promise<{ code: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { code } = await params;
  const found = await getMateLeagueByCode(code.toUpperCase());
  return {
    title: found ? `Join ${found.league.name} on 11Votes` : "Join a mates league",
    description: "A private league for you and your mates. Support any club; you're ranked on predictions and taking part.",
    robots: { index: false, follow: false },
  };
}

export default async function JoinMatesPage({ params }: PageProps) {
  const code = (await params).code.toUpperCase();
  const found = await getMateLeagueByCode(code);
  if (!found) notFound();
  const { league, ownerName } = found;

  const uid = await getUserIdFromSession();
  if (uid) {
    const data = await getMateLeague(league.id);
    if (data?.memberUids.includes(uid)) redirect(`/mates/${league.id}`);
  }

  return (
    <Container maxWidth="sm" sx={{ py: { xs: 3, md: 5 } }}>
      <Stack spacing={2}>
        <Paper sx={{ p: { xs: 2.5, md: 3 } }}>
          <Typography variant="overline" sx={{ color: "primary.main" }}>
            You&apos;re invited
          </Typography>
          <Typography variant="h4" component="h1" sx={{ fontWeight: 800, mb: 1 }}>
            {league.name}
          </Typography>
          <Typography color="text.secondary" sx={{ mb: 2 }}>
            {ownerName ? `${ownerName}'s` : "A"} mates league · {league.memberCount}{" "}
            {league.memberCount === 1 ? "fan" : "fans"}. Support any club: you each play in your own,
            and the league ranks you on XP and Prediction Points.
          </Typography>
          {uid && <JoinMateLeagueButton code={code} />}
        </Paper>
        {!uid && <MatesSignIn prompt="Sign in or create a free account, then join." />}
      </Stack>
    </Container>
  );
}

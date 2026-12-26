import { Box, Container, Paper, Stack, Typography } from "@mui/material";
import type { Metadata } from "next";
import Link from "next/link";

import { getUserIdFromSession } from "@/lib/auth-server";
import { getMyMateLeagues } from "@/lib/mates/server";
import { CreateMateLeague, MatesSignIn } from "@/components/client/Mates/MatesClient";

export const metadata: Metadata = {
  title: "Mates Leagues: Play Your Friends, Whatever Club They Support",
  description:
    "Start a private league with your mates on 11Votes. Everyone plays in their own club; the league ranks you on season XP and Prediction Points.",
  alternates: { canonical: "https://11votes.com/mates" },
};

export default async function MatesPage() {
  const uid = await getUserIdFromSession();
  const leagues = uid ? await getMyMateLeagues(uid) : [];

  return (
    <Container maxWidth="md" sx={{ py: { xs: 3, md: 5 } }}>
      <Box sx={{ mb: 3 }}>
        <Typography variant="overline" sx={{ color: "primary.main" }}>
          Mates leagues
        </Typography>
        <Typography variant="h4" component="h1" sx={{ fontWeight: 800, mb: 0.5 }}>
          Play your mates, whatever club they support
        </Typography>
        <Typography color="text.secondary">
          Everyone predicts, picks the XI and rates players in their own club. Your league ranks you on
          season XP, Prediction Points and this week&apos;s form.
        </Typography>
      </Box>

      {!uid ? (
        <MatesSignIn prompt="Sign in to start a league or see yours." />
      ) : (
        <Stack spacing={2}>
          {leagues.length > 0 && (
            <Paper sx={{ p: { xs: 2, md: 2.5 } }}>
              <Typography variant="overline" color="text.secondary">
                Your leagues
              </Typography>
              <Stack spacing={1}>
                {leagues.map((league) => (
                  <Link key={league.id} href={`/mates/${league.id}`} style={{ color: "inherit", textDecoration: "none" }}>
                    <Stack direction="row" justifyContent="space-between" sx={{ py: 1 }}>
                      <Typography sx={{ fontWeight: 700 }}>{league.name}</Typography>
                      <Typography color="text.secondary">
                        {league.memberCount} {league.memberCount === 1 ? "fan" : "fans"}
                      </Typography>
                    </Stack>
                  </Link>
                ))}
              </Stack>
            </Paper>
          )}
          <CreateMateLeague />
        </Stack>
      )}
    </Container>
  );
}

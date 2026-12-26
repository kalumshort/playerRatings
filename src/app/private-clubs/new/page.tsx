import { Box, Container, Typography } from "@mui/material";
import type { Metadata } from "next";

import { getUserIdFromSession } from "@/lib/auth-server";
import { getClubDirectoryServer } from "@/lib/firebase/firebase-admin-queries";
import { selectJoinableClubs } from "@/lib/clubDirectory";
import CreateClubForm, { CreateClubSignIn } from "@/components/client/PrivateClubs/CreateClubForm";

export const metadata: Metadata = {
  title: "Start a Private Club",
  description:
    "Start a private club on 11Votes for your podcast, channel or supporters' group. Free for up to 30 members.",
  alternates: { canonical: "https://11votes.com/private-clubs/new" },
  robots: { index: false },
};

export default async function NewPrivateClubPage({
  searchParams,
}: {
  searchParams: Promise<{ club?: string }>;
}) {
  const [uid, directory, params] = await Promise.all([
    getUserIdFromSession(),
    getClubDirectoryServer(),
    searchParams,
  ]);
  const hubs = selectJoinableClubs(directory)
    .map((club) => ({ teamId: club.teamId, name: club.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const defaultClubId = hubs.some((h) => h.teamId === params.club) ? params.club : undefined;

  return (
    <Container maxWidth="sm" sx={{ py: { xs: 3, md: 6 } }}>
      <Box sx={{ mb: 3 }}>
        <Typography variant="overline" sx={{ color: "primary.main" }}>
          Private clubs
        </Typography>
        <Typography variant="h4" component="h1" sx={{ fontWeight: 800, mb: 0.5 }}>
          Start your club
        </Typography>
        <Typography color="text.secondary">
          Your members predict, pick the XI and rate every player, and your club keeps its own numbers.
        </Typography>
      </Box>
      {uid ? <CreateClubForm hubs={hubs} defaultClubId={defaultClubId} /> : <CreateClubSignIn />}
    </Container>
  );
}

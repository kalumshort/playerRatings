import { Container, Typography } from "@mui/material";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getClubDirectoryServer, getTransferPollsServer } from "@/lib/firebase/firebase-admin-queries";
import { getUserIdFromSession } from "@/lib/auth-server";
import { isSiteAdmin } from "@/lib/admin/isSiteAdmin";
import { selectJoinableClubs } from "@/lib/clubDirectory";
import PollAdmin from "./PollAdmin";

export async function generateMetadata(): Promise<Metadata> {
  const admin = isSiteAdmin(await getUserIdFromSession());
  return { title: admin ? "Transfer polls" : "Page not found", robots: { index: false, follow: false } };
}

/**
 * Admin: create "should we sign him?" polls for one or more clubs, and close
 * polls early. Signings arrive from the feed by themselves (syncTransfers).
 * The callables check ADMIN_UIDS again, so this page is only a convenience.
 */
export default async function PollAdminPage() {
  if (!isSiteAdmin(await getUserIdFromSession())) notFound();
  const directory = await getClubDirectoryServer();
  const clubs = selectJoinableClubs(directory).map((club: any) => ({
    groupId: String(club.teamId),
    name: String(club.name),
    slug: String(club.slug),
  }));
  const polls = (
    await Promise.all(clubs.map(async (club) => (await getTransferPollsServer(club.groupId)).map((poll) => ({ ...poll, clubName: club.name, slug: club.slug }))))
  ).flat();

  return (
    <Container maxWidth="md" sx={{ py: 4 }}>
      <Typography variant="h4" component="h1" sx={{ fontWeight: 800, mb: 1 }}>
        Transfer polls
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 3 }}>
        Signings and notable sales get polls from the feed every morning at 08:00. Add rumours here.
      </Typography>
      <PollAdmin clubs={clubs} polls={polls} />
    </Container>
  );
}

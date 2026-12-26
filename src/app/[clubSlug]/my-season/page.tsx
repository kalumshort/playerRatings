import { Container, Stack, Typography } from "@mui/material";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { adminDb } from "@/lib/firebase/admin";
import {
  getGroupBySlugServer,
  isGroupMemberServer,
} from "@/lib/firebase/firebase-admin-queries";
import { getUserIdFromSession } from "@/lib/auth-server";
import { CURRENT_SEASON, formatSeason } from "@/lib/config/season";
import { refFor } from "@/lib/share/attribution";
import { loadFanSeason } from "@/lib/badges/loadSeason";
import FanSeasonView from "@/components/seo/FanSeasonView";
import PublicProfileToggle from "@/components/client/Profile/PublicProfileToggle";
import WrappedSignIn from "@/components/client/Wrapped/WrappedSignIn";

interface PageProps {
  params: Promise<{ clubSlug: string }>;
}

export const metadata: Metadata = {
  title: "My season",
  robots: { index: false, follow: false },
};

/** A fan's own season at their club: numbers, badges, and the public-profile switch. */
export default async function MySeasonPage({ params }: PageProps) {
  const { clubSlug } = await params;
  const group = await getGroupBySlugServer(clubSlug);
  if (!group) notFound();
  const clubName = group.name || group.groupName || "";
  const clubId = String(group.groupClubId ?? group.id);

  const uid = await getUserIdFromSession();
  const member = uid ? await isGroupMemberServer(group.id, uid) : false;

  if (!uid || !member) {
    return (
      <Container maxWidth="sm" sx={{ py: { xs: 4, md: 6 } }}>
        <Typography variant="h4" component="h1" sx={{ fontWeight: 800, mb: 2 }}>
          Your season at {clubName}
        </Typography>
        {uid ? (
          <Typography color="text.secondary">
            This page is for {clubName} fans. Your own season is on your club&apos;s page.
          </Typography>
        ) : (
          <WrappedSignIn groupId={group.id} groupName={clubName} />
        )}
      </Container>
    );
  }

  const [data, userSnap] = await Promise.all([
    loadFanSeason(uid, group.id, clubId, CURRENT_SEASON),
    adminDb.collection("users").doc(uid).get(),
  ]);

  return (
    <Container maxWidth="md" sx={{ py: { xs: 3, md: 5 } }}>
      <Typography variant="overline" sx={{ color: "primary.main" }}>
        {formatSeason(CURRENT_SEASON)}
      </Typography>
      <Typography variant="h4" component="h1" sx={{ fontWeight: 800, mb: 3 }}>
        Your season at {clubName}
      </Typography>
      <Stack spacing={3}>
        <FanSeasonView data={data} clubSlug={clubSlug} />
        <PublicProfileToggle
          uid={uid}
          initial={userSnap.get("publicProfile") === true}
          profileUrl={`https://11votes.com/u/${refFor(uid)}`}
        />
      </Stack>
    </Container>
  );
}

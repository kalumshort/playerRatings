import { Button, Container, Stack, Typography } from "@mui/material";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { FieldPath } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebase/admin";
import { CURRENT_SEASON, formatSeason } from "@/lib/config/season";
import { loadFanSeason } from "@/lib/badges/loadSeason";
import { earnedCount } from "@/lib/badges/badges";
import FanSeasonView from "@/components/seo/FanSeasonView";

interface PageProps {
  params: Promise<{ ref: string }>;
}

/**
 * The fan behind a profile ref, only if they've switched their profile on.
 * The ref is the same short uid prefix share links carry; an ambiguous or
 * unknown one is a 404, never a guess.
 */
const loadProfile = cache(async (ref: string) => {
  if (!/^[A-Za-z0-9]{6,12}$/.test(ref)) return null;
  const snap = await adminDb
    .collection("users")
    .orderBy(FieldPath.documentId())
    .startAt(ref)
    .endAt(`${ref}\uf8ff`)
    .limit(2)
    .get();
  if (snap.size !== 1) return null;
  const user = snap.docs[0];
  if (user.get("publicProfile") !== true) return null;

  const hubId = user.get("leagueTeams")?.["premier-league"];
  if (!hubId) return null;
  const [groupSnap, progressSnap] = await Promise.all([
    adminDb.collection("groups").doc(String(hubId)).get(),
    adminDb.collection("userProgress").doc(user.id).get(),
  ]);
  if (!groupSnap.exists) return null;
  const group = groupSnap.data()!;
  return {
    uid: user.id,
    groupId: groupSnap.id,
    clubId: String(group.groupClubId ?? groupSnap.id),
    clubName: String(group.name || group.groupName || ""),
    clubSlug: String(group.slug || ""),
    // The leaderboard's cached name, already redacted for fans who chose to
    // appear anonymously.
    name: (progressSnap.get("displayName") as string | null) || "An 11Votes fan",
  };
});

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const profile = await loadProfile((await params).ref);
  if (!profile) return { title: "Profile not found", robots: { index: false } };
  return {
    title: `${profile.name}: ${profile.clubName} fan on 11Votes`,
    description: `${profile.name}'s ${formatSeason(CURRENT_SEASON)} season with ${profile.clubName} fans: matches, predictions and badges.`,
    robots: { index: false, follow: true },
  };
}

export default async function PublicProfilePage({ params }: PageProps) {
  const profile = await loadProfile((await params).ref);
  if (!profile) notFound();

  const data = await loadFanSeason(profile.uid, profile.groupId, profile.clubId, CURRENT_SEASON);

  return (
    <Container maxWidth="md" sx={{ py: { xs: 3, md: 5 } }}>
      <Typography variant="overline" sx={{ color: "primary.main" }}>
        {profile.clubName} fan · {formatSeason(CURRENT_SEASON)}
      </Typography>
      <Typography variant="h4" component="h1" sx={{ fontWeight: 800, mb: 0.5 }}>
        {profile.name}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 3 }}>
        {data.levelName} · {earnedCount(data.badges)} badge{earnedCount(data.badges) === 1 ? "" : "s"} this season
      </Typography>
      <Stack spacing={3}>
        <FanSeasonView data={data} clubSlug={profile.clubSlug} />
        {profile.clubSlug && (
          <Button href={`/${profile.clubSlug}`} variant="contained" disableElevation sx={{ alignSelf: "flex-start" }}>
            Join {profile.clubName} fans on 11Votes
          </Button>
        )}
      </Stack>
    </Container>
  );
}

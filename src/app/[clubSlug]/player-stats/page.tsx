// app/[groupSlug]/player-stats/page.tsx

import PlayerStatsClient from "@/components/client/PlayerStats/PlayerStatsClient";
import { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  getGroupBySlugServer,
  getSeasonPlayerRatingsServer,
  getSeasonSquadServer,
  isGroupMemberServer,
} from "@/lib/firebase/firebase-admin-queries";
import ClubDataSeed from "@/components/client/ClubDataSeed";
import SeasonRatingsTable from "@/components/seo/SeasonRatingsTable";
import { buildSeasonTable, seasonTableSentence } from "@/lib/seo/playerSeason";
import { getUserIdFromSession } from "@/lib/auth-server";
import PrivateGroupPlaceholder from "@/components/ui/PrivateGroupPlaceholder";
import {
  archivedClubSeason,
  formatSeason,
  isArchivedSeason,
  resolveSeason,
} from "@/lib/config/season";

/** The club's squad and season ratings, read once per request. */
async function seasonData(group: any, season: string) {
  const clubId = String(group.groupClubId ?? group.id);
  const [squad, ratings] = await Promise.all([
    getSeasonSquadServer(clubId, season),
    getSeasonPlayerRatingsServer(group.id, season),
  ]);
  return { clubId, squad, ratings, rows: buildSeasonTable({ ratings, squad }) };
}

interface PageProps {
  params: Promise<{ clubSlug: string }>;
  searchParams: Promise<{ season?: string }>;
}

/**
 * Was a static `metadata` export, which gave all 20 clubs the identical title
 * "Player Ratings" and the same description — 20 pages competing with each
 * other on duplicate titles. Now club-specific, with a canonical.
 */
export async function generateMetadata({
  params,
  searchParams,
}: PageProps): Promise<Metadata> {
  const { clubSlug } = await params;
  const group = await getGroupBySlugServer(clubSlug);
  if (!group) return { title: "Club Not Found" };

  const season = resolveSeason(
    (await searchParams).season,
    archivedClubSeason(group),
  );

  // Public clubs lead with the actual standings; private ones stay generic,
  // since metadata is served to anyone.
  const lead =
    group.isPublic === true
      ? seasonTableSentence((await seasonData(group, season)).rows, group.name)
      : null;

  return {
    title: `${group.name} Player Ratings Leaderboard`,
    description: `${lead ? `${lead} ` : ""}Season-long fan ratings for every ${group.name} player, ranked by average score.`,
    alternates: {
      canonical: `https://11votes.com/${clubSlug}/player-stats`,
    },
    ...(isArchivedSeason(season) && {
      robots: { index: false, follow: true },
    }),
  };
}

export default async function PlayerStatsPage({
  params,
  searchParams,
}: PageProps) {
  const { clubSlug } = await params;
  const group = await getGroupBySlugServer(clubSlug);
  if (!group) notFound();

  // Same gate as the other club routes. Without it a non-member of a private
  // club got an empty leaderboard (the rules deny the reads) instead of the
  // placeholder explaining why.
  if (group.isPublic !== true) {
    const userId = await getUserIdFromSession();
    const isMember = userId
      ? await isGroupMemberServer(group.id, userId)
      : false;
    if (!isMember) return <PrivateGroupPlaceholder name={group.name} />;
  }

  // Resolved server-side so the rating fetches below start on the right season.
  // An archived club falls back to its last active season.
  const season = resolveSeason(
    (await searchParams).season,
    archivedClubSeason(group),
  );

  // Read on the server so the leaderboard is in the HTML: seeded into the store
  // for the interactive list, and rendered as a plain table below it.
  const { clubId, squad, ratings, rows } = await seasonData(group, season);

  return (
    <>
      <ClubDataSeed
        clubId={clubId}
        groupId={group.id}
        season={season}
        squad={squad}
        seasonRatings={ratings}
      />
      <PlayerStatsClient season={season} />
      <SeasonRatingsTable
        rows={rows}
        clubName={group.name}
        clubSlug={clubSlug}
        season={season}
        seasonLabel={formatSeason(season)}
      />
    </>
  );
}

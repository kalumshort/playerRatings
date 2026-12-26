import React from "react";
import { Metadata } from "next";
import { adminDb } from "@/lib/firebase/admin";
import { notFound } from "next/navigation";

// Sub-components (We will migrate these next)
import GroupHomeClient from "@/components/client/GroupHomeClient";
import {
  getClubCompetitionsServer,
  getClubHomeFixturesServer,
  getSeasonPlayerRatingsServer,
  getSeasonSquadServer,
  getGroupBySlugServer,
  getLeagueTableServer,
  getSeasonConfigServer,
  getSeasonPicksServer,
  getTransferPollsServer,
  isGroupMemberServer,
} from "@/lib/firebase/firebase-admin-queries";
import { WRAPPED_SEASON, showWrappedOnHome } from "@/lib/config/wrapped";
import WrappedHomeCard from "@/components/seo/WrappedHomeCard";
import TransferTalkCard from "@/components/seo/TransferTalkCard";
import SeasonPicksCard from "@/components/seo/SeasonPicksCard";
import { isPicksOpen } from "@/lib/seasonPicks/picks";
import { isPollOpen } from "@/lib/transfers/polls";
import { getUserIdFromSession } from "@/lib/auth-server";
import PrivateGroupPlaceholder from "@/components/ui/PrivateGroupPlaceholder";
import MiniLeagueTable from "@/components/client/Table/MiniLeagueTable";
import JsonLd from "@/components/seo/JsonLd";
import ClubDataSeed from "@/components/client/ClubDataSeed";
import BillingReturnToast from "@/components/client/PrivateClubs/BillingReturnToast";
import { breadcrumbJsonLd, sportsTeamJsonLd } from "@/lib/seo/jsonLd";
import { archivedClubSeason, resolveSeason } from "@/lib/config/season";

interface Props {
  params: Promise<{ clubSlug: string }>;
}

// --- STEP 1: DYNAMIC SEO (Replaces Helmet) ---
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { clubSlug } = await params;

  const groupQuery = await adminDb
    .collection("groups")
    .where("slug", "==", clubSlug)
    .limit(1)
    .get();

  if (groupQuery.empty) return { title: "Club Not Found" };

  const group = groupQuery.docs[0].data();
  const groupName = group.name || group.groupName || "Football";

  return {
    title: `${groupName} Player Ratings & Fan Hub`,
    description: `How ${groupName} fans rate every player after every match, plus the fans' predicted XI, the Fan Man of the Match vote and the live table.`,
    alternates: {
      canonical: `https://11votes.com/${clubSlug}`,
    },
    openGraph: {
      title: `${groupName} Player Ratings`,
      description: `${groupName} fans predict the result, pick the XI and rate every player after every match.`,
      url: `https://11votes.com/${clubSlug}`,
      type: "website",
      images: group.logoUrl ? [{ url: group.logoUrl }] : [],
    },
  };
}

// --- STEP 2: SERVER COMPONENT ---
export default async function ClubPage({ params }: Props) {
  const { clubSlug } = await params;

  const [group, userId] = await Promise.all([
    getGroupBySlugServer(clubSlug),
    getUserIdFromSession(),
  ]);

  if (!group) notFound();

  // 2. Security Check (Sub-collection lookup for private groups)
  const isPublic = group.isPublic === true;
  const isAuthorized =
    isPublic || (userId ? await isGroupMemberServer(group.id, userId) : false);

  if (!isAuthorized) {
    return <PrivateGroupPlaceholder name={group.name} />;
  }

  // The club's corner of its league table. Fetched here rather than in the
  // client component because standings are a server read; everything else on
  // this page comes from Redux via the layout's initializer.
  const season = resolveSeason(undefined, archivedClubSeason(group));
  const clubId = String(group.groupClubId ?? group.id);
  // Seeded into the store during render, so the home's fixture cards are in
  // the server HTML instead of a skeleton.
  const [leagueSummary, seasonConfig, polls, fixtures, squad, seasonRatings] = await Promise.all([
    buildLeagueSummary(group.groupClubId, clubSlug, season),
    getSeasonConfigServer(),
    getTransferPollsServer(group.id),
    getClubHomeFixturesServer(clubId, season),
    getSeasonSquadServer(clubId, season),
    getSeasonPlayerRatingsServer(group.id, season),
  ]);
  const openPolls = polls.filter((poll) => isPollOpen(poll));
  const picksOpen =
    isPicksOpen(seasonConfig.seasonPicksLockAt) && seasonConfig.current === season;
  const seasonPicksCard = picksOpen ? (
    <SeasonPicksCard
      clubSlug={clubSlug}
      clubName={group.name}
      lockAt={seasonConfig.seasonPicksLockAt as number}
      fans={(await getSeasonPicksServer(group.id, season)).totals.total}
    />
  ) : null;
  const transferCard =
    openPolls.length || seasonPicksCard ? (
      <>
        {seasonPicksCard}
        {openPolls.length ? (
          <TransferTalkCard clubSlug={clubSlug} clubName={group.name} polls={openPolls} />
        ) : null}
      </>
    ) : null;

  const wrappedCard = showWrappedOnHome(seasonConfig.wrappedOpensAt) ? (
    <WrappedHomeCard
      clubSlug={clubSlug}
      clubName={group.name}
      season={WRAPPED_SEASON}
    />
  ) : null;

  return (
    <>
      <JsonLd
        data={[
          sportsTeamJsonLd({
            name: group.name,
            slug: clubSlug,
            logoUrl: group.logoUrl,
          }),
          // Places the club hub directly under Home. This is the signal that
          // actually expresses site hierarchy to Google.
          breadcrumbJsonLd([
            { name: "Home", path: "" },
            { name: group.name, path: `/${clubSlug}` },
          ]),
        ]}
      />
      {group.plan ? <BillingReturnToast /> : null}
      <ClubDataSeed
        clubId={clubId}
        groupId={group.id}
        season={season}
        fixtures={fixtures.length ? fixtures : null}
        squad={squad}
        seasonRatings={seasonRatings}
      />
      <GroupHomeClient
        groupId={group.id}
        leagueSummary={leagueSummary}
        wrappedCard={wrappedCard}
        transferCard={transferCard}
      />
    </>
  );
}

/**
 * The mini table for a club's own league, or nothing.
 *
 * Picks the first competition the club plays in that has a table — for a
 * Premier League club that is the league itself, and a club whose only
 * competitions are cups simply gets no card rather than an empty one.
 *
 * Never throws: a missing table is a card that does not render, not a home
 * page that fails.
 */
async function buildLeagueSummary(
  clubId: string,
  clubSlug: string,
  season: string,
) {
  try {
    const competitions = await getClubCompetitionsServer(clubId, season);
    const league = competitions.find((competition) => competition.table);
    if (!league?.leagueId) return null;

    const table = await getLeagueTableServer(league.leagueId, season);
    if (!table) return null;

    return (
      <MiniLeagueTable
        standings={table.standings}
        initialLive={table.live}
        leagueId={league.leagueId}
        season={season}
        clubId={String(clubId)}
        clubSlug={clubSlug}
        uncounted={table.uncounted}
      />
    );
  } catch (error) {
    console.error("❌ League summary failed:", error);
    return null;
  }
}

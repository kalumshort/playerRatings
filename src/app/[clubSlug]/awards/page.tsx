import { Box, Container, Paper, Stack, Typography } from "@mui/material";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import {
  getGroupBySlugServer,
  getMonthlyAwardsServer,
  isGroupMemberServer,
} from "@/lib/firebase/firebase-admin-queries";
import { getUserIdFromSession } from "@/lib/auth-server";
import {
  archivedClubSeason,
  isArchivedSeason,
  resolveSeason,
  withSeasonParam,
} from "@/lib/config/season";
import PrivateGroupPlaceholder from "@/components/ui/PrivateGroupPlaceholder";
import JsonLd from "@/components/seo/JsonLd";
import { breadcrumbJsonLd } from "@/lib/seo/jsonLd";
import {
  AWARD_MIN_MATCHES,
  AWARD_MIN_VOTES,
  awardSentence,
  type AwardRow,
  type MonthAward,
} from "@/lib/awards/awards";

interface PageProps {
  params: Promise<{ clubSlug: string }>;
  searchParams: Promise<{ season?: string }>;
}

async function load(clubSlug: string, seasonParam?: string) {
  const group = await getGroupBySlugServer(clubSlug);
  if (!group) return null;
  const season = resolveSeason(seasonParam, archivedClubSeason(group));
  const clubId = String(group.groupClubId ?? group.id);
  const clubName = group.name || group.groupName || "";
  return { group, season, clubId, clubName };
}

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const { clubSlug } = await params;
  const ctx = await load(clubSlug, (await searchParams).season);
  if (!ctx) return { title: "Club Not Found" };
  const { group, season, clubId, clubName } = ctx;

  const latest =
    group.isPublic === true
      ? (await getMonthlyAwardsServer(group.id, clubId, season)).find((m) => m.winner)
      : undefined;

  return {
    title: `${clubName} Player of the Month: Voted by Fans`,
    description:
      (latest && awardSentence(latest, clubName)) ??
      `${clubName} fans rate every player after every match. The highest-rated player each month is the Fan Player of the Month.`,
    alternates: { canonical: `https://11votes.com/${clubSlug}/awards` },
    ...(isArchivedSeason(season) && { robots: { index: false, follow: true } }),
  };
}

/**
 * Fan Player of the Month, every month of the season. Server-rendered: it's a
 * page fans quote and forums link to.
 */
export default async function AwardsPage({ params, searchParams }: PageProps) {
  const { clubSlug } = await params;
  const ctx = await load(clubSlug, (await searchParams).season);
  if (!ctx) notFound();
  const { group, season, clubId, clubName } = ctx;

  if (group.isPublic !== true) {
    const userId = await getUserIdFromSession();
    const authorized = userId ? await isGroupMemberServer(group.id, userId) : false;
    if (!authorized) return <PrivateGroupPlaceholder name={group.name} />;
  }

  const months = await getMonthlyAwardsServer(group.id, clubId, season);
  const playerHref = (id: string) => withSeasonParam(`/${clubSlug}/players/${id}`, season);

  return (
    <>
      <JsonLd
        data={breadcrumbJsonLd([
          { name: "Home", path: "" },
          { name: clubName, path: `/${clubSlug}` },
          { name: "Player of the Month", path: `/${clubSlug}/awards` },
        ])}
      />

      <Container maxWidth="md" sx={{ py: { xs: 3, md: 5 } }}>
        <Box sx={{ mb: 3 }}>
          <Typography variant="h4" component="h1" sx={{ fontWeight: 800, mb: 0.5 }}>
            {clubName} Fan Player of the Month
          </Typography>
          <Typography color="text.secondary">
            Fans rate every player after every match. The player with the
            highest average across a month&apos;s matches wins it.
          </Typography>
        </Box>

        {months.length === 0 ? (
          <Paper sx={{ p: 3, textAlign: "center" }}>
            <Typography color="text.secondary">
              No finished matches yet this season. The first award lands once
              the fans have rated a month&apos;s matches.
            </Typography>
          </Paper>
        ) : (
          <Stack spacing={2.5}>
            {months.map((m) => (
              <MonthCard key={m.key} m={m} playerHref={playerHref} />
            ))}
          </Stack>
        )}

        <Typography variant="caption" component="p" sx={{ color: "text.secondary", mt: 3 }}>
          A match counts for a player once {AWARD_MIN_VOTES} fans have rated
          them in it, and a player needs {AWARD_MIN_MATCHES} such matches in the
          month (fewer if the club played fewer). Each match weighs the same.
        </Typography>
      </Container>
    </>
  );
}

function MonthCard({ m, playerHref }: { m: MonthAward; playerHref: (id: string) => string }) {
  return (
    <Paper sx={{ p: { xs: 2, md: 3 } }}>
      <Typography
        variant="overline"
        component="h2"
        sx={{ display: "block", color: m.inProgress ? "primary.main" : "text.secondary", lineHeight: 1.6 }}
      >
        {m.label}
        {m.inProgress ? " · in progress" : ""} · {m.matchCount} match{m.matchCount === 1 ? "" : "es"}
      </Typography>

      {!m.winner ? (
        <Typography color="text.secondary" sx={{ mt: 1 }}>
          Not enough ratings to pick a winner this month.
        </Typography>
      ) : (
        <>
          <Stack direction="row" alignItems="baseline" spacing={2} sx={{ mt: 0.5, flexWrap: "wrap" }}>
            <Typography variant="h5" component="p" sx={{ fontWeight: 800 }}>
              <Link href={playerHref(m.winner.playerId)} style={{ color: "inherit" }}>
                {m.winner.name}
              </Link>
            </Typography>
            <Typography sx={{ fontFamily: "var(--font-space-mono), monospace", fontSize: "1.8rem", color: "warning.main" }}>
              {m.winner.average.toFixed(1)}
            </Typography>
          </Stack>
          <Typography variant="body2" color="text.secondary">
            {m.inProgress ? "Leading so far. " : ""}
            {m.winner.votes} ratings across {m.winner.matches} match{m.winner.matches === 1 ? "" : "es"}.
          </Typography>
          {m.podium.length > 1 && (
            <Box component="ol" start={2} sx={{ mt: 1.5, mb: 0, pl: 3 }}>
              {m.podium.slice(1).map((p: AwardRow) => (
                <Typography component="li" variant="body2" key={p.playerId} sx={{ color: "text.secondary" }}>
                  <Link href={playerHref(p.playerId)} style={{ color: "inherit" }}>
                    {p.name}
                  </Link>{" "}
                  {p.average.toFixed(1)}
                </Typography>
              ))}
            </Box>
          )}
        </>
      )}
    </Paper>
  );
}

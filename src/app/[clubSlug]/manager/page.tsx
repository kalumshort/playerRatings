import { Box, Container, Paper, Stack, Typography } from "@mui/material";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import {
  getGroupBySlugServer,
  getManagerSeasonsServer,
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
  FORM_MATCHES,
  MIN_VOTES,
  managerSentence,
  type ManagerSeason,
} from "@/lib/manager/approval";

interface PageProps {
  params: Promise<{ clubSlug: string }>;
  searchParams: Promise<{ season?: string }>;
}

const DATE = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "Europe/London",
});

async function load(clubSlug: string, seasonParam?: string) {
  const group = await getGroupBySlugServer(clubSlug);
  if (!group) return null;
  const season = resolveSeason(seasonParam, archivedClubSeason(group));
  const clubId = String(group.groupClubId ?? group.id);
  const clubName = group.name || group.groupName || "";
  return { group, season, clubId, clubName };
}

export async function generateMetadata({
  params,
  searchParams,
}: PageProps): Promise<Metadata> {
  const { clubSlug } = await params;
  const ctx = await load(clubSlug, (await searchParams).season);
  if (!ctx) return { title: "Club Not Found" };
  const { group, season, clubId, clubName } = ctx;

  // A private club's numbers are for its members; the snippet stays generic.
  const current =
    group.isPublic === true
      ? (await getManagerSeasonsServer(group.id, clubId, season))[0]
      : undefined;
  const lead = current ? managerSentence(current, clubName) : null;

  return {
    title: current
      ? `${clubName} Manager Rating: ${current.name}, Rated by Fans`
      : `${clubName} Manager Rating`,
    description:
      lead ??
      `How ${clubName} fans rate the manager after every match, and how that's changed over the season.`,
    alternates: { canonical: `https://11votes.com/${clubSlug}/manager` },
    ...(isArchivedSeason(season) && { robots: { index: false, follow: true } }),
  };
}

/**
 * The manager approval rating: the fans' verdict on the manager, match by
 * match. Server-rendered, because it's the page a journalist or a fan forum
 * would link to.
 */
export default async function ManagerPage({ params, searchParams }: PageProps) {
  const { clubSlug } = await params;
  const ctx = await load(clubSlug, (await searchParams).season);
  if (!ctx) notFound();
  const { group, season, clubId, clubName } = ctx;

  if (group.isPublic !== true) {
    const userId = await getUserIdFromSession();
    const authorized = userId ? await isGroupMemberServer(group.id, userId) : false;
    if (!authorized) return <PrivateGroupPlaceholder name={group.name} />;
  }

  const managers = await getManagerSeasonsServer(group.id, clubId, season);
  const [current, ...previous] = managers;

  return (
    <>
      <JsonLd
        data={breadcrumbJsonLd([
          { name: "Home", path: "" },
          { name: clubName, path: `/${clubSlug}` },
          { name: "Manager Rating", path: `/${clubSlug}/manager` },
        ])}
      />

      <Container maxWidth="md" sx={{ py: { xs: 3, md: 5 } }}>
        <Box sx={{ mb: 3 }}>
          <Typography variant="h4" component="h1" sx={{ fontWeight: 800, mb: 0.5 }}>
            {current ? `${clubName} fans rate ${current.name}` : `${clubName} manager rating`}
          </Typography>
          <Typography color="text.secondary">
            Fans rate the manager out of 10 alongside the players after every
            match. This is every one of those verdicts this season.
          </Typography>
        </Box>

        {!current ? (
          <Paper sx={{ p: 3, textAlign: "center" }}>
            <Typography color="text.secondary">
              No manager ratings yet this season. Rate the manager with the XI
              after the next match.
            </Typography>
          </Paper>
        ) : (
          <Stack spacing={4}>
            <ManagerBlock m={current} clubSlug={clubSlug} season={season} />
            {previous.map((m) => (
              <Box key={m.coachId}>
                <Typography variant="h6" component="h2" sx={{ fontWeight: 800, mb: 1.5 }}>
                  Earlier this season: {m.name}
                </Typography>
                <ManagerBlock m={m} clubSlug={clubSlug} season={season} compact />
              </Box>
            ))}
          </Stack>
        )}
      </Container>
    </>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <Box sx={{ flex: 1, minWidth: 120 }}>
      <Typography variant="overline" sx={{ display: "block", color: "text.secondary" }}>
        {label}
      </Typography>
      <Typography sx={{ fontFamily: "var(--font-space-mono), monospace", fontSize: "2.2rem", lineHeight: 1.1 }}>
        {value}
      </Typography>
      {note && (
        <Typography variant="caption" sx={{ color: "text.secondary" }}>
          {note}
        </Typography>
      )}
    </Box>
  );
}

function ManagerBlock({
  m,
  clubSlug,
  season,
  compact = false,
}: {
  m: ManagerSeason;
  clubSlug: string;
  season: string;
  compact?: boolean;
}) {
  const trend =
    m.trend === null || m.trend === 0
      ? undefined
      : `${m.trend > 0 ? "▲ up" : "▼ down"} ${Math.abs(m.trend).toFixed(1)} on before`;

  return (
    <Stack spacing={2}>
      {!compact && (
        <Paper sx={{ p: { xs: 2, md: 3 } }}>
          {m.seasonAverage === null ? (
            <Typography color="text.secondary">
              {m.totalVotes} vote{m.totalVotes === 1 ? "" : "s"} so far. The
              rating shows once {MIN_VOTES} fans have voted.
            </Typography>
          ) : (
            <>
              <Stack direction="row" spacing={3} sx={{ flexWrap: "wrap", rowGap: 2 }}>
                <Stat label="Season" value={m.seasonAverage.toFixed(1)} />
                {m.formAverage !== null && (
                  <Stat
                    label={`Last ${Math.min(FORM_MATCHES, m.matches.length)}`}
                    value={m.formAverage.toFixed(1)}
                    note={trend}
                  />
                )}
              </Stack>
              <Typography variant="body2" sx={{ color: "text.secondary", mt: 1.5 }}>
                Based on {m.totalVotes} votes across {m.matches.length} match
                {m.matches.length === 1 ? "" : "es"}.
              </Typography>
            </>
          )}
        </Paper>
      )}

      <Paper sx={{ p: { xs: 1.5, md: 2 } }}>
        <Box component="ol" sx={{ listStyle: "none", p: 0, m: 0 }}>
          {[...m.matches].reverse().map((row) => {
            const thin = row.votes < MIN_VOTES;
            return (
              <Box
                component="li"
                key={row.matchId}
                sx={{
                  display: "grid",
                  gridTemplateColumns: { xs: "1fr auto", sm: "64px 1fr 120px auto" },
                  alignItems: "center",
                  columnGap: 1.5,
                  rowGap: 0.5,
                  py: 1,
                  borderBottom: 1,
                  borderColor: "divider",
                  "&:last-of-type": { borderBottom: 0 },
                }}
              >
                <Typography variant="caption" sx={{ color: "text.secondary", display: { xs: "none", sm: "block" } }}>
                  {row.timestamp ? DATE.format(new Date(row.timestamp * 1000)) : ""}
                </Typography>
                <Box sx={{ minWidth: 0 }}>
                  <Link
                    href={withSeasonParam(`/${clubSlug}/fixture/${row.matchId}`, season)}
                    style={{ color: "inherit" }}
                  >
                    {row.home ? "v" : "at"} {row.opponent}
                  </Link>
                  {row.score && (
                    <Typography component="span" variant="caption" sx={{ color: "text.secondary", ml: 1 }}>
                      {row.result} {row.score}
                    </Typography>
                  )}
                </Box>
                <Box
                  aria-hidden
                  sx={{
                    display: { xs: "none", sm: "block" },
                    height: 8,
                    borderRadius: 999,
                    bgcolor: "action.hover",
                    overflow: "hidden",
                  }}
                >
                  <Box
                    sx={{
                      width: `${Math.max(0, Math.min(10, row.average)) * 10}%`,
                      height: "100%",
                      bgcolor: "primary.main",
                      opacity: thin ? 0.4 : 1,
                    }}
                  />
                </Box>
                <Typography sx={{ fontWeight: 700, textAlign: "right", opacity: thin ? 0.6 : 1 }}>
                  {row.average.toFixed(1)}
                  <Typography component="span" variant="caption" sx={{ color: "text.secondary", ml: 0.75 }}>
                    {row.votes} vote{row.votes === 1 ? "" : "s"}
                  </Typography>
                </Typography>
              </Box>
            );
          })}
        </Box>
      </Paper>
    </Stack>
  );
}

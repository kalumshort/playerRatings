import { Box, Container, Paper, Stack, Typography } from "@mui/material";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";

import {
  getClubDirectoryServer,
  getFixtureByIdServer,
  getMatchPlayerRatingsServer,
  getMatchPredictionsServer,
} from "@/lib/firebase/firebase-admin-queries";
import { CURRENT_SEASON } from "@/lib/config/season";
import { buildFanVerdict } from "@/lib/seo/fanVerdict";
import { kickoffLabel } from "@/lib/seo/fixtureMeta";
import { getFixtureState } from "@/lib/utils/football-logic";
import { DERBY_MIN_VOTES, derbySentence, derbySide, type DerbySide } from "@/lib/derby/derby";
import JsonLd from "@/components/seo/JsonLd";
import { breadcrumbJsonLd } from "@/lib/seo/jsonLd";

interface PageProps {
  params: Promise<{ matchId: string }>;
}

/**
 * Both sets of fans on one match. Only for a match between two clubs that both
 * have a hub on 11Votes; anything else is a 404.
 */
const load = cache(async (matchId: string) => {
  if (!/^\d{1,12}$/.test(matchId)) return null;
  const [fixture, directory] = await Promise.all([
    getFixtureByIdServer(matchId, CURRENT_SEASON) as Promise<any>,
    getClubDirectoryServer(),
  ]);
  if (!fixture) return null;
  const byTeam = new Map(directory.clubs.map((c) => [String(c.teamId), c]));
  const homeClub = byTeam.get(String(fixture.teams?.home?.id));
  const awayClub = byTeam.get(String(fixture.teams?.away?.id));
  if (!homeClub || !awayClub) return null;

  const state = getFixtureState(fixture);
  const finished = state === "postmatch";

  const sideData = async (club: typeof homeClub, side: "home" | "away") => {
    const [predictions, ratings] = await Promise.all([
      getMatchPredictionsServer(club.teamId, matchId, CURRENT_SEASON),
      finished ? getMatchPlayerRatingsServer(club.teamId, matchId, CURRENT_SEASON) : Promise.resolve(null),
    ]);
    const verdict = ratings
      ? buildFanVerdict({ fixture, clubId: club.teamId, players: ratings.players, motm: ratings.motm as any })
      : null;
    return derbySide({
      clubId: club.teamId,
      name: club.name,
      slug: club.slug,
      side,
      predictions,
      verdict,
    });
  };

  const [home, away] = await Promise.all([sideData(homeClub, "home"), sideData(awayClub, "away")]);
  return { fixture, home, away, finished, state };
});

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const data = await load((await params).matchId);
  if (!data) return { title: "Match not found", robots: { index: false } };
  const { home, away, fixture } = data;
  const date = kickoffLabel(fixture);
  return {
    title: `${home.name} v ${away.name}: Both Sets of Fans${date ? `, ${date}` : ""}`,
    description:
      derbySentence(home, away) ??
      `How ${home.name} fans and ${away.name} fans called it: predictions, player ratings and each side's Fan Man of the Match.`,
    alternates: { canonical: `https://11votes.com/match/${fixture.id}` },
  };
}

export default async function MatchBothSidesPage({ params }: PageProps) {
  const data = await load((await params).matchId);
  if (!data) notFound();
  const { fixture, home, away, finished, state } = data;
  const score =
    finished || state === "inplay"
      ? `${fixture.goals?.home ?? 0}–${fixture.goals?.away ?? 0}`
      : null;
  const date = kickoffLabel(fixture);
  const sentence = derbySentence(home, away);

  return (
    <>
      <JsonLd
        data={breadcrumbJsonLd([
          { name: "Home", path: "" },
          { name: `${home.name} v ${away.name}`, path: `/match/${fixture.id}` },
        ])}
      />
      <Container maxWidth="md" sx={{ py: { xs: 3, md: 5 } }}>
        <Typography variant="overline" sx={{ color: "primary.main" }}>
          Both sets of fans{date ? ` · ${date}` : ""}
        </Typography>
        <Typography variant="h4" component="h1" sx={{ fontWeight: 800, mb: 0.5 }}>
          {home.name} {score ?? "v"} {away.name}
        </Typography>
        <Typography color="text.secondary" sx={{ mb: 3 }}>
          {sentence ?? "Each club's fans vote separately. Here's how both sides see the same match."}
        </Typography>

        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 2 }}>
          <SideCard side={home} other={away.name} matchId={String(fixture.id)} finished={finished} />
          <SideCard side={away} other={home.name} matchId={String(fixture.id)} finished={finished} />
        </Box>

        <Typography variant="caption" component="p" sx={{ color: "text.secondary", mt: 3 }}>
          Splits show once {DERBY_MIN_VOTES} fans on a side have voted.
        </Typography>
      </Container>
    </>
  );
}

function SideCard({
  side,
  other,
  matchId,
  finished,
}: {
  side: DerbySide;
  other: string;
  matchId: string;
  finished: boolean;
}) {
  return (
    <Paper component="section" sx={{ p: { xs: 2, md: 2.5 } }}>
      <Typography variant="h6" component="h2" sx={{ fontWeight: 800, mb: 1.5 }}>
        {side.name} fans
      </Typography>

      <Typography variant="overline" sx={{ display: "block", color: "text.secondary" }}>
        Before kick-off
      </Typography>
      {side.prediction ? (
        <Stack spacing={0.5} sx={{ mb: 2 }}>
          <Bar label={`${side.name} win`} value={side.prediction.own} strong />
          <Bar label="Draw" value={side.prediction.draw} />
          <Bar label={`${other} win`} value={side.prediction.other} />
          <Typography variant="caption" sx={{ color: "text.secondary" }}>
            Based on {side.prediction.total} fans
          </Typography>
        </Stack>
      ) : (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Too few predictions to show a split.
        </Typography>
      )}

      {finished && (
        <>
          <Typography variant="overline" sx={{ display: "block", color: "text.secondary" }}>
            Fan Man of the Match
          </Typography>
          <Typography sx={{ fontWeight: 800, mb: 1.5 }}>
            {side.motm ? `${side.motm.name} · ${side.motm.share}%` : "No votes yet"}
          </Typography>
          {side.top.length > 0 && (
            <>
              <Typography variant="overline" sx={{ display: "block", color: "text.secondary" }}>
                Top rated
              </Typography>
              <Box component="ol" sx={{ m: 0, pl: 2.5, mb: 1.5 }}>
                {side.top.map((p) => (
                  <Typography component="li" variant="body2" key={p.id}>
                    <Link href={`/${side.slug}/players/${p.id}`} style={{ color: "inherit" }}>
                      {p.name}
                    </Link>{" "}
                    {p.average.toFixed(1)}
                  </Typography>
                ))}
              </Box>
            </>
          )}
        </>
      )}

      <Link href={`/${side.slug}/fixture/${matchId}`} style={{ color: "inherit", fontWeight: 700 }}>
        {finished ? `All ${side.name} ratings →` : `Make your call as a ${side.name} fan →`}
      </Link>
    </Paper>
  );
}

function Bar({ label, value, strong = false }: { label: string; value: number; strong?: boolean }) {
  return (
    <Box>
      <Box sx={{ display: "flex", justifyContent: "space-between" }}>
        <Typography variant="body2" sx={{ fontWeight: strong ? 700 : 400 }}>
          {label}
        </Typography>
        <Typography variant="body2" sx={{ fontFamily: "var(--font-space-mono), monospace" }}>
          {value}%
        </Typography>
      </Box>
      <Box sx={{ height: 6, borderRadius: 999, bgcolor: "action.hover", overflow: "hidden" }}>
        <Box sx={{ width: `${value}%`, height: "100%", bgcolor: strong ? "primary.main" : "text.secondary", opacity: strong ? 1 : 0.5 }} />
      </Box>
    </Box>
  );
}

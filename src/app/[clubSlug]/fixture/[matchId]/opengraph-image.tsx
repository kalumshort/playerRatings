import { FALLBACK_CARD, OG_SIZE, renderOgCard, type OgCard } from "@/lib/og/card";
import {
  getFixtureByIdServer,
  getGroupBySlugServer,
  getMatchPlayerRatingsServer,
  getMatchPredictionsServer,
  getSeasonSquadNamesServer,
} from "@/lib/firebase/firebase-admin-queries";
import { archivedClubSeason, resolveSeason } from "@/lib/config/season";
import { buildFanVerdict, isQuotable, shortName } from "@/lib/seo/fanVerdict";
import { kickoffLabel } from "@/lib/seo/fixtureMeta";
import { getFixtureState } from "@/lib/utils/football-logic";
import { hasEnoughVotes } from "@/lib/utils/socialProof";

/**
 * The preview card for every WhatsApp, X and Reddit share of a fixture page.
 * It used to be the two raw crests; now it carries the club's verdict:
 *
 *   before kick-off  "Arsenal fans predict: 64% Arsenal win"
 *   after full time  "Fan MOTM: Saka 8.6"
 *
 * Drawn by the shared renderer in lib/og/card. Private clubs get the matchup
 * only, since the card is public.
 */
export const alt = "Fan verdict on 11Votes";
export const size = OG_SIZE;
export const contentType = "image/png";
// Votes keep arriving after full time; five minutes is fresh enough for a card.
export const revalidate = 300;



async function buildCard(clubSlug: string, matchId: string): Promise<OgCard | null> {
  const group: any = await getGroupBySlugServer(clubSlug);
  const season = resolveSeason(undefined, archivedClubSeason(group));
  const fixture: any = await getFixtureByIdServer(matchId, season);
  if (!fixture) return null;

  const home = fixture.teams?.home?.name ?? "";
  const away = fixture.teams?.away?.name ?? "";
  const clubName = group?.name || group?.groupName || home;
  const date = kickoffLabel(fixture);
  const state = getFixtureState(fixture);
  const matchup =
    state === "prematch"
      ? `${home} v ${away}`
      : `${home} ${fixture.goals?.home ?? 0}–${fixture.goals?.away ?? 0} ${away}`;

  const card: OgCard = {
    eyebrow: state === "postmatch" ? "FULL TIME" : state === "inplay" ? "LIVE" : "BEFORE KICKOFF",
    headline: matchup,
    accent: null,
    bars: [],
    footer: [`${clubName} fans`, date].filter(Boolean).join(" · "),
  };

  if (!group || group.isPublic !== true) return card;

  if (state === "postmatch") {
    const [ratings, squadNames]: any = await Promise.all([
      getMatchPlayerRatingsServer(group.id, matchId, season),
      getSeasonSquadNamesServer(group.groupClubId, season),
    ]);
    const verdict = buildFanVerdict({
      fixture,
      clubId: group.groupClubId,
      players: ratings?.players,
      motm: ratings?.motm,
      squadNames,
    });
    if (isQuotable(verdict)) {
      const motmRow = verdict.motm
        ? verdict.rows.find((r) => r.id === verdict.motm!.id)
        : null;
      const top = verdict.rows.find((r) => !r.isCoach);
      if (verdict.motm) {
        card.accentTone = "gold";
        card.accent = `Fan MOTM: ${shortName(verdict.motm.name)}${
          motmRow ? ` ${motmRow.average.toFixed(1)}` : ""
        }`;
      } else if (top) {
        card.accent = `Top rated: ${shortName(top.name)} ${top.average.toFixed(1)}`;
      }
      const fans = verdict.raters === 1 ? "fan" : "fans";
      card.footer = `Based on ${verdict.raters} ${clubName} ${fans}${date ? ` · ${date}` : ""}`;
    }
    return card;
  }

  if (state === "prematch") {
    const predictions: any = await getMatchPredictionsServer(group.id, matchId, season);
    const r = predictions?.result || {};
    const total = Number(r.totalVotes) || 0;
    if (hasEnoughVotes(total)) {
      const pct = (n: number) => `${Math.round(((Number(n) || 0) / total) * 100)}%`;
      card.bars = [
        { label: home, value: pct(r.home) },
        { label: "Draw", value: pct(r.draw) },
        { label: away, value: pct(r.away) },
      ];
      card.accent = `${clubName} fans have called it`;
      card.footer = `Based on ${total} fans${date ? ` · ${date}` : ""}`;
    } else {
      card.accent = "Make your call before kick-off";
    }
  }
  return card;
}

export default async function Image({
  params,
}: {
  params: Promise<{ clubSlug: string; matchId: string }>;
}) {
  const { clubSlug, matchId } = await params;
  let card: OgCard | null = null;
  try {
    card = await buildCard(clubSlug, matchId);
  } catch (error) {
    console.error("❌ fixture OG image:", error);
  }
  return renderOgCard(card ?? FALLBACK_CARD);
}

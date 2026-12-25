import { ImageResponse } from "next/og";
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
 * Text only, on purpose: remote crest images and Google font fetches are both
 * network calls that can fail a render, and a card that fails is worse than a
 * plain one. Private clubs get the matchup only, since the card is public.
 */
export const alt = "Fan verdict on 11Votes";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
// Votes keep arriving after full time; five minutes is fresh enough for a card.
export const revalidate = 300;

const C = {
  page: "#09090B",
  paper: "#1F1F25",
  sunken: "#121216",
  edge: "rgba(255,255,255,0.10)",
  text: "#FAFAFA",
  muted: "#A1A1AA",
  primary: "#93BFEC",
  lilac: "#B9A3CC",
  gold: "#FFD700",
};

interface Card {
  eyebrow: string;
  headline: string;
  accent: string | null;
  bars: { label: string; pct: number }[];
  footer: string;
}

async function buildCard(clubSlug: string, matchId: string): Promise<Card | null> {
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

  const card: Card = {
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
      const pct = (n: number) => Math.round(((Number(n) || 0) / total) * 100);
      card.bars = [
        { label: home, pct: pct(r.home) },
        { label: "Draw", pct: pct(r.draw) },
        { label: away, pct: pct(r.away) },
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
  let card: Card | null = null;
  try {
    card = await buildCard(clubSlug, matchId);
  } catch (error) {
    console.error("❌ fixture OG image:", error);
  }
  card ??= {
    eyebrow: "11VOTES",
    headline: "Fan player ratings",
    accent: null,
    bars: [],
    footer: "Predict · Pick the XI · Rate every player",
  };

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "64px 72px",
          backgroundColor: C.page,
          backgroundImage:
            // The site card's spotlight, as a top fade: Satori centres
            // "circle at 50% 0%" and it reads as a grey blob.
            "linear-gradient(180deg, rgba(147,191,236,0.20) 0%, #09090B 65%)",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between" }}>
          <div style={{ display: "flex", fontSize: 30, fontWeight: 700, letterSpacing: 8, color: C.primary }}>
            11VOTES
          </div>
          <div style={{ display: "flex", fontSize: 24, fontWeight: 800, letterSpacing: 3, color: C.muted }}>
            {card.eyebrow}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column" }}>
          <div
            style={{
              display: "flex",
              fontSize: card.headline.length > 34 ? 60 : 76,
              fontWeight: 900,
              color: C.text,
              letterSpacing: -2,
              lineHeight: 1.05,
            }}
          >
            {card.headline}
          </div>
          {card.accent && (
            <div
              style={{
                display: "flex",
                fontSize: 56,
                fontWeight: 900,
                color: card.accent.startsWith("Fan MOTM") ? C.gold : C.lilac,
                letterSpacing: -1.5,
                marginTop: 18,
              }}
            >
              {card.accent}
            </div>
          )}
          {card.bars.length > 0 && (
            <div style={{ display: "flex", gap: 16, marginTop: 36 }}>
              {card.bars.map((b) => (
                <div
                  key={b.label}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    flex: 1,
                    padding: "18px 22px",
                    backgroundColor: C.paper,
                    border: `1px solid ${C.edge}`,
                    borderRadius: 12,
                  }}
                >
                  <div style={{ display: "flex", fontSize: 52, fontWeight: 800, color: C.primary }}>
                    {`${b.pct}%`}
                  </div>
                  <div style={{ display: "flex", fontSize: 24, color: C.muted, marginTop: 4 }}>
                    {b.label}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div style={{ display: "flex", fontSize: 28, color: C.muted }}>{card.footer}</div>
      </div>
    ),
    size,
  );
}

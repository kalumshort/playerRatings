import {
  getGroupBySlugServer,
  getManagerSeasonsServer,
  getSeasonConfigServer,
  getSeasonPlayerRatingsServer,
  getSeasonSquadServer,
} from "@/lib/firebase/firebase-admin-queries";
import { getClubFanCount } from "@/lib/gamification/progressQueries";
import { formatSeason } from "@/lib/config/season";
import { WRAPPED_SEASON, isWrappedOpen } from "@/lib/config/wrapped";
import { buildSeasonTable } from "@/lib/seo/playerSeason";
import { clubWrapped } from "@/lib/wrapped/wrapped";
import { FALLBACK_CARD, OG_SIZE, renderOgCard, type OgCard } from "@/lib/og/card";

/** The club's Wrapped card: "Arsenal fans' Player of the Season: Saka 7.9". */
export const alt = "Season Wrapped on 11Votes";
export const size = OG_SIZE;
export const contentType = "image/png";
export const revalidate = 600;

async function buildCard(clubSlug: string): Promise<OgCard | null> {
  const group: any = await getGroupBySlugServer(clubSlug);
  if (!group) return null;
  const clubName = group.name || group.groupName || "";
  const label = formatSeason(WRAPPED_SEASON);
  const open = isWrappedOpen((await getSeasonConfigServer()).wrappedOpensAt);
  const base: OgCard = {
    eyebrow: `SEASON WRAPPED ${label}`,
    headline: `${clubName} fans' season`,
    accent: open ? "Player of the Season, and yours" : "Opens on the final day",
    bars: [],
    footer: "11votes.com",
  };
  if (!open || group.isPublic !== true) return base;

  const clubId = String(group.groupClubId ?? group.id);
  const [squad, ratings, managers, fans] = await Promise.all([
    getSeasonSquadServer(clubId, WRAPPED_SEASON),
    getSeasonPlayerRatingsServer(group.id, WRAPPED_SEASON),
    getManagerSeasonsServer(group.id, clubId, WRAPPED_SEASON),
    getClubFanCount(group.id, WRAPPED_SEASON),
  ]);
  const club = clubWrapped({ rows: buildSeasonTable({ ratings, squad }), manager: managers[0], fans });
  if (!club.playerOfSeason) return base;

  const bars = [{ label: "Fan rating", value: club.playerOfSeason.average.toFixed(1) }];
  if (club.manager) bars.push({ label: `${club.manager.name.split(" ").pop()}, manager`, value: club.manager.average.toFixed(1) });
  return {
    eyebrow: `SEASON WRAPPED ${label}`,
    headline: `${clubName} fans' Player of the Season`,
    accent: club.playerOfSeason.name,
    accentTone: "gold",
    bars,
    footer: `${club.fans.toLocaleString()} fans took part · 11votes.com`,
  };
}

export default async function Image({ params }: { params: Promise<{ clubSlug: string }> }) {
  const { clubSlug } = await params;
  let card: OgCard | null = null;
  try {
    card = await buildCard(clubSlug);
  } catch (error) {
    console.error("❌ wrapped OG image:", error);
  }
  return renderOgCard(card ?? FALLBACK_CARD);
}

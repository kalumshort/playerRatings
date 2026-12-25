import { getGroupBySlugServer, getManagerSeasonsServer } from "@/lib/firebase/firebase-admin-queries";
import { archivedClubSeason, resolveSeason } from "@/lib/config/season";
import { FALLBACK_CARD, OG_SIZE, renderOgCard, type OgCard } from "@/lib/og/card";
import { FORM_MATCHES } from "@/lib/manager/approval";

/**
 * The manager approval card: "Arsenal fans rate Arteta 7.4", with the season
 * and recent-form figures as tiles. The number journalists and fan accounts
 * quote, as an image they can post.
 */
export const alt = "Manager rating by the fans, on 11Votes";
export const size = OG_SIZE;
export const contentType = "image/png";
export const revalidate = 600;

async function buildCard(clubSlug: string): Promise<OgCard | null> {
  const group: any = await getGroupBySlugServer(clubSlug);
  if (!group) return null;
  const clubName = group.name || group.groupName || "";
  const base: OgCard = {
    eyebrow: "MANAGER RATING",
    headline: `${clubName} manager rating`,
    accent: "Rated by the fans after every match",
    bars: [],
    footer: `${clubName} fans`,
  };
  if (group.isPublic !== true) return base;

  const season = resolveSeason(undefined, archivedClubSeason(group));
  const [m] = await getManagerSeasonsServer(
    group.id,
    String(group.groupClubId ?? group.id),
    season,
  );
  if (!m || m.seasonAverage === null) return base;

  const surname = m.name.split(" ").pop() || m.name;
  const bars = [{ label: "This season", value: m.seasonAverage.toFixed(1) }];
  if (m.formAverage !== null) {
    const arrow = m.trend ? (m.trend > 0 ? " ▲" : " ▼") : "";
    bars.push({
      label: `Last ${Math.min(FORM_MATCHES, m.matches.length)} matches`,
      value: `${m.formAverage.toFixed(1)}${arrow}`,
    });
  }
  return {
    eyebrow: "MANAGER RATING",
    headline: `${clubName} fans rate ${surname}`,
    accent: null,
    bars,
    footer: `Based on ${m.totalVotes} votes across ${m.matches.length} matches`,
  };
}

export default async function Image({ params }: { params: Promise<{ clubSlug: string }> }) {
  const { clubSlug } = await params;
  let card: OgCard | null = null;
  try {
    card = await buildCard(clubSlug);
  } catch (error) {
    console.error("❌ manager OG image:", error);
  }
  return renderOgCard(card ?? FALLBACK_CARD);
}

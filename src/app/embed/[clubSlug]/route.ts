import {
  getClubFixtureSummariesServer,
  getFixtureByIdServer,
  getGroupBySlugServer,
  getMatchPlayerRatingsServer,
  getSeasonSquadNamesServer,
} from "@/lib/firebase/firebase-admin-queries";
import { CURRENT_SEASON } from "@/lib/config/season";
import { buildFanVerdict } from "@/lib/seo/fanVerdict";
import { embedHtml, latestFinished } from "@/lib/embed/widget";

/**
 * The embeddable "Fan ratings by 11Votes" card for fan blogs:
 *   <iframe src="https://11votes.com/embed/arsenal" width="360" height="420"></iframe>
 *
 * A route handler rather than a page, so none of the site's header, footer or
 * scripts load inside someone else's site. Public hubs only.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ clubSlug: string }> },
) {
  const { clubSlug } = await params;
  const group: any = await getGroupBySlugServer(clubSlug);
  if (!group || group.isPublic !== true || group.groupType !== "club") {
    return new Response("Not found", { status: 404 });
  }
  const clubId = String(group.groupClubId ?? group.id);
  const clubName = String(group.name || group.groupName || "");

  const summaries = await getClubFixtureSummariesServer(clubId, CURRENT_SEASON);
  const latest = latestFinished(summaries);

  let verdict = null;
  let fixture: any = null;
  if (latest) {
    const [full, ratings, squadNames] = await Promise.all([
      getFixtureByIdServer(latest.id, CURRENT_SEASON),
      getMatchPlayerRatingsServer(String(group.id), latest.id, CURRENT_SEASON),
      getSeasonSquadNamesServer(clubId, CURRENT_SEASON),
    ]);
    fixture = full ?? latest;
    verdict = buildFanVerdict({
      fixture,
      clubId,
      players: ratings?.players,
      motm: ratings?.motm as any,
      squadNames,
    });
  }

  const html = embedHtml({ clubName, clubSlug, fixture, verdict });
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "public, s-maxage=600, stale-while-revalidate=3600",
    },
  });
}

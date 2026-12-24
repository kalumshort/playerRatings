import { NextResponse } from "next/server";

import { buildClubCalendar } from "@/lib/calendar/ics";
import { CURRENT_SEASON } from "@/lib/config/season";
import {
  getFixturesByClubServer,
  getGroupBySlugServer,
} from "@/lib/firebase/firebase-admin-queries";

// Finished matches older than this drop off, so the feed stays small and a
// new subscriber's calendar isn't filled with last season.
const KEEP_PAST_SECONDS = 30 * 24 * 60 * 60;

/**
 * /{club}/calendar.ics: the club's fixtures, subscribed to from the schedule
 * page. Public clubs only: a calendar URL is easily shared, and there's no
 * session on a calendar app's request to check membership against.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ clubSlug: string }> },
) {
  const { clubSlug } = await params;
  const group = await getGroupBySlugServer(clubSlug);
  if (!group || group.isPublic !== true || !group.groupClubId) {
    return new NextResponse("Not found", { status: 404 });
  }

  const now = Math.floor(Date.now() / 1000);
  const fixtures = (
    await getFixturesByClubServer(String(group.groupClubId), CURRENT_SEASON)
  )
    .filter((f: any) => Number(f.fixture?.timestamp) >= now - KEEP_PAST_SECONDS)
    .sort((a: any, b: any) => a.fixture.timestamp - b.fixture.timestamp);

  const body = buildClubCalendar({
    clubName: group.name,
    clubSlug,
    fixtures: fixtures as any,
    nowSeconds: now,
  });

  return new NextResponse(body, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `inline; filename="${clubSlug}-11votes.ics"`,
      // Calendar apps poll; an hour at the CDN keeps that off Firestore.
      "Cache-Control": "public, max-age=3600, s-maxage=3600",
    },
  });
}

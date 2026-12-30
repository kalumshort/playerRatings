import { NextResponse } from "next/server";
import { getClubHomeFixturesServer } from "@/lib/firebase/firebase-admin-queries";
import { SELECTABLE_SEASONS } from "@/lib/config/season";

/**
 * A club's fixture list, trimmed, for the browser. Read straight from Firestore
 * it's about 56 docs and 1 MB on every page load; here it's one read a minute
 * for everybody. Fixtures are public, so there's nothing to check but the ids.
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ clubId: string }> },
) {
  const { clubId } = await params;
  const season = new URL(req.url).searchParams.get("season") ?? "";

  // Both end up in a cache key, so nothing made up gets that far.
  if (!/^\d{1,7}$/.test(clubId) || !(SELECTABLE_SEASONS as readonly string[]).includes(season)) {
    return NextResponse.json({ error: "Unknown club or season" }, { status: 400 });
  }

  const fixtures = await getClubHomeFixturesServer(clubId, season);
  return NextResponse.json(
    { fixtures },
    {
      headers: {
        // An empty list can be a failed read, so that isn't kept.
        "Cache-Control": fixtures.length ? "public, max-age=30, s-maxage=60" : "no-store",
      },
    },
  );
}

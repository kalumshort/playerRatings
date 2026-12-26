"use client";

import { useRef } from "react";
import { useDispatch } from "react-redux";

import type { AppDispatch } from "@/lib/redux/store";
import { fetchTeamSquad } from "@/lib/redux/slices/squadSlice";
import { setInitialFixtures } from "@/lib/redux/slices/fixturesSlice";
import { fetchAllPlayersSeasonOverallRating } from "@/lib/redux/actions/ratingsActions";

/**
 * Seeds the store with data the server already read, during render (the
 * GroupClientInitializer pattern), so the page's lists render on the server
 * and don't flash a skeleton after hydration. The fetch thunks skip when their
 * data is present, so DataInitializer doesn't read it all again.
 */
export default function ClubDataSeed({
  clubId,
  groupId,
  season,
  squad,
  seasonRatings,
  fixtures,
}: {
  clubId: string;
  groupId: string;
  season: string;
  squad?: any;
  seasonRatings?: Record<string, any> | null;
  /** A trimmed list (slimFixtures); the full one is fetched after hydration. */
  fixtures?: any[] | null;
}) {
  const dispatch = useDispatch<AppDispatch>();
  const seeded = useRef(false);

  if (!seeded.current) {
    seeded.current = true;
    if (squad) {
      dispatch(
        fetchTeamSquad.fulfilled(
          { clubId, year: season, data: squad },
          "server-seed",
          { squadId: clubId, currentYear: season },
        ),
      );
    }
    if (fixtures) {
      dispatch(setInitialFixtures({ clubId, year: season, fixtures, slim: true }));
    }
    if (seasonRatings) {
      dispatch(
        fetchAllPlayersSeasonOverallRating.fulfilled(
          { groupId, season, players: seasonRatings },
          "server-seed",
          { groupId, currentYear: season },
        ),
      );
    }
  }
  return null;
}

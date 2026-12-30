"use client";

import { useEffect } from "react";
import { useDispatch, useSelector } from "react-redux";
import { usePathname, useSearchParams } from "next/navigation";

import { RootState, AppDispatch } from "@/lib/redux/store";
import { fetchFixtures } from "@/lib/redux/slices/fixturesSlice";
import { fetchTeamSquad } from "@/lib/redux/slices/squadSlice";
import { fetchAllPlayersSeasonOverallRating } from "@/lib/redux/actions/ratingsActions";
import {
  fetchUserSeasonMatches,
  userSeasonMatchesKey,
} from "@/lib/redux/actions/userActions";
import { setCurrentYear } from "@/lib/redux/slices/globalSlice";
import { resolveSeason } from "@/lib/config/season";
import { useAuth } from "@/context/AuthContext";

interface DataInitializerProps {
  clubId: string;
  groupId?: string;
  /**
   * Season to load when there's no `?season=`. Archived clubs pass their last
   * active season so the page lands on data instead of an empty current season.
   */
  defaultSeason?: string | null;
}

export default function DataInitializer({
  clubId,
  groupId,
  defaultSeason,
}: DataInitializerProps) {
  const dispatch = useDispatch<AppDispatch>();
  const { userId } = useAuth();

  // The single client-side reader of ?season=. Layouts don't get searchParams, so
  // this component owns it and mirrors the result into Redux for everything else.
  // It renders null, so the Suspense boundary it needs costs nothing.
  const searchParams = useSearchParams();
  const currentYear = resolveSeason(searchParams.get("season"), defaultSeason);

  // A match page shows one match: its own fixture, ratings and picks, which it
  // loads itself. Season-wide data waits until a page that shows it.
  const onMatchPage = /^\/[^/]+\/fixture\//.test(usePathname() ?? "");

  // 1. Guarded selectors: Ensure we don't try to access nested state if IDs are missing
  const hasFixtures = useSelector(
    (state: RootState) =>
      clubId &&
      currentYear &&
      !!state.fixtures.complete[`${clubId}_${currentYear}`],
  );
  const hasSquad = useSelector(
    (state: RootState) =>
      clubId &&
      currentYear &&
      !!state.teamSquads.byClubId[clubId]?.[currentYear],
  );
  const hasSeasonRatings = useSelector((state: RootState) => {
    if (!groupId || !currentYear) return false;
    const bucket = state.playerRatings.byGroupId[groupId];
    // Ratings cached for a different season must not be reused
    return !!bucket?.players && bucket.season === currentYear;
  });
  const hasUserMatches = useSelector((state: RootState) => {
    if (!groupId || !currentYear) return false;
    return (
      state.userData.matchesSeasonKey ===
      userSeasonMatchesKey(groupId, currentYear)
    );
  });

  // Mirror the active season into Redux so the year-aware selectors
  // (fixturesSelectors, squadSelectors) follow the switcher.
  useEffect(() => {
    dispatch(setCurrentYear(currentYear));
  }, [currentYear, dispatch]);

  useEffect(() => {
    // 2. Strict Guard: Stop if critical path variables are missing
    // This prevents dispatching actions with 'undefined' IDs during hydration
    if (!clubId || !currentYear) {
      console.warn(
        "[DataInitializer] Skipping: Missing clubId or currentYear",
        { clubId, currentYear },
      );
      return;
    }

    // 3. Fetch Squad
    if (!hasSquad) {
      dispatch(fetchTeamSquad({ squadId: clubId, currentYear }));
    }

    if (onMatchPage) return;

    // 4. Fetch Fixtures
    if (!hasFixtures) {
      dispatch(fetchFixtures({ clubId, currentYear }));
    }

    // 5. Fetch Ratings (Only if groupId exists)
    if (groupId && !hasSeasonRatings) {
      dispatch(fetchAllPlayersSeasonOverallRating({ groupId, currentYear }));
    }

    // 6. Fetch the user's own per-match progress for the whole season, so the
    // schedule can show what's already been rated/predicted. Signed-in only —
    // a guest has nothing to read and the rules would reject the query.
    if (userId && groupId && !hasUserMatches) {
      dispatch(fetchUserSeasonMatches({ groupId, season: currentYear }));
    }
  }, [
    clubId,
    currentYear,
    groupId,
    userId,
    onMatchPage,
    hasFixtures,
    hasSquad,
    hasSeasonRatings,
    hasUserMatches,
    dispatch,
  ]);

  return null;
}

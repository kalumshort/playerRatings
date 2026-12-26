"use client";

import React from "react";
import { useSelector } from "react-redux";

import { Box, Grid } from "@mui/material";
import {
  selectActiveClubFixturesLoaded,
  selectFixturesLoading,
} from "@/lib/redux/selectors/fixturesSelectors";

import PageSkeleton from "@/components/ui/PageSkeleton";
import LatestFixtureItem from "./Fixture/FixtureHeader/LatestFixtureItem";
import UpcomingFixturesCard from "./Schedule/UpcomingFixturesCard";
import LatestTeamSeasonRating from "./PlayerRatings/LatestTeamSeasonRating";
import FirstCallCard from "./Widgets/FirstCallCard";
import MatchdayCard from "./Widgets/MatchdayCard";

interface GroupHomeClientProps {
  groupId: string;
  /**
   * The club's corner of the league table, rendered on the server.
   *
   * Passed in rather than fetched here: this component reads everything else
   * from Redux, and standings are a server read that has no business being
   * repeated on the client. Null when the club's competition has no table.
   */
  leagueSummary?: React.ReactNode;
  /** Season Wrapped, server-rendered, from the final day until the new season. */
  wrappedCard?: React.ReactNode;
  /** Open transfer polls, server-rendered; null outside the windows. */
  transferCard?: React.ReactNode;
}

export default function GroupHomeClient({
  groupId,
  leagueSummary,
  wrappedCard,
  transferCard,
}: GroupHomeClientProps) {
  const loading = useSelector(selectFixturesLoading);
  // Bucket presence for THIS club+season, not the global `loaded` flag. That
  // flag stays true from the previous season across a switch, so the old
  // `notStarted` heuristic fell through and rendered empty content.
  const activeSeasonLoaded = useSelector(selectActiveClubFixturesLoaded);

  // An in-place skeleton, not <Spinner />: that one is position:fixed / 100vh /
  // z-9999, so switching season blanked the entire app including the header.
  if (!activeSeasonLoaded || loading) {
    return (
      // Same top offset and insets as the loaded page, so nothing shifts when
      // the fixtures arrive.
      <Box sx={{ mt: { xs: 0, md: 4 } }}>
        <Grid container spacing={3}>
          <Grid size={{ xs: 12, md: 8 }}>
            {/* Server-rendered like the table summary, so it's in the HTML
                without waiting on fixtures. */}
            {(wrappedCard || transferCard) && (
              <Box sx={{ px: { xs: 2, md: 0 }, pt: { xs: 2, md: 0 }, mb: 3, display: "flex", flexDirection: "column", gap: 3 }}>
                {wrappedCard}
                {transferCard}
              </Box>
            )}
            <PageSkeleton rows={3} />
          </Grid>
          <Grid size={{ xs: 12, md: 4 }}>
            <Box
              sx={{
                display: "flex",
                flexDirection: "column",
                gap: 2,
                px: { xs: 2, md: 0 },
              }}
            >
              {/* The table summary was rendered on the server and is ready
                  now — it has nothing to do with the fixtures this skeleton
                  is waiting for. Holding it back would throw away a read we
                  have already paid for, and keep it out of the server HTML
                  entirely. */}
              {leagueSummary}
              <PageSkeleton rows={1} />
            </Box>
          </Grid>
        </Grid>
      </Box>
    );
  }

  return (
    // No top margin on mobile: the latest fixture is the hero and sits flush
    // under the app bar, the same way the fixture page's header does.
    <Box sx={{ mt: { xs: 0, md: 4 } }}>
      <Grid container spacing={3}>
        {/* --- LEFT COLUMN --- */}
        <Grid size={{ xs: 12, md: 8 }}>
          <Box sx={{ display: "flex", flexDirection: "column", gap: 3 }}>
            {/* Only straight after joining: their first call, before anything
                else. Renders nothing the rest of the time. */}
            <Box
              sx={{
                px: { xs: 2, md: 0 },
                pt: { xs: 2, md: 0 },
                "&:empty": { display: "none" },
              }}
            >
              <FirstCallCard groupId={groupId} />
            </Box>
            {/* Full-bleed, so its squared top corners meet the app bar. */}
            <LatestFixtureItem />
            {/* Everything below the hero is inset on mobile — edge to edge, the
                cards had no breathing room against the screen edges. */}
            <Box
              sx={{
                px: { xs: 2, md: 0 },
                display: "flex",
                flexDirection: "column",
                gap: 3,
              }}
            >
              {wrappedCard}
              {/* What to do about the match above, right now. */}
              <MatchdayCard groupId={groupId} />
              {transferCard}
              <UpcomingFixturesCard count={3} />
            </Box>
          </Box>
        </Grid>

        {/* --- RIGHT COLUMN --- */}
        <Grid size={{ xs: 12, md: 4 }}>
          <Box
            sx={{
              display: "flex",
              flexDirection: "column",
              gap: 2,
              px: { xs: 2, md: 0 },
              position: { md: "sticky" },
              top: 100,
            }}
          >
            {leagueSummary}
            <LatestTeamSeasonRating />
          </Box>
        </Grid>
      </Grid>
    </Box>
  );
}

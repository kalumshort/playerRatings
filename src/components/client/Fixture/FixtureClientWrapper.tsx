"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useDispatch, useSelector } from "react-redux"; // Added useSelector
import { Box, useMediaQuery, useTheme } from "@mui/material";

import { useAuth } from "@/context/AuthContext";

// Redux Actions & Selectors
import { fetchMatchPrediction } from "@/lib/redux/slices/predictionsSlice";
import {
  fetchMatchPlayerRatingsAction,
  matchMotmVotesAction,
} from "@/lib/redux/slices/ratingsSlice";

import FixtureHeader from "./FixtureHeader/FixtureHeader";
import { FixtureListener } from "../Listeners/FixturesListener";
import { UsersMatchDataListener } from "../Listeners/UsersMatchDataListener";
import MobileFixtureContainer from "./MobileFixtureContainer";
import DesktopFixtureHub from "./DesktopFixtureHub";
import { GroupPredictionsListener } from "../Listeners/GroupPredictionsListener";
import { GroupRatingsListener } from "../Listeners/GroupRatingsListener";
import { selectFixtureById } from "@/lib/redux/selectors/fixturesSelectors";
import { isFinished, isLive } from "@/lib/utils/football-logic";
import { FixtureServerDataProvider } from "./FixtureServerData";
import { MatchPulseProvider } from "@/context/MatchPulseProvider";
import { useClubView } from "@/context/ClubViewProvider";

export default function FixtureClientWrapper({
  initialFixture,
  initialPredictions,
  initialRatings,
  initialFullTimeStory = null,
  group,
  matchId,
  currentYear,
}: any) {
  const { user } = useAuth();
  const { isGuestView } = useClubView();
  const dispatch = useDispatch();
  const theme = useTheme();

  // Matches the `md` breakpoint the previous display:none switch used.
  const isDesktop = useMediaQuery(theme.breakpoints.up("md"));
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const groupId = group?.id;
  const clubId = group?.groupClubId;
  const hasHydrated = useRef(false);

  // 1. SELECT LIVE DATA FROM REDUX
  // This selector will trigger a re-render only when the specific matchId data changes
  const liveFixture = useSelector((state: any) =>
    selectFixtureById(state, matchId),
  );

  // Live updates are for members. A visitor to a public club sees the page as
  // it stood when it loaded, because an open page is billed for every update
  // and a public link can bring in any number of them. The score is the
  // exception on the club hubs, which exist to bring visitors in.
  const isMember = !isGuestView;
  const followScore = isMember || !group?.plan;

  // 2. DATA MERGING STRATEGY
  // Use the live fixture from Redux while it's being kept up to date,
  // otherwise fallback to initialFixture (Server Side Props)
  // Spread, not ||: the store's copy can be a trimmed one from the club home's
  // server seed, and the page's own server read has the fields it dropped.
  const fixture = useMemo(
    () => (followScore && liveFixture ? { ...initialFixture, ...liveFixture } : initialFixture),
    [followScore, liveFixture, initialFixture],
  );

  // Seed the store from the server props DURING render, not in an effect.
  // In an effect, the first render (and so the server HTML) had no
  // predictions or ratings in it: the prediction cards rendered "-" and the
  // crowd's verdict never reached a crawler. Same guarded render-phase
  // dispatch as GroupClientInitializer; the ref keeps it to once per page.
  if (!hasHydrated.current) {
    if (initialPredictions) {
      dispatch(
        fetchMatchPrediction({ groupId, matchId, data: initialPredictions }),
      );
    }

    if (initialRatings) {
      dispatch(
        fetchMatchPlayerRatingsAction({
          groupId,
          matchId,
          data: initialRatings.players,
        }),
      );
      dispatch(
        matchMotmVotesAction({ groupId, matchId, data: initialRatings.motm }),
      );
    }

    hasHydrated.current = true;
  }

  const serverData = useMemo(
    () => ({ fullTimeStory: initialFullTimeStory }),
    [initialFullTimeStory],
  );

  // Derived state based on the merged fixture
  const isPreMatch = ["NS", "TBD"].includes(fixture?.fixture?.status?.short);
  const showPredictions = isPreMatch;

  // Ratings only exist from 80' onwards, so a pre-match or postponed page has
  // no reason to hold two idle subscriptions open.
  const showRatings = isLive(fixture) || isFinished(fixture);
  const phase = isLive(fixture) ? "live" : isFinished(fixture) ? "finished" : "other";

  return (
    <FixtureServerDataProvider value={serverData}>
    <MatchPulseProvider
      groupId={String(groupId ?? "")}
      matchId={String(matchId)}
      currentYear={String(currentYear)}
      phase={phase}
      isMember={isMember}
    >
    <Box sx={{ width: "100%", pb: 5 }}>
      {/* --- REAL-TIME LISTENERS --- */}
      {followScore && (
        <FixtureListener
          fixtureId={matchId}
          currentYear={currentYear}
          clubId={clubId}
        />
      )}
      {/* Predictions close at kick-off; after that the server's copy is final. */}
      {isMember && isPreMatch && (
        <GroupPredictionsListener
          groupId={groupId}
          matchId={matchId}
          currentYear={currentYear}
        />
      )}
      {isMember && showRatings && (
        <GroupRatingsListener
          groupId={groupId}
          matchId={matchId}
          currentYear={currentYear}
        />
      )}
      {user && groupId && (
        <UsersMatchDataListener
          groupId={groupId}
          matchId={matchId}
          currentYear={currentYear}
        />
      )}

      <Box sx={{ width: "100%" }}>
        {/* 1. HEADER - Uses the live 'fixture' */}
        <Box sx={{ mb: 3 }}>
          <FixtureHeader
            fixture={fixture}
            showDetails={true}
            showScorers={true}
            addClass={"containerMargin"}
          />
        </Box>

        {/*
          Two phases, because three things are in tension: the right layout must
          paint before JS runs, the content must exist in the SSR HTML (fixture
          pages are in the sitemap), and only one layout should stay mounted.

          Before hydration we emit both and let the CSS media query pick — the
          original behaviour, correct on first paint and fully server-rendered.
          Once mounted we drop to a single tree, so a phone no longer keeps the
          whole desktop hub alive (recharts, masonry, framer-motion) and
          re-renders it on every Redux tick.
        */}
        {!mounted || isDesktop ? (
          <Box
            sx={{ display: mounted ? "block" : { xs: "none", md: "block" }, px: 2 }}
          >
            <DesktopFixtureHub
              fixture={fixture}
              showPredictions={showPredictions}
              groupId={groupId}
              currentYear={currentYear}
              groupData={group}
            />
          </Box>
        ) : null}

        {!mounted || !isDesktop ? (
          <Box sx={{ display: mounted ? "block" : { xs: "block", md: "none" } }}>
            <MobileFixtureContainer
              fixture={fixture}
              showPredictions={showPredictions}
              groupId={groupId}
              currentYear={currentYear}
              groupData={group}
            />
          </Box>
        ) : null}
      </Box>
    </Box>
    </MatchPulseProvider>
    </FixtureServerDataProvider>
  );
}

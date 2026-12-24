"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useSelector } from "react-redux";
import { Box, Button, IconButton, Paper, Typography } from "@mui/material";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";

import { RootState } from "@/lib/redux/store";
import { selectUpcomingFixtures } from "@/lib/redux/selectors/fixturesSelectors";
import { useClubView } from "@/context/ClubViewProvider";
import { trackEvent } from "@/lib/analytics";
import { clearJustJoined, closesIn, readJustJoined } from "@/lib/onboarding";

/**
 * Onboarding ends in an action: straight after joining, the club home leads
 * with the next match the fan can call, not a page of fixtures to work out.
 *
 * Shown once per join (see lib/onboarding). Hidden if they've already called
 * that match, which happens when they signed up from a pick on its page.
 */
export default function FirstCallCard({ groupId }: { groupId: string }) {
  const params = useParams();
  const clubSlug = params?.clubSlug as string | undefined;
  const { isGuestView } = useClubView();
  const [show, setShow] = useState(false);
  const [now, setNow] = useState<number | null>(null);

  const next = useSelector(selectUpcomingFixtures)[0];
  const matchId = next ? String(next.id) : "";
  const alreadyCalled = useSelector(
    (state: RootState) => Boolean(matchId && state.userData.matches?.[matchId]),
  );

  // Read after mount: the marker lives in sessionStorage, and the clock would
  // differ between the server render and hydration.
  useEffect(() => {
    setShow(readJustJoined() === String(groupId));
    setNow(Date.now());
  }, [groupId]);

  useEffect(() => {
    if (show && next && !alreadyCalled) {
      trackEvent("onboarding_step", { step: "first_call_shown", group_id: groupId });
    }
  }, [show, next, alreadyCalled, groupId]);

  if (!show || isGuestView || !next || !clubSlug || alreadyCalled || now === null) {
    return null;
  }

  const home = next.teams?.home?.name;
  const away = next.teams?.away?.name;

  const dismiss = () => {
    clearJustJoined();
    setShow(false);
  };

  return (
    <Paper
      sx={{
        p: 2.5,
        display: "flex",
        alignItems: "center",
        gap: 2,
        border: (t) => `1px solid ${t.palette.primary.main}`,
      }}
    >
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" sx={{ color: "text.secondary", mb: 0.25 }}>
          You&apos;re in. Your first call:
        </Typography>
        <Typography variant="h6" sx={{ fontWeight: 800, lineHeight: 1.2 }}>
          {home} v {away}
        </Typography>
        <Typography variant="caption" sx={{ color: "text.secondary" }}>
          Predictions close in {closesIn(next.fixture.timestamp, now)}
        </Typography>
      </Box>

      <Button
        component={Link}
        href={`/${clubSlug}/fixture/${matchId}`}
        variant="contained"
        disableElevation
        onClick={() => {
          trackEvent("onboarding_step", { step: "first_call_opened", group_id: groupId });
          clearJustJoined();
        }}
        sx={{ borderRadius: 2, flexShrink: 0 }}
      >
        Make your call
      </Button>

      <IconButton
        size="small"
        aria-label="Dismiss"
        onClick={dismiss}
        sx={{ alignSelf: "flex-start", mt: -1, mr: -1 }}
      >
        <CloseRoundedIcon fontSize="small" />
      </IconButton>
    </Paper>
  );
}

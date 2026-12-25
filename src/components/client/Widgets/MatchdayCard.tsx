"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useSelector } from "react-redux";
import { Box, Button, Paper, Stack, Typography, alpha, useTheme } from "@mui/material";
import { visuallyHidden } from "@mui/utils";
import CheckCircleRoundedIcon from "@mui/icons-material/CheckCircleRounded";
import RadioButtonUncheckedRoundedIcon from "@mui/icons-material/RadioButtonUncheckedRounded";

import type { RootState } from "@/lib/redux/store";
import { selectLatestFixture } from "@/lib/redux/selectors/fixturesSelectors";
import { useClubView } from "@/context/ClubViewProvider";
import { withSeasonParam } from "@/lib/config/season";
import { matchdayPlan } from "@/lib/matchday";
import { closesIn, readJustJoined } from "@/lib/onboarding";
import { trackEvent } from "@/lib/analytics";

/**
 * The club home's call to action: one button that follows the match
 * (Predict → Live → Rate → Verdict) and, for a signed-in fan, what they've
 * done in the window that's open.
 *
 * Same fixture as the hero above it (selectLatestFixture), so the card always
 * talks about the match the page is showing.
 */
export default function MatchdayCard({ groupId }: { groupId: string }) {
  const theme = useTheme() as any;
  const params = useParams();
  const clubSlug = params?.clubSlug as string | undefined;
  const { isGuestView, season } = useClubView();
  const fixture = useSelector(selectLatestFixture);
  const matchId = fixture ? String(fixture.fixture?.id ?? fixture.id) : "";
  const matchDoc = useSelector(
    (state: RootState) => (matchId ? (state.userData.matches as any)?.[matchId] : undefined),
  );

  // The clock and the just-joined marker are browser-only; read after mount so
  // the server render and hydration agree.
  const [now, setNow] = useState<number | null>(null);
  const [justJoined, setJustJoined] = useState(false);
  useEffect(() => {
    setNow(Date.now());
    setJustJoined(readJustJoined() === String(groupId));
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, [groupId]);

  const plan = fixture ? matchdayPlan(fixture, matchDoc) : null;

  useEffect(() => {
    if (plan && !justJoined) {
      trackEvent("onboarding_step", { step: `matchday_${plan.stage}_shown`, group_id: groupId });
    }
    // Once per stage, not per render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan?.stage, justJoined, groupId]);

  if (!plan || !clubSlug || !fixture) return null;
  // Straight after joining, FirstCallCard asks the same question; don't ask it
  // twice.
  if (justJoined && plan.stage === "predict" && !plan.steps.some((s) => s.done)) {
    return null;
  }

  const home = fixture.teams?.home?.name;
  const away = fixture.teams?.away?.name;
  const showSteps = !isGuestView;
  const kickoff = Number(fixture.fixture?.timestamp) || 0;

  const subline =
    plan.stage === "predict" && now !== null && kickoff
      ? `Predictions close in ${closesIn(kickoff, now)}`
      : plan.stage === "live"
        ? "Tap your mood and call players hot or cold"
        : plan.stage === "rate"
          ? "Score everyone who featured and crown your Man of the Match"
          : "See how the fans rated every player";

  return (
    <Paper
      sx={{
        ...theme.clay?.card,
        p: { xs: 2, md: 2.5 },
        border: plan.complete
          ? undefined
          : `1px solid ${alpha(theme.palette.primary.main, 0.5)}`,
      }}
    >
      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={2}
        alignItems={{ xs: "stretch", sm: "center" }}
      >
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography
            variant="overline"
            sx={{ display: "block", lineHeight: 1.4, color: "primary.main" }}
          >
            {plan.eyebrow}
          </Typography>
          <Typography variant="h6" sx={{ fontWeight: 800, lineHeight: 1.2 }} noWrap>
            {home} v {away}
          </Typography>
          <Typography variant="caption" sx={{ color: "text.secondary" }}>
            {subline}
          </Typography>

          {showSteps && (
            <Stack
              direction="row"
              component="ul"
              aria-label="Your matchday"
              sx={{ listStyle: "none", p: 0, m: 0, mt: 1.25, flexWrap: "wrap", gap: 1.5 }}
            >
              {plan.steps.map((step) => (
                <Stack
                  key={step.key}
                  component="li"
                  direction="row"
                  alignItems="center"
                  spacing={0.5}
                  sx={{
                    fontSize: "0.8rem",
                    color: step.done ? "text.primary" : "text.secondary",
                  }}
                >
                  {step.done ? (
                    <CheckCircleRoundedIcon sx={{ fontSize: 16, color: "success.main" }} />
                  ) : (
                    <RadioButtonUncheckedRoundedIcon sx={{ fontSize: 16, opacity: 0.6 }} />
                  )}
                  <span>
                    {step.label}
                    <Box component="span" sx={visuallyHidden}>
                      {step.done ? " (done)" : " (to do)"}
                    </Box>
                  </span>
                </Stack>
              ))}
            </Stack>
          )}
        </Box>

        <Button
          component={Link}
          href={withSeasonParam(`/${clubSlug}/fixture/${matchId}`, season)}
          variant={plan.complete ? "outlined" : "contained"}
          disableElevation
          onClick={() =>
            trackEvent("onboarding_step", {
              step: `matchday_${plan.stage}_opened`,
              group_id: groupId,
            })
          }
          sx={{ borderRadius: 2, flexShrink: 0 }}
        >
          {plan.cta}
        </Button>
      </Stack>
    </Paper>
  );
}

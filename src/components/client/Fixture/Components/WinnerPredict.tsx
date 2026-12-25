"use client";

import React, { useState } from "react";
import {
  Box,
  Typography,
  Paper,
  Stack,
  Avatar,
  useTheme,
  Fade,
  CircularProgress,
  Button,
} from "@mui/material";
import { CheckCircleRounded, EmojiEventsRounded } from "@mui/icons-material";
import { useSelector } from "react-redux";
import { motion, AnimatePresence } from "framer-motion";

import { useAuth } from "@/context/AuthContext";
import { RootState } from "@/lib/redux/store";
import { handlePredictWinningTeam } from "@/lib/firebase/client-actions";
import { useClubView } from "@/context/ClubViewProvider";
import useAsyncAction from "@/Hooks/useAsyncAction";
import useGuestPick from "@/Hooks/useGuestPick";
import LockInPickDialog from "@/components/client/Auth/LockInPickDialog";
import { describePendingPicks } from "@/lib/guest/pendingPicks";
import { basedOnFans, hasEnoughVotes } from "@/lib/utils/socialProof";
import { COME_BACK_LINE, winnerCrowdLine } from "@/lib/predictions/crowd";

interface WinnerPredictProps {
  fixture: any;
  groupId: string;
  currentYear: string;
  groupData: any;
  isPreMatch: boolean;
  isGuestView: boolean;
}

export default function WinnerPredict({
  fixture,
  groupId,
  currentYear,
  groupData,
  isPreMatch,
  isGuestView,
}: WinnerPredictProps) {
  const theme = useTheme();
  const { user } = useAuth();

  const matchId = String(fixture.id);

  const usersMatchData = useSelector(
    (state: RootState) => state.userData.matches[matchId],
  );

  const matchPredictions = useSelector(
    (state: RootState) => state.predictions.byGroupId[groupId]?.[matchId],
  );

  const userChoice = usersMatchData?.result;

  // Vote-first: a signed-out fan can pick now and sign up after. The pick is
  // held on their device until they're a member, then saved for real.
  const { canGuestPick, pending: guestPending, savePick } = useGuestPick({
    groupData,
    fixture,
    isPreMatch,
    season: currentYear,
  });
  const guestChoice = guestPending?.winner;
  const selectedChoice = userChoice ?? guestChoice;
  const [lockInOpen, setLockInOpen] = useState(false);

  const showResults =
    (!canGuestPick && (isGuestView || !user)) ||
    !isPreMatch ||
    !!userChoice ||
    !!guestChoice;

  const {
    totalVotes = 0,
    draw = 0,
    away = 0,
    home = 0,
  } = matchPredictions?.result || {};

  const percentages = {
    home: totalVotes > 0 ? (home / totalVotes) * 100 : 0,
    draw: totalVotes > 0 ? (draw / totalVotes) * 100 : 0,
    away: totalVotes > 0 ? (away / totalVotes) * 100 : 0,
  };

  // Which tile is mid-flight, so the spinner lands on the one that was tapped.
  const [pendingChoice, setPendingChoice] = useState<string | null>(null);

  const { run: submitPrediction, pending } = useAsyncAction(
    handlePredictWinningTeam,
    {
      errorMessage: "Couldn't record your pick. Tap to try again.",
      toastId: `winner-${matchId}`,
    },
  );

  // You vs the crowd, once the pick is really in (not a guest's pending one).
  const crowdLine = userChoice
    ? winnerCrowdLine(userChoice, matchPredictions?.result, (side) => fixture.teams[side]?.name ?? side)
    : null;

  // Percentages from a handful of votes mislead ("100% back a win"), so the
  // split only shows once enough fans have called it.
  const showSplit = showResults && hasEnoughVotes(totalVotes);

  const handleWinningTeamPredict = async (choice: string) => {
    if (showResults || pending) return;

    if (canGuestPick) {
      savePick("winner", { winner: choice as "home" | "draw" | "away" });
      setLockInOpen(true);
      return;
    }

    if (!user || !groupId) return;

    setPendingChoice(choice);
    try {
      await submitPrediction({
        matchId,
        choice: choice as "home" | "draw" | "away",
        groupId,
        userId: user.uid,
        currentYear,
      });
    } finally {
      setPendingChoice(null);
    }
  };

  return (
    <Paper
      sx={{
        p: 2.5,
        textAlign: "center",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "space-between",
      }}
    >
      {/* --- HEADER --- */}
      <Stack direction="row" spacing={1} alignItems="center">
        <EmojiEventsRounded color="primary" sx={{ fontSize: 20 }} />
        <Typography
          variant="h4"
          sx={{
            letterSpacing: 1.5,
            fontWeight: 900,
            fontSize: "0.75rem",
          }}
        >
          WINNER CONSENSUS
        </Typography>
      </Stack>

      {/* --- OPTIONS GRID --- */}
      <Stack
        direction="row"
        spacing={2}
        sx={{
          width: "100%",
          my: 2, // Margin to keep it away from header/footer
          alignItems: "center", // Vertically center the row
          justifyContent: "center",
          // Belt-and-braces with the ref guard in useAsyncAction: stop a second
          // tile being tapped while the first vote is still in flight.
          pointerEvents: pending ? "none" : undefined,
        }}
      >
        {(["home", "draw", "away"] as const).map((type) => {
          const isSelected = selectedChoice === type;
          const pct = percentages[type];

          return (
            <Box
              key={type}
              component={motion.div}
              layout
              onClick={() => handleWinningTeamPredict(type)}
              // Primary voting control — it was a plain div, so keyboard users
              // couldn't reach it and screen readers announced nothing.
              role={showResults ? undefined : "button"}
              tabIndex={showResults ? undefined : 0}
              aria-label={
                type === "draw"
                  ? "Predict a draw"
                  : `Predict ${fixture.teams[type]?.name} to win`
              }
              aria-pressed={showResults ? undefined : isSelected}
              aria-busy={pendingChoice === type || undefined}
              onKeyDown={(e: React.KeyboardEvent) => {
                if (showResults) return;
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  handleWinningTeamPredict(type);
                }
              }}
              sx={(theme: any) => ({
                "&:focus-visible": {
                  outline: `2px solid ${theme.palette.primary.main}`,
                  outlineOffset: 2,
                },
                // flex: 1 makes them equal width, but we remove the height stretch
                flex: 1,
                position: "relative",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                cursor: showResults ? "default" : "pointer",
                borderRadius: "20px",
                overflow: "hidden",
                // Reduced height to prevent vertical "bigness"
                py: 2,
                px: 1,
                transition: "all 0.2s ease",

                ...(showResults || isSelected
                  ? theme.clay?.box
                  : theme.clay?.button),

                border: isSelected
                  ? `2px solid ${theme.palette.primary.main}`
                  : `1px solid ${theme.palette.divider}`,

                "&:hover": !showResults && {
                  transform: "translateY(-4px)",
                  borderColor: theme.palette.primary.main,
                },
              })}
            >
              {showSplit && (
                <Box
                  sx={{
                    position: "absolute",
                    bottom: 0,
                    left: 0,
                    width: "100%",
                    height: `${pct}%`,
                    bgcolor: isSelected
                      ? `${theme.palette.primary.main}20`
                      : "action.hover",
                    transition: "height 1s cubic-bezier(0.4, 0, 0.2, 1)",
                    zIndex: 0,
                  }}
                />
              )}

              {pendingChoice === type && (
                <Box
                  sx={{
                    position: "absolute",
                    inset: 0,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    bgcolor: (t) => `${t.palette.background.paper}CC`,
                    zIndex: 2,
                  }}
                >
                  <CircularProgress size={24} thickness={5} />
                </Box>
              )}

              <Box sx={{ zIndex: 1, textAlign: "center", width: "100%" }}>
                {type === "draw" ? (
                  <Box
                    sx={{
                      width: 40,
                      height: 40,
                      mb: 1,
                      mx: "auto",
                      borderRadius: "50%",
                      bgcolor: "background.paper",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontWeight: 900,
                      fontSize: "1.1rem",
                      color: "text.secondary",
                      border: "1px solid rgba(0,0,0,0.1)",
                    }}
                  >
                    X
                  </Box>
                ) : (
                  <Avatar
                    src={fixture.teams[type].logo}
                    alt=""
                    variant="rounded"
                    sx={{
                      width: 40,
                      height: 40,
                      mb: 1,
                      mx: "auto",
                      filter:
                        showResults && !showSplit
                          ? "grayscale(1)"
                          : "none",
                    }}
                  />
                )}

                <Typography
                  variant="caption"
                  sx={{
                    fontWeight: 900,
                    display: "block",
                    fontSize: "0.65rem",
                    color: "text.secondary",
                  }}
                >
                  {type.toUpperCase()}
                </Typography>

                <AnimatePresence>
                  {showResults && (
                    <motion.div
                      initial={{ opacity: 0, scale: 0.5 }}
                      animate={{ opacity: 1, scale: 1 }}
                    >
                      <Typography
                        variant="h5"
                        sx={{
                          fontSize: "1.1rem",
                          fontWeight: 900,
                          mt: 0.5,
                          color: isSelected ? "primary.main" : "text.primary",
                        }}
                      >
                        {showSplit ? `${Math.round(pct)}%` : "-"}
                      </Typography>
                    </motion.div>
                  )}
                </AnimatePresence>
              </Box>
            </Box>
          );
        })}
      </Stack>

      {/* --- FOOTER --- */}
      <Box sx={{ minHeight: "24px" }}>
        {showResults && (
          <Fade in timeout={800}>
            <Stack spacing={0.75} alignItems="center">
              {userChoice ? (
                <Stack direction="row" spacing={1} alignItems="center">
                  <CheckCircleRounded color="primary" sx={{ fontSize: 16 }} />
                  <Typography
                    variant="caption"
                    color="primary"
                    sx={{ fontWeight: 800, fontSize: "0.7rem" }}
                  >
                    Locked in:{" "}
                    {userChoice === "draw"
                      ? "a draw"
                      : fixture.teams[userChoice]?.name}
                  </Typography>
                </Stack>
              ) : guestChoice ? (
                <Stack direction="row" spacing={1} alignItems="center">
                  <Typography
                    variant="caption"
                    sx={{ color: "text.secondary", fontSize: "0.7rem" }}
                  >
                    Your pick isn&apos;t counted yet.
                  </Typography>
                  <Button
                    size="small"
                    variant="contained"
                    disableElevation
                    onClick={() => setLockInOpen(true)}
                    sx={{ borderRadius: 2, py: 0.25, fontSize: "0.7rem" }}
                  >
                    Lock it in
                  </Button>
                </Stack>
              ) : (
                !user &&
                !canGuestPick && (
                  <Typography
                    variant="caption"
                    sx={{ opacity: 0.6, fontSize: "0.7rem" }}
                  >
                    Sign in to vote.
                  </Typography>
                )
              )}
              {crowdLine && (
                <Typography
                  variant="caption"
                  sx={{ color: "text.primary", fontWeight: 700, fontSize: "0.7rem" }}
                >
                  {crowdLine}
                </Typography>
              )}
              {userChoice && isPreMatch && (
                <Typography
                  variant="caption"
                  sx={{ color: "text.secondary", fontSize: "0.65rem" }}
                >
                  {COME_BACK_LINE}
                </Typography>
              )}
              <Typography
                variant="caption"
                sx={{ color: "text.secondary", fontSize: "0.65rem" }}
              >
                {basedOnFans(totalVotes)}
              </Typography>
            </Stack>
          </Fade>
        )}
      </Box>

      {canGuestPick && guestChoice && (
        <LockInPickDialog
          open={lockInOpen}
          onClose={() => setLockInOpen(false)}
          group={{ id: String(groupId), name: groupData?.name ?? "the club" }}
          matchId={matchId}
          source="winner"
          pickSummary={describePendingPicks(guestPending, fixture.teams)}
        />
      )}
    </Paper>
  );
}

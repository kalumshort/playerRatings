"use client";

import React, { useState, useMemo } from "react";
import {
  Box,
  Paper,
  Typography,
  Stack,
  Button,
  Popover,
  IconButton,
  Avatar,
  useTheme,
} from "@mui/material";
import {
  InfoOutlined,
  VisibilityRounded,
  CheckCircleRounded,
  StarRounded,
  HourglassEmptyRounded,
} from "@mui/icons-material";
import { useSelector } from "react-redux";
import { motion, AnimatePresence } from "framer-motion";

import { handlePredictPreMatchMotm } from "@/lib/firebase/client-actions";
import { useAuth } from "@/context/AuthContext";
import { RootState } from "@/lib/redux/store";
import PlayersSelect from "../../Widgets/PlayersSelect";
import { selectActiveSquadMapped } from "@/lib/redux/selectors/squadSelectors";
import { useClubView } from "@/context/ClubViewProvider";
import { AsyncButton } from "@/components/ui/AsyncButton";
import useAsyncAction from "@/Hooks/useAsyncAction";
import useGuestPick from "@/Hooks/useGuestPick";
import LockInPickDialog from "@/components/client/Auth/LockInPickDialog";
import { describePendingPicks } from "@/lib/guest/pendingPicks";
import { basedOnFans, hasEnoughVotes } from "@/lib/utils/socialProof";

interface PreMatchMOTMProps {
  fixture: any;
  groupId: string;
  currentYear: string;
  groupData: any;
  isPreMatch: boolean;
  isGuestView: boolean;
}

export default function PreMatchMOTM({
  fixture,
  groupId,
  currentYear,
  groupData,
  isPreMatch,
  isGuestView,
}: PreMatchMOTMProps) {
  const theme = useTheme() as any;
  const { user } = useAuth();

  const matchId = String(fixture.id);

  const activeSquad = useSelector((state: RootState) =>
    selectActiveSquadMapped(state, groupData.groupClubId, currentYear),
  );

  const matchPredictions = useSelector(
    (state: RootState) => state.predictions.byGroupId[groupId]?.[matchId],
  );
  const usersMatchData = useSelector(
    (state: RootState) => state.userData?.matches?.[matchId],
  );

  const storedUsersPlayerToWatch = usersMatchData?.preMatchMotm;

  const [selectedPlayer, setSelectedPlayer] = useState("");
  const [anchorEl, setAnchorEl] = useState<HTMLButtonElement | null>(null);

  // Vote-first: a signed-out fan picks now and signs up after. The pick is
  // held on their device and saved once they're a member.
  const {
    canGuestPick,
    pending: guestPending,
    savePick,
  } = useGuestPick({
    groupData,
    fixture,
    isPreMatch,
    season: currentYear,
  });
  const guestWatch = guestPending?.playerToWatch;
  const [lockInOpen, setLockInOpen] = useState(false);
  const totalVotes = Number(matchPredictions?.preMatchMotmVotes) || 0;

  const result = useMemo(() => {
    const votes = matchPredictions?.preMatchMotm || {};
    const total = Number(matchPredictions?.preMatchMotmVotes) || 0;
    if (total <= 0 || !activeSquad) return [];

    return Object.entries(votes)
      .map(([pId, v]: [string, any]) => ({
        playerId: pId,
        name: activeSquad[pId]?.name || "Unknown",
        percentage: Math.round((v / total) * 100),
        votes: v,
      }))
      .sort((a, b) => b.votes - a.votes);
  }, [matchPredictions, activeSquad]);

  // One fan's pick isn't the crowd's. Below the threshold, invite fans to be
  // first instead of crowning a lone vote at 100%.
  const topPlayer = hasEnoughVotes(totalVotes) ? result[0] : undefined;

  const { run: submitMotm, pending: isSubmitting } = useAsyncAction(
    handlePredictPreMatchMotm,
    {
      successMessage: "Player to watch locked in.",
      errorMessage: "Couldn't lock in your player to watch. Try again.",
      toastId: `prematch-motm-${matchId}`,
    },
  );

  const handleSubmit = async () => {
    if (!selectedPlayer) return;

    if (canGuestPick) {
      savePick("player_to_watch", {
        playerToWatch: {
          id: selectedPlayer,
          name: activeSquad?.[selectedPlayer]?.name ?? "your player",
        },
      });
      setLockInOpen(true);
      return;
    }

    if (!user) return;
    await submitMotm({
      matchId,
      playerId: selectedPlayer,
      groupId,
      userId: user.uid,
      currentYear,
    });
  };

  // --- RESULTS VIEW ---
  if (
    (!canGuestPick && (isGuestView || !user)) ||
    !isPreMatch ||
    storedUsersPlayerToWatch ||
    guestWatch
  ) {
    return (
      <>
        <Paper
          sx={{
            p: 2.5,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "space-between", // Shared with voting view
          }}
        >
          <Stack direction="row" spacing={1} alignItems="center">
            <VisibilityRounded color="primary" sx={{ fontSize: 20 }} />
            <Typography
              variant="h4"
              sx={{ letterSpacing: 1.5, fontWeight: 900, fontSize: "0.75rem" }}
            >
              COMMUNITY WATCH
            </Typography>
          </Stack>

          <Box
            sx={{
              my: 2,
              width: "100%",
              display: "flex",
              justifyContent: "center",
            }}
          >
            {topPlayer ? (
              <Stack direction="row" spacing={2} alignItems="center">
                <Box sx={{ position: "relative" }}>
                  <Avatar
                    alt={topPlayer.name}
                    src={activeSquad?.[topPlayer.playerId]?.photo}
                    sx={{
                      width: 70, // Slightly smaller to prevent vertical bloat
                      height: 70,
                      border: `4px solid white`,
                      boxShadow: theme.shadows[4],
                    }}
                  />
                  <Box
                    sx={{
                      position: "absolute",
                      bottom: -5,
                      left: "50%",
                      transform: "translateX(-50%)",
                      bgcolor: "primary.main",
                      color: "white",
                      px: 1,
                      borderRadius: "6px",
                      fontSize: "0.7rem",
                      fontWeight: 900,
                    }}
                  >
                    #1
                  </Box>
                </Box>
                <Box>
                  <Typography
                    variant="caption"
                    sx={{
                      fontWeight: 800,
                      color: "text.secondary",
                      display: "block",
                      fontSize: "0.6rem",
                    }}
                  >
                    KEY PROTAGONIST
                  </Typography>
                  <Typography
                    variant="subtitle1"
                    sx={{ fontWeight: 900, lineHeight: 1.1 }}
                  >
                    {topPlayer.name.split(" ").pop()?.toUpperCase()}
                  </Typography>
                  <Typography
                    variant="h4"
                    sx={{ color: "primary.main", fontWeight: 900 }}
                  >
                    {topPlayer.percentage}%
                  </Typography>
                </Box>
              </Stack>
            ) : (
              <Stack alignItems="center" spacing={1} sx={{ opacity: 0.3 }}>
                <HourglassEmptyRounded sx={{ fontSize: 30 }} />
                <Typography variant="caption" sx={{ fontWeight: 700 }}>
                  {basedOnFans(totalVotes)}
                </Typography>
              </Stack>
            )}
          </Box>

          <Button
            fullWidth
            onClick={(e) => setAnchorEl(e.currentTarget)}
            disabled={!topPlayer}
            startIcon={<InfoOutlined />}
            sx={{
              ...theme.clay?.button,
              py: 1.5,
              borderRadius: "16px",
              fontWeight: 900,
              fontSize: "0.75rem",
            }}
          >
            VIEW BREAKDOWN
          </Button>

          {topPlayer && (
            <Typography
              variant="caption"
              sx={{ mt: 1, color: "text.secondary", fontSize: "0.65rem" }}
            >
              {basedOnFans(totalVotes)}
            </Typography>
          )}

          {guestWatch && !storedUsersPlayerToWatch && canGuestPick && (
            <Stack
              direction="row"
              spacing={1}
              alignItems="center"
              sx={{ mt: 1 }}
            >
              <Typography
                variant="caption"
                sx={{ color: "text.secondary", fontSize: "0.7rem" }}
              >
                {guestWatch.name} isn&apos;t counted yet.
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
          )}

          <Popover
            open={Boolean(anchorEl)}
            anchorEl={anchorEl}
            onClose={() => setAnchorEl(null)}
            anchorOrigin={{ vertical: "top", horizontal: "center" }}
            transformOrigin={{ vertical: "bottom", horizontal: "center" }}
            PaperProps={{
              sx: {
                p: 2,
                minWidth: 200,
                borderRadius: "16px",
                ...theme.clay?.card,
              },
            }}
          >
            {/* Breakdown mapping remains the same */}
            {result.slice(0, 5).map((p, i) => (
              <Stack
                key={p.playerId}
                direction="row"
                justifyContent="space-between"
                sx={{ mb: 1 }}
              >
                <Typography variant="caption">
                  {i + 1}. {p.name}
                </Typography>
                <Typography variant="caption" fontWeight={900}>
                  {p.percentage}%
                </Typography>
              </Stack>
            ))}
          </Popover>
        </Paper>
        {canGuestPick && guestWatch && (
          <LockInPickDialog
            open={lockInOpen}
            onClose={() => setLockInOpen(false)}
            group={{ id: String(groupId), name: groupData?.name ?? "the club" }}
            matchId={matchId}
            source="player_to_watch"
            pickSummary={describePendingPicks(guestPending, fixture.teams)}
          />
        )}
      </>
    );
  }

  // --- VOTING VIEW ---
  return (
    <Paper
      sx={{
        p: 2.5,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "space-between",
      }}
    >
      <Stack direction="row" spacing={1} alignItems="center">
        <StarRounded color="primary" sx={{ fontSize: 20 }} />
        <Typography
          variant="button"
          sx={{ fontWeight: 900, fontSize: "0.75rem", letterSpacing: 1.5 }}
        >
          PLAYER TO WATCH
        </Typography>
      </Stack>

      <Box sx={{ width: "100%", my: 2 }}>
        <Typography
          variant="caption"
          sx={{
            mb: 2,
            display: "block",
            color: "text.secondary",
            textAlign: "center",
            fontSize: "0.7rem",
          }}
        >
          Who will influence the result today?
        </Typography>
        <PlayersSelect
          onChange={(e: any) => setSelectedPlayer(e.target.value)}
          playersMap={activeSquad}
        />
      </Box>

      <Box sx={{ width: "100%", minHeight: 48 }}>
        <AnimatePresence mode="wait">
          {selectedPlayer ? (
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
            >
              <AsyncButton
                onClick={handleSubmit}
                variant="contained"
                fullWidth
                loading={isSubmitting}
                startIcon={<CheckCircleRounded />}
                sx={{ fontWeight: 900, py: 1.5, borderRadius: "16px" }}
              >
                LOCK IN WATCH
              </AsyncButton>
            </motion.div>
          ) : (
            <Typography
              variant="caption"
              sx={{
                display: "block",
                textAlign: "center",
                mt: 2,
                color: "text.disabled",
                fontWeight: 700,
              }}
            >
              SELECT A PLAYER
            </Typography>
          )}
        </AnimatePresence>
      </Box>
    </Paper>
  );
}

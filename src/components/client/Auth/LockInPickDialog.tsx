"use client";

import React, { useEffect } from "react";
import {
  Box,
  Dialog,
  DialogContent,
  DialogTitle,
  IconButton,
  Typography,
  useTheme,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import { useRouter } from "next/navigation";

import Login from "./Login";
import { auth } from "@/lib/firebase/client";
import { mintSessionCookie } from "@/context/AuthContext";
import { trackEvent } from "@/lib/analytics";

interface LockInPickDialogProps {
  open: boolean;
  onClose: () => void;
  group: { id: string; name: string };
  /** The fixture, or the poll id for a transfer poll. */
  matchId: string;
  /** What the guest picked, in words: "Arsenal to win · 2-1 · Saka to watch". */
  pickSummary: string;
  /** Which card opened it, for the funnel report. */
  source: "winner" | "score" | "player_to_watch" | "transfer_poll" | "season_picks" | "ratings";
  /** Defaults to "Lock in your pick". */
  title?: string;
}

/**
 * The sign-up step of vote-first: shown straight after a guest makes a pick.
 *
 * Sign-up auto-joins the club through groupId, then the page refreshes so the
 * server sees a member, and PendingPicksReplayer saves the held pick. The fan
 * stays on the fixture throughout (redirectTo null) and sees their pick land.
 */
export default function LockInPickDialog({
  open,
  onClose,
  group,
  matchId,
  pickSummary,
  source,
  title = "Lock in your pick",
}: LockInPickDialogProps) {
  const theme = useTheme();
  const router = useRouter();

  useEffect(() => {
    if (!open) return;
    trackEvent("signup_prompt_shown", {
      source,
      match_id: matchId,
      group_id: group.id,
    });
  }, [open, source, matchId, group.id]);

  const handleSuccess = async () => {
    // The server decides who is a member (layout → isGuestView), and it reads
    // the session cookie to do it. Mint that first, then re-render.
    if (auth.currentUser) await mintSessionCookie(auth.currentUser);
    router.refresh();
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      fullWidth
      maxWidth="xs"
      PaperProps={{
        sx: {
          borderRadius: theme.spacing(3),
          padding: theme.spacing(2),
          backgroundImage: "none",
          boxShadow: theme.shadows[10],
        },
      }}
    >
      <DialogTitle sx={{ pb: 1 }}>
        <Box display="flex" justifyContent="space-between" alignItems="center">
          <Typography variant="h6" fontWeight="bold">
            {title}
          </Typography>
          <IconButton onClick={onClose} size="small" aria-label="Close">
            <CloseIcon />
          </IconButton>
        </Box>
      </DialogTitle>

      <DialogContent>
        <Box
          sx={{
            backgroundColor: "action.hover",
            borderRadius: theme.spacing(1.5),
            p: 2,
            mb: 3,
            border: `1px solid ${theme.palette.divider}`,
            textAlign: "center",
          }}
        >
          <Typography variant="body2" sx={{ fontWeight: 700, mb: 0.5 }}>
            {pickSummary.includes(" · ") ? "Your picks" : "Your pick"}:{" "}
            {pickSummary}
          </Typography>
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            It&apos;s free and takes ten seconds. You&apos;ll join{" "}
            <strong>{group.name}</strong> fans, and your pick counts as soon as
            you&apos;re in.
          </Typography>
        </Box>

        <Login
          groupId={group.id}
          mode="auth"
          redirectTo={null}
          onSuccess={handleSuccess}
        />
      </DialogContent>
    </Dialog>
  );
}

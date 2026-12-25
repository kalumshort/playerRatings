"use client";

import {
  Avatar,
  Box,
  Paper,
  Stack,
  Typography,
  alpha,
  useTheme,
} from "@mui/material";
import type { LeaderboardEntry } from "@/lib/gamification/progressQueries";
import { metricValue, pinnedRow, resultAccuracy } from "@/lib/gamification/boardRows";

/**
 * Fans ranked by participation, not by being right.
 *
 * `displayName` arrives already redacted — an opted-out fan's row carries null
 * and renders as "Anonymous", because the leaderboard collection is
 * world-readable and their real name is never written into it.
 */
export default function Leaderboard({
  entries,
  currentUid,
  title = "Most involved fans",
  emptyMessage = "No one has taken part yet this season. Be the first.",
  metric = "xp",
  me = null,
  unrankedMessage = "You're not on this board yet. Take part in the next match.",
}: {
  entries: LeaderboardEntry[];
  /** Highlights the signed-in fan's own row. */
  currentUid?: string | null;
  title?: string;
  emptyMessage?: string;
  /** Which ladder this board is ranking. */
  metric?: "xp" | "predictionPoints" | "weekXp";
  /** The signed-in fan's own row and rank on this board, pinned when outside it. */
  me?: LeaderboardEntry | null;
  unrankedMessage?: string;
}) {
  const theme = useTheme() as any;
  const isPoints = metric === "predictionPoints";
  const isWeek = metric === "weekXp";
  const pinned = pinnedRow(entries, me, metric);

  // One row, used for the list and for the pinned "You" row underneath.
  const renderRow = (entry: LeaderboardEntry, isPinned = false) => {
    const isMe = isPinned || (Boolean(currentUid) && entry.uid === currentUid);
    const accuracy = isPoints ? resultAccuracy(entry) : null;

    return (
      <Stack
        key={isPinned ? "me" : entry.uid}
        direction="row"
        alignItems="center"
        spacing={1.5}
        aria-current={isMe ? "true" : undefined}
        sx={{
          px: 1.25,
          py: 1,
          borderRadius: "10px",
          bgcolor: isMe ? alpha(theme.palette.primary.main, 0.12) : "transparent",
          border: isMe
            ? `1px solid ${alpha(theme.palette.primary.main, 0.4)}`
            : "1px solid transparent",
        }}
      >
        <Box
          sx={{
            minWidth: 26,
            textAlign: "center",
            fontWeight: 900,
            fontSize: "0.85rem",
            // Gold, silver, bronze for the top three, reusing the same
            // tokens the Man of the Match crown uses.
            color:
              entry.rank === 1
                ? theme.palette.motm?.goldEnd
                : entry.rank <= 3
                  ? "text.primary"
                  : "text.secondary",
          }}
        >
          {entry.rank}
        </Box>

        <Avatar
          sx={{
            width: 28,
            height: 28,
            fontSize: "0.75rem",
            fontWeight: 900,
            bgcolor: alpha(theme.palette.primary.main, 0.18),
            color: "primary.main",
          }}
        >
          {entry.displayName?.charAt(0)?.toUpperCase() ?? "?"}
        </Avatar>

        <Typography
          noWrap
          sx={{
            flex: 1,
            minWidth: 0,
            fontWeight: isMe ? 900 : 700,
            fontSize: "0.9rem",
            fontStyle: entry.displayName ? "normal" : "italic",
            opacity: entry.displayName ? 1 : 0.65,
          }}
        >
          {entry.displayName ?? "Anonymous"}
          {isMe && " (you)"}
        </Typography>

        <Stack alignItems="flex-end" sx={{ flexShrink: 0 }}>
          <Typography sx={{ fontWeight: 900, fontSize: "0.9rem" }}>
            {metricValue(entry, metric).toLocaleString()}
          </Typography>
          <Typography
            variant="caption"
            sx={{ opacity: 0.55, fontSize: "0.6rem", lineHeight: 1 }}
          >
            {isPoints
              ? [`${entry.predictionsResolved} scored`, accuracy].filter(Boolean).join(" · ")
              : (() => {
                  const n = isWeek ? entry.weekMatches : entry.matchesParticipated;
                  return `${n} match${n === 1 ? "" : "es"}`;
                })()}
          </Typography>
        </Stack>
      </Stack>
    );
  };

  return (
    <Paper sx={{ ...theme.clay?.card, p: { xs: 2, md: 3 } }}>
      <Typography
        variant="caption"
        sx={{ display: "block", fontWeight: 900, letterSpacing: 1.5, opacity: 0.6, mb: 2 }}
      >
        {title.toUpperCase()}
      </Typography>

      {entries.length === 0 ? (
        <Typography
          variant="body2"
          color="text.secondary"
          sx={{ py: 4, textAlign: "center" }}
        >
          {emptyMessage}
        </Typography>
      ) : (
        <Stack spacing={0.5}>
          {entries.map((entry) => renderRow(entry))}
        </Stack>
      )}

      {/* Nothing to add under an empty board: its own message covers it. */}
      {pinned && !(pinned.state === "unranked" && entries.length === 0) && (
        <Box sx={{ mt: 1, pt: 1, borderTop: `1px dashed ${theme.palette.divider}` }}>
          {pinned.state === "ranked" ? (
            renderRow(pinned.entry, true)
          ) : (
            <Typography
              variant="body2"
              color="text.secondary"
              sx={{ textAlign: "center", py: 1 }}
            >
              {unrankedMessage}
            </Typography>
          )}
        </Box>
      )}
    </Paper>
  );
}

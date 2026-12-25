"use client";

import React, { useState, useMemo, ReactNode } from "react";
import {
  Box,
  Paper,
  Typography,
  Stack,
  Button,
  Modal,
  Fade,
  IconButton,
  useTheme,
} from "@mui/material";
import {
  BarChartRounded,
  CloseRounded,
  SportsSoccerRounded,
} from "@mui/icons-material";
import { useSelector } from "react-redux";
import { RootState } from "@/lib/redux/store";
import { basedOnFans, hasEnoughVotes } from "@/lib/utils/socialProof";
import { COME_BACK_LINE, scoreCrowdLine } from "@/lib/predictions/crowd";
import { isFinished, isLive } from "@/lib/utils/football-logic";

interface ScoreResultsProps {
  fixture: any;
  storedUsersPredictedScore?: string;
  groupId: string;
  /** False for a guest's pick held on the device: not in the totals yet. */
  isCounted?: boolean;
  /** Rendered under the breakdown button: the guest's "Lock it in" prompt. */
  children?: ReactNode;
}

export default function ScorePredictionResults({
  fixture,
  storedUsersPredictedScore,
  groupId,
  isCounted = true,
  children,
}: ScoreResultsProps) {
  const theme = useTheme() as any;
  const [open, setOpen] = useState(false);
  const matchId = String(fixture.id);

  // 1. SELECTOR
  const matchPredictions = useSelector(
    (state: RootState) => state.predictions.byGroupId[groupId]?.[matchId],
  );

  // 2. DATA PROCESSING
  const { scoreData, totalVotes } = useMemo(() => {
    const data = matchPredictions?.scorePredictions || {};
    const totalVotes = Object.values(data).reduce(
      (a: any, b: any) => a + b,
      0,
    ) as number;

    const scoreData = Object.entries(data)
      .map(([score, count]: [string, any]) => ({
        score,
        count,
        percent: totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    return { scoreData, totalVotes };
  }, [matchPredictions]);

  // One fan's guess isn't a consensus. Below the threshold the card invites
  // fans to be first rather than presenting a lone pick as the crowd's view.
  const hasData = hasEnoughVotes(totalVotes) && scoreData.length > 0;
  const consensusScore = hasData ? scoreData[0]?.score : "-";

  const crowdLine = scoreCrowdLine(
    isCounted ? storedUsersPredictedScore : null,
    matchPredictions?.scorePredictions,
  );
  const isPreMatch = !isFinished(fixture) && !isLive(fixture);

  return (
    <>
      <Paper

        sx={{
          p: 3,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          // Matches the height and spacing of the input component
          justifyContent: "space-between",
          height: "100%",

          boxSizing: "border-box",
        }}
      >
        {/* --- HEADER --- */}
        <Stack direction="row" alignItems="center" spacing={1}>
          <SportsSoccerRounded color="primary" sx={{ fontSize: 20 }} />
          <Typography
            variant="h4"
            sx={{
              letterSpacing: 1.5,
              fontWeight: 900,
              fontSize: "0.75rem",
            }}
          >
            SCORE CONSENSUS
          </Typography>
        </Stack>

        {/* --- MAIN STATS AREA --- */}
        <Stack
          direction="row"
          spacing={2}
          alignItems="center"
          justifyContent="center"
          sx={{ width: "100%", my: 2 }}
        >
          <BigStat
            label="YOU"
            value={storedUsersPredictedScore || "-"}
            highlight
          />
          <Typography
            variant="h6"
            sx={{ color: "text.disabled", fontWeight: 900 }}
          >
            VS
          </Typography>
          <BigStat label="GROUP" value={consensusScore} />
        </Stack>

        {/* --- ACTION BUTTON --- */}
        <Button
          fullWidth
          onClick={() => setOpen(true)}
          disabled={!hasData}
          startIcon={<BarChartRounded />}
          sx={{
            ...theme.clay?.button,
            borderRadius: "16px",
            py: 1.5,
            fontWeight: 900,
            fontSize: "0.75rem",
            bgcolor: "background.paper",
            border: `1px solid ${theme.palette.divider}`,
          }}
        >
          {hasData ? "View breakdown" : "Awaiting votes"}
        </Button>

        {crowdLine && (
          <Typography
            variant="caption"
            sx={{ mt: 1, color: "text.primary", fontWeight: 700, fontSize: "0.7rem", textAlign: "center" }}
          >
            {crowdLine}
          </Typography>
        )}
        {storedUsersPredictedScore && isCounted && isPreMatch && (
          <Typography
            variant="caption"
            sx={{ color: "text.secondary", fontSize: "0.65rem", textAlign: "center" }}
          >
            {COME_BACK_LINE}
          </Typography>
        )}

        <Typography
          variant="caption"
          sx={{ mt: 1, color: "text.secondary", fontSize: "0.65rem" }}
        >
          {basedOnFans(totalVotes)}
        </Typography>

        {children}
      </Paper>

      {/* --- ANALYTICS MODAL --- */}
      <Modal open={open} onClose={() => setOpen(false)} closeAfterTransition>
        <Fade in={open}>
          <Box
            sx={{
              position: "absolute",
              top: "50%",
              left: "50%",
              transform: "translate(-50%, -50%)",
              width: "90vw",
              maxWidth: 400,
              bgcolor: "background.paper",
              borderRadius: "28px",
              boxShadow: 24,
              p: 3,
              outline: "none",
            }}
          >
            <Stack
              direction="row"
              justifyContent="space-between"
              alignItems="center"
              sx={{ mb: 3 }}
            >
              <Typography variant="h6" fontWeight={900}>
                SCORE DISTRIBUTION
              </Typography>
              <IconButton onClick={() => setOpen(false)} size="small" aria-label="Close">
                <CloseRounded />
              </IconButton>
            </Stack>

            <Stack spacing={2}>
              {scoreData.map((item) => (
                <Box key={item.score}>
                  <Stack
                    direction="row"
                    justifyContent="space-between"
                    sx={{ mb: 0.5 }}
                  >
                    <Typography variant="caption" fontWeight={900}>
                      {item.score}
                    </Typography>
                    <Typography
                      variant="caption"
                      fontWeight={900}
                      color="primary"
                    >
                      {item.percent}%
                    </Typography>
                  </Stack>
                  <Box
                    sx={{
                      width: "100%",
                      height: 8,
                      bgcolor: "action.hover",
                      borderRadius: 4,
                      overflow: "hidden",
                    }}
                  >
                    <Box
                      sx={{
                        width: `${item.percent}%`,
                        height: "100%",
                        bgcolor:
                          item.score === storedUsersPredictedScore
                            ? "secondary.main"
                            : "primary.main",
                        transition: "width 1s ease-in-out",
                      }}
                    />
                  </Box>
                </Box>
              ))}
            </Stack>
          </Box>
        </Fade>
      </Modal>
    </>
  );
}

const BigStat = ({ label, value, highlight = false }: any) => {
  const theme = useTheme() as any;
  return (
    <Box
      sx={{
        ...theme.clay?.box,
        flex: 1,
        textAlign: "center",
        p: 2,
        borderRadius: "20px",
        border: highlight
          ? `2px solid ${theme.palette.primary.main}`
          : `1px solid ${theme.palette.divider}`,
        bgcolor: "background.default",
      }}
    >
      <Typography
        variant="caption"
        sx={{
          display: "block",
          fontWeight: 900,
          color: "text.secondary",
          mb: 0.5,
          fontSize: "0.65rem",
        }}
      >
        {label}
      </Typography>
      <Typography variant="h4" sx={{ fontWeight: 900 }}>
        {value}
      </Typography>
    </Box>
  );
};

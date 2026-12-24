"use client";

import React from "react";
import { Box, Button, Paper, Stack, Typography } from "@mui/material";
import EventRoundedIcon from "@mui/icons-material/EventRounded";

import { trackEvent } from "@/lib/analytics";

const SITE_HOST = "11votes.com";

/**
 * Subscribe to the club's fixtures in your own calendar. Every match then
 * carries a reminder two hours out and a link to make your call: a nudge for
 * fans who'll never turn on notifications.
 */
export default function CalendarSubscribe({
  clubSlug,
  clubName,
}: {
  clubSlug: string;
  clubName: string;
}) {
  const feed = `${SITE_HOST}/${clubSlug}/calendar.ics`;
  const webcal = `webcal://${feed}`;
  const google = `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`;
  const track = (target: string) =>
    trackEvent("calendar_subscribe", { club: clubSlug, target });

  return (
    <Paper sx={{ p: 2.5, mt: 3 }}>
      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={2}
        alignItems={{ sm: "center" }}
        justifyContent="space-between"
      >
        <Stack direction="row" spacing={1.5} alignItems="flex-start">
          <EventRoundedIcon color="primary" sx={{ mt: 0.25 }} />
          <Box>
            <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
              Put every {clubName} match in your calendar
            </Typography>
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              Kick-off times stay up to date, with a reminder two hours before
              predictions close.
            </Typography>
          </Box>
        </Stack>
        <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
          <Button
            href={webcal}
            variant="contained"
            disableElevation
            onClick={() => track("webcal")}
          >
            Subscribe
          </Button>
          <Button
            href={google}
            target="_blank"
            rel="noopener noreferrer"
            variant="outlined"
            onClick={() => track("google")}
          >
            Google Calendar
          </Button>
        </Stack>
      </Stack>
    </Paper>
  );
}

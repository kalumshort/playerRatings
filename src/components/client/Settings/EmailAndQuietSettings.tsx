"use client";

import React from "react";
import { Box, MenuItem, Paper, Stack, Switch, TextField, Typography } from "@mui/material";
import { deleteField, doc, updateDoc } from "firebase/firestore";
import { toast } from "sonner";

import { clientDB } from "@/lib/firebase/client";

const EMAILS = [
  { key: "weeklyRecap", label: "Weekly recap", detail: "Monday morning: your XP, points and the next match." },
  { key: "streak", label: "Streak reminders", detail: "On match morning, if your streak is alive and you haven't called it yet." },
] as const;

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const hourLabel = (h: number) => `${String(h).padStart(2, "0")}:00`;
const DEFAULT_QUIET = { start: 22, end: 8 };

interface Props {
  uid: string;
  email: string | null | undefined;
  emailPrefs: Record<string, unknown> | undefined;
  quietHours: { start: number; end: number } | null | undefined;
  pushOn: boolean;
}

/**
 * Email is opt-in: a switch is on only when the pref is exactly true, the same
 * rule the server's email jobs apply. Quiet hours hold back push (UK time);
 * the server skips a nudge that falls inside them rather than sending it late.
 */
export default function EmailAndQuietSettings({ uid, email, emailPrefs, quietHours, pushOn }: Props) {
  const save = async (data: Record<string, unknown>) => {
    try {
      await updateDoc(doc(clientDB, "users", uid), data);
    } catch {
      toast.error("Couldn't save that. Try again.");
    }
  };

  const setEmail = (key: string, on: boolean) =>
    save({
      [`emailPrefs.${key}`]: on,
      "emailPrefs.updatedAt": new Date().toISOString(),
      ...(on ? { "emailPrefs.consentSource": "settings" } : {}),
    });

  const quiet = quietHours ?? null;
  const setQuiet = (next: { start: number; end: number } | null) =>
    save({ pushQuietHours: next ?? deleteField() });

  return (
    <>
      <Typography variant="overline" sx={{ display: "block", color: "text.secondary", mt: 3, mb: 1, ml: 1 }}>
        Email
      </Typography>
      <Paper sx={{ p: 1 }}>
        {!email && (
          <Typography variant="body2" sx={{ px: 1.5, py: 1, color: "text.secondary" }}>
            Your account has no email address, so there&apos;s nothing to send to.
          </Typography>
        )}
        {EMAILS.map(({ key, label, detail }) => (
          <Stack key={key} direction="row" alignItems="center" justifyContent="space-between" sx={{ px: 1.5, py: 1 }}>
            <Box>
              <Typography variant="body1" sx={{ fontWeight: 700 }}>
                {label}
              </Typography>
              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                {detail}
              </Typography>
            </Box>
            <Switch
              checked={emailPrefs?.[key] === true}
              disabled={!email}
              onChange={(e) => setEmail(key, e.target.checked)}
              inputProps={{ "aria-label": label }}
            />
          </Stack>
        ))}
      </Paper>

      <Typography variant="overline" sx={{ display: "block", color: "text.secondary", mt: 3, mb: 1, ml: 1 }}>
        Quiet hours
      </Typography>
      <Paper sx={{ p: 1 }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ px: 1.5, py: 1 }}>
          <Box>
            <Typography variant="body1" sx={{ fontWeight: 700 }}>
              Hold back notifications overnight
            </Typography>
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              Nothing is sent between these times (UK time). Anything due then is skipped, not saved for later.
            </Typography>
          </Box>
          <Switch
            checked={Boolean(quiet)}
            disabled={!pushOn}
            onChange={(e) => setQuiet(e.target.checked ? DEFAULT_QUIET : null)}
            inputProps={{ "aria-label": "Quiet hours" }}
          />
        </Stack>
        {quiet && (
          <Stack direction="row" spacing={2} sx={{ px: 1.5, pb: 1.5 }}>
            {(["start", "end"] as const).map((edge) => (
              <TextField
                key={edge}
                select
                size="small"
                label={edge === "start" ? "From" : "Until"}
                value={quiet[edge]}
                onChange={(e) => setQuiet({ ...quiet, [edge]: Number(e.target.value) })}
                sx={{ minWidth: 120 }}
              >
                {HOURS.map((h) => (
                  <MenuItem key={h} value={h}>
                    {hourLabel(h)}
                  </MenuItem>
                ))}
              </TextField>
            ))}
          </Stack>
        )}
      </Paper>
    </>
  );
}

"use client";

import React, { useEffect, useState } from "react";
import { useSelector } from "react-redux";
import { Box, Button, Paper, Stack, Switch, Typography } from "@mui/material";
import { toast } from "sonner";

import { useAuth } from "@/context/AuthContext";
import { RootState } from "@/lib/redux/store";
import {
  NOTIFICATION_TYPES,
  NotificationPrefKey,
  PushAvailability,
  disablePush,
  enablePush,
  pushAvailability,
  setNotificationPref,
} from "@/lib/push/push";
import { trackEvent } from "@/lib/analytics";
import EmailAndQuietSettings from "./EmailAndQuietSettings";

/**
 * Matchday push settings: one switch for push on this account, then one per
 * kind of nudge. Every kind is on by default (a missing pref counts as on,
 * the same rule the server applies).
 */
export default function NotificationsTab() {
  const { user } = useAuth();
  const account = useSelector((state: RootState) => state.userData.accountData);
  const [availability, setAvailability] = useState<PushAvailability | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    pushAvailability().then(setAvailability);
  }, []);

  if (!user) return null;
  const uid = user.uid;
  const enabled = account?.pushEnabled === true;
  const prefs: Record<string, boolean> = account?.notificationPrefs ?? {};

  const toggleMaster = async () => {
    setBusy(true);
    try {
      if (enabled) {
        await disablePush(uid);
      } else {
        const ok = await enablePush(uid);
        if (ok) trackEvent("push_enabled", { source: "settings" });
        else toast("Notifications are blocked. Allow them in your browser's site settings, then try again.");
      }
    } catch (e: any) {
      console.warn("[Push] toggle failed:", e?.message);
      toast.error("Couldn't change notifications. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const togglePref = async (key: NotificationPrefKey, on: boolean) => {
    try {
      await setNotificationPref(uid, key, on);
    } catch {
      toast.error("Couldn't save that. Try again.");
    }
  };

  const explainer: Partial<Record<PushAvailability, string>> = {
    unconfigured: "Notifications aren't available yet.",
    unsupported: "This browser can't receive notifications. Try Chrome, Edge, Firefox or Safari.",
    "needs-install":
      "On iPhone and iPad, add 11Votes to your Home Screen first: tap Share, then Add to Home Screen, and open it from there.",
    denied:
      "Notifications are blocked for 11votes.com. Allow them in your browser's site settings, then come back here.",
  };
  const blockedReason = availability && availability !== "available" ? explainer[availability] : null;

  return (
    <Box>
      <Paper sx={{ p: 2.5, mb: 2 }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={2}>
          <Box>
            <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
              Matchday notifications
            </Typography>
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              {enabled
                ? "On. You'll get the nudges switched on below."
                : "Off. Turn on to get a nudge at the moments that matter."}
            </Typography>
          </Box>
          {(enabled || availability === "available") && (
            <Button
              variant={enabled ? "outlined" : "contained"}
              disableElevation
              onClick={toggleMaster}
              disabled={busy}
              sx={{ flexShrink: 0 }}
            >
              {enabled ? "Turn off" : "Turn on"}
            </Button>
          )}
        </Stack>
        {!enabled && blockedReason && (
          <Typography variant="body2" sx={{ mt: 1.5, color: "text.secondary" }}>
            {blockedReason}
          </Typography>
        )}
      </Paper>

      <Paper sx={{ p: 1 }}>
        {NOTIFICATION_TYPES.map(({ key, label, detail }) => (
          <Stack
            key={key}
            direction="row"
            alignItems="center"
            justifyContent="space-between"
            sx={{ px: 1.5, py: 1 }}
          >
            <Box>
              <Typography variant="body1" sx={{ fontWeight: 700 }}>
                {label}
              </Typography>
              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                {detail}
              </Typography>
            </Box>
            <Switch
              checked={prefs[key] !== false}
              disabled={!enabled}
              onChange={(e) => togglePref(key, e.target.checked)}
              inputProps={{ "aria-label": label }}
            />
          </Stack>
        ))}
      </Paper>

      <EmailAndQuietSettings
        uid={uid}
        email={account?.email ?? user.email}
        emailPrefs={account?.emailPrefs}
        quietHours={account?.pushQuietHours}
        pushOn={enabled}
      />
    </Box>
  );
}

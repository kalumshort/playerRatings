"use client";

import React, { useEffect, useState } from "react";
import { useSelector } from "react-redux";
import { Box, Button, IconButton, Paper, Stack, Typography } from "@mui/material";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import NotificationsActiveRoundedIcon from "@mui/icons-material/NotificationsActiveRounded";
import { toast } from "sonner";

import { useAuth } from "@/context/AuthContext";
import { useClubView } from "@/context/ClubViewProvider";
import { RootState } from "@/lib/redux/store";
import { enablePush, pushAvailability, PushAvailability } from "@/lib/push/push";
import { trackEvent } from "@/lib/analytics";

const DISMISS_KEY = "11v:pushPromptDismissedAt";
// A "not now" is respected for a fortnight, then asked once more.
const ASK_AGAIN_MS = 14 * 24 * 60 * 60 * 1000;
const NAME_DISMISSED = (uid: string) => `11v:namePromptDismissed:${uid}`;

const recentlyDismissed = () => {
  try {
    const at = Number(window.localStorage.getItem(DISMISS_KEY));
    return Number.isFinite(at) && Date.now() - at < ASK_AGAIN_MS;
  } catch {
    return false;
  }
};

/**
 * Asks a member to turn on matchday pushes, after they've voted.
 *
 * Never on page load: the browser's permission dialog only appears after a
 * tap on "Turn on", when the fan knows what they're agreeing to. Waits until
 * the display-name question is out of the way so the two never stack.
 *
 * On an iPhone that hasn't installed 11Votes, push is impossible, so it shows
 * how to add it to the Home Screen instead.
 */
export default function PushPrompt() {
  const { user } = useAuth();
  const { isGuestView } = useClubView();
  const account = useSelector((state: RootState) => state.userData.accountData);
  const hasVoted = useSelector((state: RootState) =>
    Object.values(state.userData.matches ?? {}).some(
      (m) => m && Object.keys(m).length > 0,
    ),
  );

  const [availability, setAvailability] = useState<PushAvailability | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const uid = user?.uid;
  const loaded = Boolean(uid) && account?.uid === uid;
  const nameSettled = (() => {
    if (!uid || !loaded) return false;
    if (String(account?.displayName ?? "").trim()) return true;
    try {
      return window.localStorage.getItem(NAME_DISMISSED(uid)) === "1";
    } catch {
      return true;
    }
  })();

  const eligible =
    loaded && !isGuestView && hasVoted && nameSettled && account?.pushEnabled !== true;

  useEffect(() => {
    if (!eligible || recentlyDismissed()) return;
    let cancelled = false;
    pushAvailability().then((a) => {
      if (cancelled) return;
      setAvailability(a);
      if (a === "available" || a === "needs-install") {
        // A beat after the page settles, like the name prompt.
        setTimeout(() => {
          if (cancelled) return;
          setOpen(true);
          trackEvent("push_prompt_shown", { kind: a });
        }, 2000);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [eligible]);

  if (!open || !uid || !availability) return null;

  const dismiss = () => {
    try {
      window.localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      // Asked again next visit; harmless.
    }
    setOpen(false);
  };

  const turnOn = async () => {
    setBusy(true);
    try {
      const ok = await enablePush(uid);
      if (ok) {
        trackEvent("push_enabled", { source: "prompt" });
        toast.success("Done. We'll tell you when it matters.");
        setOpen(false);
      } else {
        toast("Notifications are blocked. You can allow them in your browser's site settings.");
        dismiss();
      }
    } catch (e: any) {
      console.warn("[Push] enable failed:", e?.message);
      toast.error("Couldn't turn on notifications. Try again from your profile.");
    } finally {
      setBusy(false);
    }
  };

  const needsInstall = availability === "needs-install";

  return (
    <Paper
      role="dialog"
      aria-label="Matchday notifications"
      sx={{
        position: "fixed",
        left: 16,
        right: 16,
        bottom: 16,
        mx: "auto",
        maxWidth: 480,
        p: 2,
        zIndex: 1200,
        boxShadow: 8,
      }}
    >
      <Stack direction="row" spacing={1.5} alignItems="flex-start">
        <NotificationsActiveRoundedIcon color="primary" sx={{ mt: 0.25 }} />
        <Box sx={{ flex: 1 }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
            {needsInstall ? "Get matchday nudges on your iPhone" : "Never miss a call"}
          </Typography>
          <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.25 }}>
            {needsInstall
              ? "Tap the Share button, then Add to Home Screen. Open 11Votes from there and you can turn on notifications."
              : "Team news, ratings opening at 80', full time, and a reminder before predictions close. Nothing else."}
          </Typography>
          <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
            {needsInstall ? (
              <Button size="small" variant="contained" disableElevation onClick={dismiss}>
                Got it
              </Button>
            ) : (
              <>
                <Button
                  size="small"
                  variant="contained"
                  disableElevation
                  onClick={turnOn}
                  disabled={busy}
                >
                  Turn on
                </Button>
                <Button size="small" color="inherit" onClick={dismiss}>
                  Not now
                </Button>
              </>
            )}
          </Stack>
        </Box>
        <IconButton size="small" aria-label="Close" onClick={dismiss}>
          <CloseRoundedIcon fontSize="small" />
        </IconButton>
      </Stack>
    </Paper>
  );
}

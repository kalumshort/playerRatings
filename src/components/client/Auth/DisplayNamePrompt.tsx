"use client";

import React, { useEffect, useState } from "react";
import { useSelector } from "react-redux";
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
  Typography,
} from "@mui/material";
import { toast } from "sonner";

import { useAuth } from "@/context/AuthContext";
import { RootState } from "@/lib/redux/store";
import { updateUserField } from "@/lib/firebase/client-user-actions";
import { trackEvent } from "@/lib/analytics";

const MIN_LENGTH = 2;
const MAX_LENGTH = 30;
const dismissedKey = (uid: string) => `11v:namePromptDismissed:${uid}`;

const wasDismissed = (uid: string) => {
  try {
    return window.localStorage.getItem(dismissedKey(uid)) === "1";
  } catch {
    return false;
  }
};

const rememberDismissed = (uid: string) => {
  try {
    window.localStorage.setItem(dismissedKey(uid), "1");
  } catch {
    // Storage blocked: they may be asked once more next visit. Harmless.
  }
};

/**
 * Asks for a display name after the fan's first vote, not at sign-up.
 *
 * Sign-up stays one step (email and password, or a link) so nothing stands
 * between a guest and their first counted pick. Once something they did is on
 * the board, a name has a reason to exist, so we ask then. Google accounts
 * arrive with a name and never see this.
 *
 * Asked once per account on this device: skipping is remembered.
 */
export default function DisplayNamePrompt() {
  const { user } = useAuth();
  const account = useSelector((state: RootState) => state.userData.accountData);
  const hasVoted = useSelector((state: RootState) =>
    Object.values(state.userData.matches ?? {}).some(
      (match) => match && Object.keys(match).length > 0,
    ),
  );

  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);

  const uid = user?.uid;
  // The account doc has loaded for THIS user (the listener tags it with uid),
  // so a missing name is real and not just "not fetched yet".
  const needsName =
    Boolean(uid) &&
    account?.uid === uid &&
    !String(account?.displayName ?? "").trim();

  useEffect(() => {
    if (!uid || !needsName || !hasVoted || open || wasDismissed(uid)) return;
    // A beat after the vote, so the "locked in" toast lands first and the
    // dialog reads as the next step rather than an interruption.
    const timer = setTimeout(() => {
      setOpen(true);
      trackEvent("onboarding_step", { step: "display_name_shown" });
    }, 1500);
    return () => clearTimeout(timer);
  }, [uid, needsName, hasVoted, open]);

  if (!uid) return null;

  const trimmed = name.trim();
  const valid = trimmed.length >= MIN_LENGTH && trimmed.length <= MAX_LENGTH;

  const skip = () => {
    rememberDismissed(uid);
    setOpen(false);
    trackEvent("onboarding_step", { step: "display_name_skipped" });
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || saving) return;
    setSaving(true);
    try {
      await updateUserField(uid, "displayName", trimmed);
      rememberDismissed(uid);
      setOpen(false);
      trackEvent("onboarding_step", { step: "display_name_saved" });
      toast.success(`Nice one, ${trimmed}.`);
    } catch {
      toast.error("Couldn't save your name. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={skip} fullWidth maxWidth="xs">
      <form onSubmit={save}>
        <DialogTitle sx={{ fontWeight: 700 }}>What should we call you?</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ color: "text.secondary", mb: 2 }}>
            Your name goes on the leaderboard next to your points. You can
            change it, or hide yourself, in your profile.
          </Typography>
          <TextField
            label="Display name"
            fullWidth
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            inputProps={{ maxLength: MAX_LENGTH }}
            helperText={`${MIN_LENGTH}–${MAX_LENGTH} characters`}
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={skip} color="inherit">
            Not now
          </Button>
          <Button
            type="submit"
            variant="contained"
            disableElevation
            disabled={!valid || saving}
          >
            Save
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

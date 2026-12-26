"use client";

import { useState } from "react";
import { Box, Button, FormControlLabel, Paper, Switch, Typography } from "@mui/material";
import { doc, updateDoc } from "firebase/firestore";
import { toast } from "sonner";

import { clientDB } from "@/lib/firebase/client";
import { trackEvent } from "@/lib/analytics";

/**
 * Opt in to a public profile at /u/{ref}: the season numbers and badges, under
 * the same name the leaderboard shows. Off by default.
 */
export default function PublicProfileToggle({
  uid,
  initial,
  profileUrl,
}: {
  uid: string;
  initial: boolean;
  profileUrl: string;
}) {
  const [on, setOn] = useState(initial);
  const [saving, setSaving] = useState(false);

  const toggle = async (next: boolean) => {
    setSaving(true);
    setOn(next);
    try {
      await updateDoc(doc(clientDB, "users", uid), { publicProfile: next });
      trackEvent("public_profile_toggled", { on: next });
    } catch {
      setOn(!next);
      toast.error("That didn't save. Try again.");
    } finally {
      setSaving(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(profileUrl);
      toast.success("Link copied.");
    } catch {
      toast.error("Couldn't copy. The link is shown below.");
    }
  };

  return (
    <Paper sx={{ p: { xs: 2, md: 3 } }}>
      <FormControlLabel
        control={<Switch checked={on} disabled={saving} onChange={(e) => toggle(e.target.checked)} />}
        label={<Typography sx={{ fontWeight: 700 }}>Public profile</Typography>}
      />
      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
        Let anyone with the link see this page&apos;s numbers and badges, under
        the name the leaderboard shows. Search engines won&apos;t list it.
      </Typography>
      {on && (
        <Box sx={{ mt: 1.5, display: "flex", gap: 1.5, alignItems: "center", flexWrap: "wrap" }}>
          <Typography variant="body2" sx={{ fontFamily: "var(--font-space-mono), monospace", wordBreak: "break-all" }}>
            {profileUrl}
          </Typography>
          <Button size="small" variant="outlined" onClick={copy}>
            Copy link
          </Button>
        </Box>
      )}
    </Paper>
  );
}

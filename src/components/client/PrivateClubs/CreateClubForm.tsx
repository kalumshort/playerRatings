"use client";

import React, { useState } from "react";
import { Box, Button, MenuItem, Paper, Stack, TextField, Typography } from "@mui/material";
import { httpsCallable } from "firebase/functions";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { auth, functions } from "@/lib/firebase/client";
import { mintSessionCookie } from "@/context/AuthContext";
import { trackEvent } from "@/lib/analytics";
import { slugify } from "@/lib/clubs/plans";
import Login from "@/components/client/Auth/Login";

interface HubOption {
  teamId: string;
  name: string;
}

const messageOf = (error: unknown) =>
  (error as { message?: string })?.message?.replace(/^.*?:\s*/, "") || "Something went wrong. Try again.";

export function CreateClubSignIn() {
  const router = useRouter();
  return (
    <Paper sx={{ p: { xs: 2, md: 3 } }}>
      <Typography sx={{ mb: 2 }}>Sign in to start your club. It&apos;s free.</Typography>
      <Login
        mode="auth"
        redirectTo={null}
        onSuccess={async () => {
          if (auth.currentUser) await mintSessionCookie(auth.currentUser);
          router.refresh();
        }}
      />
    </Paper>
  );
}

export default function CreateClubForm({ hubs, defaultClubId }: { hubs: HubOption[]; defaultClubId?: string }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [clubId, setClubId] = useState(defaultClubId ?? "");
  const [busy, setBusy] = useState(false);

  const shownSlug = slugEdited ? slug : slugify(name);
  const ready = name.trim().length >= 3 && shownSlug.length >= 3 && Boolean(clubId);

  async function create() {
    setBusy(true);
    try {
      const res = (await httpsCallable(functions, "createPrivateClub")({ name, slug: shownSlug, clubId }))
        .data as { groupId: string; slug: string };
      trackEvent("private_club_created", { club_id: clubId });
      toast.success("Your club is ready. Invite your members from Settings.");
      router.push(`/${res.slug}`);
    } catch (error) {
      toast.error(messageOf(error));
      setBusy(false);
    }
  }

  return (
    <Paper sx={{ p: { xs: 2, md: 3 } }}>
      <Stack spacing={2.5}>
        <TextField
          label="Club name"
          placeholder="The Highbury Pod"
          value={name}
          onChange={(e) => setName(e.target.value)}
          inputProps={{ maxLength: 40 }}
          helperText="What your members will see. You can rename it later."
          fullWidth
        />
        <TextField
          select
          label="Team you follow"
          value={clubId}
          onChange={(e) => setClubId(e.target.value)}
          helperText="Your club gets this team's fixtures, squad and matchday tools."
          fullWidth
        >
          {hubs.map((hub) => (
            <MenuItem key={hub.teamId} value={hub.teamId}>
              {hub.name}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          label="Web address"
          value={shownSlug}
          onChange={(e) => {
            setSlugEdited(true);
            setSlug(slugify(e.target.value));
          }}
          inputProps={{ maxLength: 40 }}
          InputProps={{
            startAdornment: (
              <Box component="span" sx={{ color: "text.secondary", mr: 0.5, whiteSpace: "nowrap" }}>
                11votes.com/
              </Box>
            ),
          }}
          helperText="Letters, numbers and hyphens."
          fullWidth
        />
        <Box>
          <Button variant="contained" disableElevation size="large" onClick={create} disabled={busy || !ready}>
            {busy ? "Creating…" : "Create club"}
          </Button>
        </Box>
        <Typography variant="body2" color="text.secondary">
          Starts on Free: up to 30 members, invite-only and hidden from search. Joining your club doesn&apos;t change
          anyone&apos;s club hub.
        </Typography>
      </Stack>
    </Paper>
  );
}

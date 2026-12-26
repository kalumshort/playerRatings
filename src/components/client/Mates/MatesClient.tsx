"use client";

import React, { useState } from "react";
import { Box, Button, Paper, Stack, TextField, Typography } from "@mui/material";
import { httpsCallable } from "firebase/functions";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { auth, functions } from "@/lib/firebase/client";
import { mintSessionCookie } from "@/context/AuthContext";
import { trackEvent } from "@/lib/analytics";
import Login from "@/components/client/Auth/Login";
import { joinUrl } from "@/lib/mates/board";

const call = async <T,>(name: string, data: Record<string, unknown>) =>
  (await httpsCallable(functions, name)(data)).data as T;

const messageOf = (error: any) => error?.message?.replace(/^.*?:\s*/, "") || "Something went wrong. Try again.";

/** Sign in, then re-render the page with the session the server can see. */
export function MatesSignIn({ prompt }: { prompt: string }) {
  const router = useRouter();
  return (
    <Paper sx={{ p: { xs: 2, md: 3 } }}>
      <Typography sx={{ mb: 2 }}>{prompt}</Typography>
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

export function CreateMateLeague() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  async function create() {
    setBusy(true);
    try {
      const res = await call<{ leagueId: string }>("createMateLeague", { name });
      trackEvent("mates_league_created", {});
      router.push(`/mates/${res.leagueId}`);
    } catch (error) {
      toast.error(messageOf(error));
      setBusy(false);
    }
  }

  return (
    <Paper sx={{ p: { xs: 2, md: 3 } }}>
      <Typography variant="h6" component="h2" sx={{ fontWeight: 800, mb: 1 }}>
        Start a league
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        Your mates can support any club. You&apos;re ranked on what you each earn in your own.
      </Typography>
      <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
        <TextField
          label="League name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          inputProps={{ maxLength: 40 }}
          fullWidth
          size="small"
        />
        <Button variant="contained" disableElevation onClick={create} disabled={busy || !name.trim()}>
          Create league
        </Button>
      </Stack>
    </Paper>
  );
}

export function InviteBox({ code, leagueName }: { code: string; leagueName: string }) {
  const url = joinUrl(code);
  async function share() {
    const text = `Join my 11Votes league "${leagueName}": predict, rate and see who knows football best.`;
    try {
      if (navigator.share) {
        await navigator.share({ title: leagueName, text, url });
      } else {
        await navigator.clipboard.writeText(`${text} ${url}`);
        toast.success("Invite link copied");
      }
      trackEvent("share", { content_type: "mates_invite" });
    } catch {
      // Cancelled share sheets throw; nothing to report.
    }
  }
  return (
    <Paper sx={{ p: { xs: 2, md: 2.5 } }}>
      <Typography variant="overline" sx={{ color: "primary.main" }}>
        Invite your mates
      </Typography>
      <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} alignItems={{ sm: "center" }}>
        <Typography sx={{ fontFamily: "'Space Mono', monospace", fontSize: 20, letterSpacing: 2, flexGrow: 1 }}>
          {code}
        </Typography>
        <Button variant="contained" disableElevation onClick={share}>
          Share invite link
        </Button>
      </Stack>
    </Paper>
  );
}

export function JoinMateLeagueButton({ code }: { code: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function join() {
    setBusy(true);
    try {
      const res = await call<{ leagueId: string }>("joinMateLeague", { code });
      trackEvent("mates_league_joined", {});
      router.push(`/mates/${res.leagueId}`);
    } catch (error) {
      toast.error(messageOf(error));
      setBusy(false);
    }
  }
  return (
    <Button variant="contained" disableElevation size="large" onClick={join} disabled={busy}>
      Join the league
    </Button>
  );
}

export function LeagueOwnerTools({
  leagueId,
  isOwner,
  members,
}: {
  leagueId: string;
  isOwner: boolean;
  members: { uid: string; name: string }[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function remove(uid?: string) {
    const leaving = !uid;
    if (leaving && !window.confirm("Leave this league?")) return;
    setBusy(true);
    try {
      await call("leaveMateLeague", { leagueId, ...(uid && { uid }) });
      if (leaving) router.push("/mates");
      else router.refresh();
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Box>
      {isOwner && members.length > 0 && (
        <Paper sx={{ p: { xs: 2, md: 2.5 }, mb: 2 }}>
          <Typography variant="overline" color="text.secondary">
            Members
          </Typography>
          <Stack spacing={1}>
            {members.map((m) => (
              <Stack key={m.uid} direction="row" justifyContent="space-between" alignItems="center">
                <Typography>{m.name}</Typography>
                <Button size="small" color="error" onClick={() => remove(m.uid)} disabled={busy}>
                  Remove
                </Button>
              </Stack>
            ))}
          </Stack>
        </Paper>
      )}
      <Button color="inherit" onClick={() => remove()} disabled={busy}>
        Leave this league
      </Button>
    </Box>
  );
}

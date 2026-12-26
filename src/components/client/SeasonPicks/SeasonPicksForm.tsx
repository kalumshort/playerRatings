"use client";

import React, { useEffect, useState } from "react";
import { Box, Button, MenuItem, Paper, Stack, TextField, Typography } from "@mui/material";
import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";

import { clientDB } from "@/lib/firebase/client";
import { useAuth } from "@/context/AuthContext";
import { trackEvent } from "@/lib/analytics";
import LockInPickDialog from "@/components/client/Auth/LockInPickDialog";
import { MAX_POSITION, ordinal, scorePick, type SeasonPick, type SeasonPicksResult } from "@/lib/seasonPicks/picks";

interface Player {
  id: string;
  name: string;
  position: string | null;
}

interface Props {
  groupId: string;
  clubName: string;
  season: string;
  players: Player[];
  open: boolean;
  isMember: boolean;
  result: SeasonPicksResult | null;
}

/**
 * The fan's own season predictions. Saves to their pick doc; the crowd
 * totals on the page are server-computed from everyone's.
 */
export default function SeasonPicksForm({ groupId, clubName, season, players, open, isMember, result }: Props) {
  const { user } = useAuth();
  const [pick, setPick] = useState<SeasonPick>({});
  const [saved, setSaved] = useState<SeasonPick | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [authOpen, setAuthOpen] = useState(false);

  const ref = user ? doc(clientDB, "groups", groupId, "seasons", season, "seasonPicks", user.uid) : null;

  useEffect(() => {
    if (!user || !isMember) return;
    getDoc(doc(clientDB, "groups", groupId, "seasons", season, "seasonPicks", user.uid))
      .then((snap) => {
        const data = (snap.data() ?? {}) as SeasonPick;
        setPick(data);
        setSaved(snap.exists() ? data : null);
      })
      .catch(() => {});
  }, [user, isMember, groupId, season]);

  async function save() {
    if (!ref) return;
    setSaving(true);
    setMessage(null);
    try {
      const data: Record<string, unknown> = { updatedAt: serverTimestamp() };
      if (pick.position) data.position = pick.position;
      if (pick.topScorer) data.topScorer = pick.topScorer;
      if (pick.playerOfSeason) data.playerOfSeason = pick.playerOfSeason;
      await setDoc(ref, data, { merge: true });
      setSaved({ ...pick });
      setMessage("Saved. You can change your picks until they lock.");
      trackEvent("season_picks_saved", { group_id: groupId });
    } catch {
      setMessage("That didn't save. Try again.");
    } finally {
      setSaving(false);
    }
  }

  const outfield = players.filter((p) => !/goalkeeper/i.test(p.position ?? ""));
  const nameOf = (id?: string | null) => players.find((p) => p.id === id)?.name ?? "—";
  const points = scorePick(saved, result);
  const canEdit = open && !!user && isMember;

  return (
    <Paper sx={{ p: { xs: 2, md: 3 } }}>
      <Typography variant="h6" component="h2" sx={{ fontWeight: 800, mb: 2 }}>
        Your predictions
      </Typography>

      {canEdit ? (
        <Stack spacing={2}>
          <TextField
            select
            label={`Where will ${clubName} finish?`}
            value={pick.position ?? ""}
            onChange={(e) => setPick((p) => ({ ...p, position: Number(e.target.value) }))}
          >
            {Array.from({ length: MAX_POSITION }, (_, i) => i + 1).map((n) => (
              <MenuItem key={n} value={n}>
                {ordinal(n)}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            label="Top scorer in the league"
            value={pick.topScorer ?? ""}
            onChange={(e) => setPick((p) => ({ ...p, topScorer: e.target.value }))}
          >
            {outfield.map((p) => (
              <MenuItem key={p.id} value={p.id}>
                {p.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            label="Fans' Player of the Season"
            helperText="The player fans rate highest across the season (10 votes or more)."
            value={pick.playerOfSeason ?? ""}
            onChange={(e) => setPick((p) => ({ ...p, playerOfSeason: e.target.value }))}
          >
            {players.map((p) => (
              <MenuItem key={p.id} value={p.id}>
                {p.name}
              </MenuItem>
            ))}
          </TextField>
          <Box>
            <Button
              variant="contained"
              disableElevation
              onClick={save}
              disabled={saving || (!pick.position && !pick.topScorer && !pick.playerOfSeason)}
            >
              {saved ? "Update my picks" : "Save my picks"}
            </Button>
          </Box>
          {message && (
            <Typography variant="body2" color="text.secondary" aria-live="polite">
              {message}
            </Typography>
          )}
        </Stack>
      ) : saved ? (
        <Stack spacing={0.5}>
          <Typography>Finish: {saved.position ? ordinal(saved.position) : "—"}</Typography>
          <Typography>Top scorer: {nameOf(saved.topScorer)}</Typography>
          <Typography>Player of the Season: {nameOf(saved.playerOfSeason)}</Typography>
          {result && (
            <Typography sx={{ fontWeight: 800, mt: 1 }}>
              You scored {points.total} Prediction Points.
            </Typography>
          )}
        </Stack>
      ) : !user && open ? (
        <Stack spacing={1.5} alignItems="flex-start">
          <Typography color="text.secondary">
            Call {clubName}&apos;s finish, top scorer and Player of the Season. Points land when the season ends.
          </Typography>
          <Button variant="contained" disableElevation onClick={() => setAuthOpen(true)}>
            Make my picks
          </Button>
        </Stack>
      ) : user && !isMember ? (
        <Typography color="text.secondary">Only {clubName} fans can make these picks.</Typography>
      ) : (
        <Typography color="text.secondary">Picks are locked for this season.</Typography>
      )}

      <LockInPickDialog
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        group={{ id: groupId, name: clubName }}
        matchId={`season-${season}`}
        source="season_picks"
        title="Make your season picks"
        pickSummary="Finish, top scorer and Player of the Season"
      />
    </Paper>
  );
}

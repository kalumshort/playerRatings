"use client";

import React, { useState } from "react";
import {
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { httpsCallable } from "firebase/functions";
import { useRouter } from "next/navigation";

import { functions } from "@/lib/firebase/client";
import { isPollOpen, pollQuestion, type TransferPoll } from "@/lib/transfers/polls";

interface Club {
  groupId: string;
  name: string;
  slug: string;
}

export default function PollAdmin({
  clubs,
  polls,
}: {
  clubs: Club[];
  polls: (TransferPoll & { clubName: string; slug: string })[];
}) {
  const router = useRouter();
  const [kind, setKind] = useState<"sign" | "rate" | "sale">("sign");
  const [playerName, setPlayerName] = useState("");
  const [otherClubName, setOtherClubName] = useState("");
  const [playerId, setPlayerId] = useState("");
  const [fee, setFee] = useState("");
  const [days, setDays] = useState("14");
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setMessage(null);
    try {
      const call = httpsCallable(functions, "createTransferPoll");
      const res: any = await call({
        kind,
        playerName,
        otherClubName,
        playerId: playerId || null,
        fee: fee || null,
        days: Number(days),
        groupIds: selected,
      });
      setMessage(`Created ${res.data.created.length} poll(s).`);
      setPlayerName("");
      setOtherClubName("");
      setPlayerId("");
      setFee("");
      setSelected([]);
      router.refresh();
    } catch (error: any) {
      setMessage(error?.message ?? "Failed.");
    } finally {
      setBusy(false);
    }
  }

  async function setClosed(groupId: string, pollId: string, closed: boolean) {
    setBusy(true);
    try {
      await httpsCallable(functions, "closeTransferPoll")({ groupId, pollId, closed });
      router.refresh();
    } catch (error: any) {
      setMessage(error?.message ?? "Failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Stack spacing={3}>
      <Paper sx={{ p: 2.5 }}>
        <Typography variant="h6" component="h2" sx={{ fontWeight: 800, mb: 2 }}>
          New poll
        </Typography>
        <Stack spacing={2}>
          <TextField select label="Kind" value={kind} onChange={(e) => setKind(e.target.value as any)}>
            <MenuItem value="sign">Should we sign him? (rumour)</MenuItem>
            <MenuItem value="rate">Rate the signing (done deal)</MenuItem>
            <MenuItem value="sale">Good business? (sale)</MenuItem>
          </TextField>
          <TextField label="Player name" value={playerName} onChange={(e) => setPlayerName(e.target.value)} />
          <TextField
            label={kind === "sale" ? "Club he joined" : kind === "rate" ? "Club he came from" : "His current club"}
            value={otherClubName}
            onChange={(e) => setOtherClubName(e.target.value)}
          />
          <Stack direction="row" spacing={2}>
            <TextField label="API-Football player id (for the photo)" value={playerId} onChange={(e) => setPlayerId(e.target.value)} fullWidth />
            <TextField label="Fee (optional)" value={fee} onChange={(e) => setFee(e.target.value)} fullWidth />
            <TextField label="Days open" value={days} onChange={(e) => setDays(e.target.value)} sx={{ width: 140 }} />
          </Stack>
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr 1fr", md: "repeat(4, 1fr)" } }}>
            {clubs.map((club) => (
              <FormControlLabel
                key={club.groupId}
                label={club.name}
                control={
                  <Checkbox
                    size="small"
                    checked={selected.includes(club.groupId)}
                    onChange={(e) =>
                      setSelected((prev) =>
                        e.target.checked ? [...prev, club.groupId] : prev.filter((id) => id !== club.groupId),
                      )
                    }
                  />
                }
              />
            ))}
          </Box>
          <Box>
            <Button variant="contained" disableElevation disabled={busy || !playerName || selected.length === 0} onClick={create}>
              Create poll
            </Button>
          </Box>
          {message && <Typography variant="body2">{message}</Typography>}
        </Stack>
      </Paper>

      <Paper sx={{ p: 2.5 }}>
        <Typography variant="h6" component="h2" sx={{ fontWeight: 800, mb: 2 }}>
          Recent polls
        </Typography>
        {polls.length === 0 && <Typography color="text.secondary">None yet.</Typography>}
        <Stack spacing={1.5}>
          {polls.map((poll) => {
            const open = isPollOpen(poll);
            return (
              <Stack key={`${poll.groupId}/${poll.id}`} direction="row" justifyContent="space-between" alignItems="center" spacing={2}>
                <Box sx={{ minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 700 }}>{pollQuestion(poll, poll.clubName)}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    {poll.clubName} · {poll.totalVotes} votes · {poll.source} · {open ? "open" : "closed"}
                  </Typography>
                </Box>
                <Button size="small" disabled={busy || (!open && !poll.closed)} onClick={() => setClosed(poll.groupId, poll.id, open)}>
                  {open ? "Close" : poll.closed ? "Reopen" : "Expired"}
                </Button>
              </Stack>
            );
          })}
        </Stack>
      </Paper>
    </Stack>
  );
}

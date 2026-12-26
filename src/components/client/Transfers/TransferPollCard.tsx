"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Avatar,
  Box,
  Button,
  LinearProgress,
  Paper,
  Stack,
  Typography,
} from "@mui/material";
import { doc, getDoc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";

import { clientDB } from "@/lib/firebase/client";
import { useAuth } from "@/context/AuthContext";
import { trackEvent } from "@/lib/analytics";
import LockInPickDialog from "@/components/client/Auth/LockInPickDialog";
import {
  CHOICES,
  MIN_VOTES,
  SCORES,
  averageScore,
  choiceLabel,
  choiceShares,
  isPollOpen,
  isValidVote,
  playerPhoto,
  pollContext,
  pollQuestion,
  type PollVote,
  type TransferPoll,
} from "@/lib/transfers/polls";

const EYEBROW = { rate: "Rate the signing", sign: "Should we sign him?", sale: "Good business?" };
const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Europe/London" });
const pendingKey = (groupId: string, pollId: string) => `11v:pollVote:${groupId}:${pollId}`;

interface Props {
  poll: TransferPoll;
  clubName: string;
  /** The signed-in fan belongs to this club (server-checked). */
  isMember: boolean;
}

/**
 * One transfer poll. Vote-first like the match predictions: a guest can tap
 * an answer, sign up, and the held vote is saved once they're a member.
 * Totals come from the poll doc, which only the server writes, and update
 * live while the card is on screen.
 */
export default function TransferPollCard({ poll: initial, clubName, isMember }: Props) {
  const { user } = useAuth();
  const [poll, setPoll] = useState(initial);
  const [myVote, setMyVote] = useState<PollVote | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lockInOpen, setLockInOpen] = useState(false);
  const [guestVote, setGuestVote] = useState<PollVote | null>(null);

  const pollPath = useMemo(
    () => ["groups", poll.groupId, "polls", poll.id] as const,
    [poll.groupId, poll.id],
  );
  const open = isPollOpen(poll);
  const canVote = !!user && isMember && open;

  // Live totals.
  useEffect(() => {
    return onSnapshot(
      doc(clientDB, ...pollPath),
      (snap) => {
        const data = snap.data();
        if (!data) return;
        setPoll((prev) => ({
          ...prev,
          totalVotes: Number(data.totalVotes) || 0,
          scoreSum: Number(data.scoreSum) || 0,
          tally: data.tally ?? {},
          closed: data.closed === true,
        }));
      },
      () => {},
    );
  }, [pollPath]);

  // The fan's own vote, then any vote they made as a guest before signing up.
  useEffect(() => {
    if (!user || !isMember) return;
    let cancelled = false;
    (async () => {
      try {
        const snap = await getDoc(doc(clientDB, ...pollPath, "votes", user.uid));
        if (cancelled) return;
        const existing = snap.data()?.value;
        if (isValidVote(poll.kind, existing)) {
          setMyVote(existing);
          sessionStorage.removeItem(pendingKey(poll.groupId, poll.id));
          return;
        }
        const held = sessionStorage.getItem(pendingKey(poll.groupId, poll.id));
        if (held && open) {
          const value = poll.kind === "rate" ? Number(held) : held;
          sessionStorage.removeItem(pendingKey(poll.groupId, poll.id));
          if (isValidVote(poll.kind, value)) await vote(value);
        }
      } catch {
        // Reads failing just means the card shows the options again.
      }
    })();
    return () => {
      cancelled = true;
    };
    // vote is stable enough for this one-off replay.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, isMember, pollPath]);

  async function vote(value: PollVote) {
    if (!user) return;
    setSaving(true);
    setError(null);
    const previous = myVote;
    setMyVote(value);
    try {
      await setDoc(doc(clientDB, ...pollPath, "votes", user.uid), {
        value,
        updatedAt: serverTimestamp(),
      });
      trackEvent("transfer_vote", { poll_kind: poll.kind, group_id: poll.groupId, changed: previous !== null });
    } catch {
      setMyVote(previous);
      setError("That didn't save. Try again.");
    } finally {
      setSaving(false);
    }
  }

  function onPick(value: PollVote) {
    if (canVote) return void vote(value);
    if (!user && open) {
      sessionStorage.setItem(pendingKey(poll.groupId, poll.id), String(value));
      setGuestVote(value);
      trackEvent("guest_vote_started", { source: "transfer_poll", group_id: poll.groupId });
      setLockInOpen(true);
    }
  }

  const showResults = !open || myVote !== null || (!!user && !isMember);
  const avg = averageScore(poll);
  const shares = choiceShares(poll);
  const photo = playerPhoto(poll.playerId);
  const context = pollContext(poll);
  const selected = myVote ?? guestVote;
  const fewVotes = poll.totalVotes < MIN_VOTES;

  return (
    <Paper component="article" sx={{ p: { xs: 2, md: 2.5 } }}>
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 2 }}>
        <Avatar
          src={photo ?? undefined}
          alt=""
          sx={{ width: 56, height: 56, bgcolor: "background.default", fontWeight: 800 }}
        >
          {poll.playerName.slice(0, 1)}
        </Avatar>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="overline" sx={{ color: "primary.main", display: "block", lineHeight: 1.6 }}>
            {EYEBROW[poll.kind]}
          </Typography>
          <Typography variant="h6" component="h2" sx={{ fontWeight: 800, lineHeight: 1.25 }}>
            {pollQuestion(poll, clubName)}
          </Typography>
          {context && (
            <Typography variant="body2" color="text.secondary">
              {context}
            </Typography>
          )}
        </Box>
      </Stack>

      {!showResults && poll.kind === "rate" && (
        <Box
          role="group"
          aria-label={`Rate ${poll.playerName} out of 10`}
          sx={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 1 }}
        >
          {SCORES.map((score) => (
            <Button
              key={score}
              variant={selected === score ? "contained" : "outlined"}
              disableElevation
              disabled={saving}
              onClick={() => onPick(score)}
              aria-pressed={selected === score}
              sx={{ minWidth: 0, fontWeight: 800 }}
            >
              {score}
            </Button>
          ))}
        </Box>
      )}

      {!showResults && poll.kind !== "rate" && (
        <Stack spacing={1}>
          {CHOICES.map((choice) => (
            <Button
              key={choice}
              variant={selected === choice ? "contained" : "outlined"}
              disableElevation
              disabled={saving}
              onClick={() => onPick(choice)}
              aria-pressed={selected === choice}
              fullWidth
            >
              {choiceLabel(poll.kind, choice)}
            </Button>
          ))}
        </Stack>
      )}

      {showResults && (
        <Box aria-live="polite">
          {poll.kind === "rate" ? (
            <Stack direction="row" alignItems="baseline" spacing={1}>
              <Typography sx={{ fontWeight: 800, fontSize: 40, lineHeight: 1 }}>
                {avg !== null ? avg.toFixed(1) : "–"}
              </Typography>
              <Typography color="text.secondary">/10 from {clubName} fans</Typography>
            </Stack>
          ) : (
            <Stack spacing={1.25}>
              {CHOICES.map((choice) => (
                <Box key={choice}>
                  <Stack direction="row" justifyContent="space-between">
                    <Typography variant="body2" sx={{ fontWeight: myVote === choice ? 800 : 600 }}>
                      {choiceLabel(poll.kind, choice)}
                      {myVote === choice ? " (you)" : ""}
                    </Typography>
                    <Typography variant="body2" sx={{ fontWeight: 700 }}>
                      {shares ? `${shares[choice]}%` : ""}
                    </Typography>
                  </Stack>
                  <LinearProgress
                    variant="determinate"
                    value={shares ? shares[choice] : 0}
                    sx={{ height: 8, borderRadius: 999, mt: 0.5 }}
                  />
                </Box>
              ))}
            </Stack>
          )}
          {myVote !== null && poll.kind === "rate" && (
            <Typography variant="body2" sx={{ mt: 1 }}>
              You gave {myVote}/10.
            </Typography>
          )}
        </Box>
      )}

      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mt: 2, gap: 1, flexWrap: "wrap" }}>
        <Typography variant="caption" color="text.secondary">
          {fewVotes
            ? showResults
              ? `${poll.totalVotes} ${poll.totalVotes === 1 ? "vote" : "votes"} so far. The result shows at ${MIN_VOTES}.`
              : "Be one of the first to call it"
            : `Based on ${poll.totalVotes.toLocaleString("en-GB")} fans`}
          {" · "}
          {open ? `Closes ${DATE.format(poll.closesAt)}` : "Closed"}
        </Typography>
        {canVote && myVote !== null && (
          <Button size="small" onClick={() => setMyVote(null)} disabled={saving}>
            Change vote
          </Button>
        )}
      </Stack>

      {!!user && !isMember && open && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          Only {clubName} fans can vote on this one.
        </Typography>
      )}
      {error && (
        <Typography variant="body2" color="error" sx={{ mt: 1 }}>
          {error}
        </Typography>
      )}

      <LockInPickDialog
        open={lockInOpen}
        onClose={() => setLockInOpen(false)}
        group={{ id: poll.groupId, name: clubName }}
        matchId={poll.id}
        source="transfer_poll"
        title="Lock in your vote"
        pickSummary={
          guestVote === null
            ? ""
            : poll.kind === "rate"
              ? `${poll.playerName} ${guestVote}/10`
              : choiceLabel(poll.kind, guestVote as "yes" | "maybe" | "no")
        }
      />
    </Paper>
  );
}

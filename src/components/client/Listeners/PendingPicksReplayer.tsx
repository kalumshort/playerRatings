"use client";

import { useEffect, useRef } from "react";
import { toast } from "sonner";

import { useAuth } from "@/context/AuthContext";
import { useClubView } from "@/context/ClubViewProvider";
import { trackEvent } from "@/lib/analytics";
import {
  handlePredictPreMatchMotm,
  handlePredictTeamScore,
  handlePredictWinningTeam,
} from "@/lib/firebase/client-actions";
import {
  clearPendingPicks,
  readPendingPicks,
  subscribePendingPicks,
} from "@/lib/guest/pendingPicks";

/**
 * Saves the picks a fan made as a guest, once they are a member of this club.
 *
 * Mounted in the club layout so every way in ends here: the lock-in dialog,
 * signing in from the menu later, or an email link that reopens the page. It
 * waits for the server to agree the fan is a member (isGuestView false), since
 * the predictions rules refuse anyone else and the write would only fail.
 *
 * The handlers are idempotent per user, so a second run (two tabs, a remount)
 * changes nothing.
 */
export default function PendingPicksReplayer({ groupId }: { groupId: string }) {
  const { user } = useAuth();
  const { isGuestView } = useClubView();
  const running = useRef(false);

  useEffect(() => {
    if (!user || isGuestView || !groupId) return;

    const replay = async () => {
      if (running.current) return;
      const record = readPendingPicks();
      if (!record || record.groupId !== String(groupId)) return;

      running.current = true;
      const base = {
        groupId: record.groupId,
        matchId: record.matchId,
        currentYear: record.season,
        userId: user.uid,
      };

      try {
        if (record.winner) {
          await handlePredictWinningTeam({ ...base, choice: record.winner });
        }
        if (record.score) {
          const { home, away } = record.score;
          await handlePredictTeamScore({
            ...base,
            score: `${home}-${away}`,
            homeGoals: home,
            awayGoals: away,
          });
        }
        if (record.playerToWatch?.id) {
          await handlePredictPreMatchMotm({
            ...base,
            playerId: record.playerToWatch.id,
          });
        }
        clearPendingPicks();
        trackEvent("signup_from_vote", {
          match_id: record.matchId,
          group_id: record.groupId,
          winner: Boolean(record.winner),
          score: Boolean(record.score),
          player_to_watch: Boolean(record.playerToWatch),
        });
        const count = [record.winner, record.score, record.playerToWatch].filter(Boolean).length;
        toast.success(
          count > 1 ? "Your picks are locked in." : "Your pick is locked in.",
        );
      } catch (error: any) {
        // A refused write won't start succeeding on retry, so drop the record
        // rather than toast again on every page.
        if (error?.code === "permission-denied") clearPendingPicks();
        console.warn("[PendingPicks] replay failed:", error?.message);
        toast.error("Couldn't save the pick you made before signing in. Make it again below.");
      } finally {
        running.current = false;
      }
    };

    replay();
    return subscribePendingPicks(replay);
  }, [user, isGuestView, groupId]);

  return null;
}

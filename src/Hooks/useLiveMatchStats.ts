"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";

import { clientDB } from "@/lib/firebase/client";
import { castLivePlayerVote } from "@/lib/firebase/client-actions";
import { useMatchPulse } from "@/context/MatchPulseProvider";
import useCounted from "@/Hooks/useCounted";
import {
  computeHeatBoard,
  emptyHeat,
  overlayStances,
  type LivePlayerCounts,
  type PlayerHeat,
  type PlayerStance,
  type StanceMap,
} from "@/lib/live/heat";

interface UseLiveMatchStatsArgs {
  fixtureId: string | number;
  elapsed: number | string | null | undefined;
  groupId: string;
  currentYear: string;
  /** Omitted for guests, who can read the crowd but never hold a stance. */
  userId?: string | null;
  /** False on a finished match or in a read-only view: skips the voter listener. */
  canVote?: boolean;
  /** Passed through so a capped user stops paying for dead XP writes. */
  xpCapReached?: boolean;
}

const sameStance = (a?: PlayerStance, b?: PlayerStance) =>
  (a?.mood ?? null) === (b?.mood ?? null) &&
  (a?.subFor ?? null) === (b?.subFor ?? null);

/**
 * Everything the live pitch knows about the crowd.
 *
 * Two sources: the page's live summary (what everyone thinks, see
 * MatchPulseProvider) and, for a signed-in member, a listener on their own
 * stance doc (what YOU think). The hook owns the write too,
 * because the optimistic overlay and the write have to agree on what a stance
 * change means — splitting them across a hook and a component is how they drift.
 */
export default function useLiveMatchStats({
  fixtureId,
  elapsed,
  groupId,
  currentYear,
  userId,
  canVote = false,
  xpCapReached = false,
}: UseLiveMatchStatsArgs) {
  const { pulse } = useMatchPulse();
  const liveStats = pulse.live;
  /** The stances the server has acknowledged. */
  const [confirmed, setConfirmed] = useState<StanceMap>({});
  /** Stances tapped but not yet acknowledged. Painted immediately. */
  const [pending, setPending] = useState<StanceMap>({});

  const basePath = `groups/${groupId}/seasons/${currentYear}/livePlayerStats`;

  /** The fan's stances now, pending ones included. */
  const myStances = useMemo(
    () => ({ ...confirmed, ...pending }),
    [confirmed, pending],
  );
  // Which of them the crowd's counts already include. The counts trail a tap
  // by up to 15 seconds, well after the fan's own doc has confirmed it.
  const { counted, reset: resetCounted } = useCounted(myStances, pulse.publishedAt, sameStance);

  // YOUR OWN STANCES
  // Skipped entirely for guests and finished matches — a listener nobody can
  // act on is a socket and a read for nothing.
  useEffect(() => {
    if (!fixtureId || !groupId || !userId || !canVote) {
      setConfirmed({});
      return;
    }

    let loaded = false;
    const unsubscribe = onSnapshot(
      doc(clientDB, basePath, String(fixtureId), "voters", userId),
      (snap) => {
        const stances: StanceMap = snap.exists() ? (snap.data()?.stances ?? {}) : {};
        // Stances held before the page opened are in the crowd's counts.
        if (!loaded) resetCounted(stances);
        loaded = true;
        setConfirmed(stances);
      },
      (error) => {
        console.error("❌ Live Stance Subscription Error:", error);
      },
    );

    return () => unsubscribe();
  }, [basePath, fixtureId, groupId, userId, canVote, resetCounted]);

  // Drop pending entries the server has caught up with, so the map doesn't
  // grow all match.
  useEffect(() => {
    setPending((current) => {
      const stale = Object.keys(current).filter((id) =>
        sameStance(current[id], confirmed[id]),
      );
      if (stale.length === 0) return current;
      const next = { ...current };
      stale.forEach((id) => delete next[id]);
      return next;
    });
  }, [confirmed]);

  const liveCounts: Record<string, LivePlayerCounts> = useMemo(
    () => overlayStances(liveStats.live ?? {}, counted, myStances),
    [liveStats.live, counted, myStances],
  );

  const heatBoard = useMemo(
    () => computeHeatBoard(liveStats, elapsed, liveCounts),
    [liveStats, elapsed, liveCounts],
  );

  const voterCount = Math.max(Number(liveStats.voterCount) || 0, 0);

  /** Heat for a player nobody has voted on, so callers never handle undefined. */
  const heatFor = useCallback(
    (playerId: string | number): PlayerHeat =>
      heatBoard[String(playerId)] ?? emptyHeat(String(playerId), voterCount),
    [heatBoard, voterCount],
  );

  /**
   * Take up a stance on a player. Paints instantly and rolls back on failure —
   * the previous flow held the modal open for the whole round-trip, so every
   * vote cost a visible pause.
   */
  const castStance = useCallback(
    async (playerId: string | number, next: PlayerStance) => {
      if (!userId) throw new Error("Sign in to vote");

      const id = String(playerId);
      setPending((current) => ({ ...current, [id]: next }));

      try {
        await castLivePlayerVote({
          groupId,
          currentYear,
          matchId: String(fixtureId),
          timeElapsed: Number(elapsed) || 0,
          playerId: id,
          stance: next,
          userId,
          xpCapReached,
        });
      } catch (error) {
        setPending((current) => {
          const rolled = { ...current };
          delete rolled[id];
          return rolled;
        });
        throw error;
      }
    },
    [userId, groupId, currentYear, fixtureId, elapsed, xpCapReached],
  );

  return {
    /** The crowd's live summary; the sub list reads its `sub_req_*` counts. */
    liveStats,
    /** Per-player crowd verdict, keyed by player id. */
    heatBoard,
    heatFor,
    /** This fan's own stances, pending ones included. */
    myStances,
    voterCount,
    castStance,
  };
}

"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { doc, getDoc, onSnapshot } from "firebase/firestore";

import { clientDB } from "@/lib/firebase/client";
import { EMPTY_PULSE, type MatchPulse } from "@/lib/live/pulse";

type PulseStatus = "loading" | "ready" | "error";

interface MatchPulseValue {
  pulse: MatchPulse;
  status: PulseStatus;
}

const MatchPulseContext = createContext<MatchPulseValue>({ pulse: EMPTY_PULSE, status: "ready" });

/** The crowd's live stances, moods and reactions for this match page. */
export const useMatchPulse = () => useContext(MatchPulseContext);

interface MatchPulseProviderProps {
  groupId: string;
  matchId: string;
  currentYear: string;
  /** In play, finished, or neither yet (nothing to show). */
  phase: "live" | "finished" | "other";
  /**
   * Members get live updates. Everyone else gets the numbers as they stood
   * when the page opened: a public club can draw any number of passers-by, and
   * each open listener is paid for on every update.
   */
  isMember: boolean;
  children: ReactNode;
}

/**
 * One subscription for the whole match page. The mood chart, the pitch and the
 * match feed each used to hold their own, on docs that changed with every tap.
 */
export function MatchPulseProvider({
  groupId,
  matchId,
  currentYear,
  phase,
  isMember,
  children,
}: MatchPulseProviderProps) {
  const [pulse, setPulse] = useState<MatchPulse>(EMPTY_PULSE);
  const [status, setStatus] = useState<PulseStatus>("loading");

  useEffect(() => {
    if (!groupId || !matchId || !currentYear || phase === "other") return;
    let cancelled = false;
    const base = `groups/${groupId}/seasons/${currentYear}`;
    const read = async (collection: string) =>
      (await getDoc(doc(clientDB, `${base}/${collection}`, matchId))).data() ?? {};

    const show = (next: Partial<MatchPulse>) => {
      if (cancelled) return;
      setPulse({ ...EMPTY_PULSE, ...next });
      setStatus("ready");
    };
    const fail = (error: unknown) => {
      console.error("Match pulse failed:", error);
      if (!cancelled) setStatus("error");
    };

    // The full totals, once: for a match that has no summary because nobody
    // has voted in it, or because it was played before summaries existed.
    const fromTotals = async () => {
      const [live, moods, reactions] = await Promise.all(
        ["livePlayerStats", "fixtureMoods", "eventsReactions"].map(read),
      );
      show({ live, moods, reactions });
    };

    if (phase === "finished") {
      // Only the match feed still shows these; the full-time story reads its
      // own, with the whole history.
      read("eventsReactions").then((reactions) => show({ reactions }), fail);
    } else if (isMember) {
      let askedForTotals = false;
      const unsubscribe = onSnapshot(
        doc(clientDB, `${base}/matchPulse`, matchId),
        (snap) => {
          if (snap.exists()) {
            show(snap.data() as MatchPulse);
          } else if (!askedForTotals) {
            askedForTotals = true;
            fromTotals().catch(fail);
          }
        },
        fail,
      );
      return () => {
        cancelled = true;
        unsubscribe();
      };
    } else {
      read("matchPulse")
        .then((data) => (data.publishedAt ? show(data as Partial<MatchPulse>) : fromTotals()))
        .catch(fail);
    }
    return () => {
      cancelled = true;
    };
  }, [groupId, matchId, currentYear, phase, isMember]);

  const value = useMemo(() => ({ pulse, status }), [pulse, status]);
  return <MatchPulseContext.Provider value={value}>{children}</MatchPulseContext.Provider>;
}

"use client";

import { useEffect, useRef } from "react";
import { useDispatch } from "react-redux";
import { Timestamp, doc, onSnapshot } from "firebase/firestore";
import { clientDB } from "@/lib/firebase/client";
import {
  fetchMatchPlayerRatingsAction,
  matchMotmVotesAction,
} from "@/lib/redux/slices/ratingsSlice";

interface GroupRatingsListenerProps {
  groupId: string | number;
  matchId: string | number;
  currentYear: string | number;
}

// Rating aggregates are plain numbers, but a Cloud Function may stamp a
// computed MOTM winner onto the match doc via the Admin SDK. Matches the
// sanitizeData convention used by the ratings/user thunks.
const sanitize = (data: any) => {
  const clean = { ...data };
  Object.keys(clean).forEach((key) => {
    if (clean[key] instanceof Timestamp) {
      clean[key] = clean[key].toDate().toISOString();
    }
  });
  return clean;
};

/**
 * Real-time community ratings for one fixture.
 *
 * Without this, group aggregates were hydrated once from the SSR snapshot in
 * FixtureClientWrapper and never moved again: "TEAM AVG" on a rated card,
 * "STADIUM AVG" on the pitch view and the FanMOTMHighlight winner all stayed
 * frozen at page load, and never even included the viewer's own vote.
 *
 * One doc, playerRatings/{matchId}: the MOTM tally and a `players` map of
 * totalRating / totalSubmits, refreshed at most every 15 seconds. The page used
 * to listen to a doc per player as well, and paid for each on every vote. A
 * match rated before the map existed has none; the server render's copy of
 * those ratings stands.
 */
export const GroupRatingsListener = ({
  groupId,
  matchId,
  currentYear,
}: GroupRatingsListenerProps) => {
  const dispatch = useDispatch();

  // Fingerprint guards, matching GroupPredictionsListener: a snapshot fires for
  // metadata changes too, and re-dispatching identical data would replace the
  // players map with a fresh object identity and re-render every card.
  const lastPlayersRef = useRef<string | null>(null);
  const lastMotmRef = useRef<string | null>(null);

  useEffect(() => {
    if (!groupId || !matchId || !currentYear) return;

    const gid = String(groupId);
    const mid = String(matchId);
    const year = String(currentYear);
    const basePath = `groups/${gid}/seasons/${year}/playerRatings`;

    return onSnapshot(
      doc(clientDB, "groups", gid, "seasons", year, "playerRatings", mid),
      (snapshot) => {
        if (!snapshot.exists()) return;
        const { players, ...motm } = sanitize(snapshot.data());

        const playersPrint = JSON.stringify(players ?? null);
        if (players && lastPlayersRef.current !== playersPrint) {
          lastPlayersRef.current = playersPrint;
          dispatch(
            fetchMatchPlayerRatingsAction({ groupId: gid, matchId: mid, data: players }),
          );
        }

        const motmPrint = JSON.stringify(motm);
        if (lastMotmRef.current !== motmPrint) {
          lastMotmRef.current = motmPrint;
          dispatch(matchMotmVotesAction({ groupId: gid, matchId: mid, data: motm }));
        }
      },
      (error) => {
        console.error(
          "%c🚨 [RatingsListener] Firestore Error:",
          "color: #ef4444; font-weight: bold;",
        );
        console.error(`Path: ${basePath}/${mid}`);
        console.error("Message:", error.message);
      },
    );
  }, [groupId, matchId, currentYear, dispatch]);

  return null;
};

"use client";

import { useEffect } from "react";
import { useDispatch } from "react-redux";
import { doc, onSnapshot } from "firebase/firestore";
import { clientDB } from "@/lib/firebase/client";
import { useAuth } from "@/context/AuthContext";
import { fetchUserMatchData } from "@/lib/redux/slices/userDataSlice";

interface UsersMatchDataListenerProps {
  matchId: string;
  groupId: string;
  currentYear: string;
}

/**
 * Listens to the user's personal data for a specific match
 * (Their specific player ratings, MOTM choice, and mood).
 */
export const UsersMatchDataListener = ({
  matchId,
  groupId,
  currentYear,
}: UsersMatchDataListenerProps) => {
  const dispatch = useDispatch();
  // From context rather than getAuth().currentUser, so signing in on this page
  // (the vote-first lock-in) starts the listener. currentUser was read once at
  // mount and never again, so a fan's replayed pick didn't show until reload.
  const { user } = useAuth();
  const uid = user?.uid;

  useEffect(() => {
    // Guard: We need a user, a group, and a match to listen
    if (!uid || !groupId || !matchId) return;

    const matchRef = doc(
      clientDB,
      "users",
      uid,
      "groups",
      groupId,
      "seasons",
      currentYear,
      "matches",
      matchId,
    );

    const unsubscribe = onSnapshot(
      matchRef,
      (snapshot) => {
        if (snapshot.exists()) {
          const matchData = snapshot.data();
          dispatch(
            fetchUserMatchData({
              matchId,
              data: matchData,
            }),
          );
        }
      },
      (error) => {
        // Log error but don't crash; might be a permissions issue if logout happens
        console.warn("⚠️ [UserListener] Match data access error:", error);
      },
    );

    return () => unsubscribe();
  }, [dispatch, uid, matchId, groupId, currentYear]);

  return null;
};

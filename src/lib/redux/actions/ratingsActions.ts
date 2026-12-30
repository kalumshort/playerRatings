import { createAsyncThunk } from "@reduxjs/toolkit";
import { clientDB } from "@/lib/firebase/client";
import {
  collection,
  getDocs,
  doc,
  getDoc,
  Timestamp,
} from "firebase/firestore";

/**
 * Helper to convert Firestore Timestamps to ISO Strings for Redux serialization
 */
const sanitizeData = (data: any) => {
  const cleanData = { ...data };
  Object.keys(cleanData).forEach((key) => {
    const value = cleanData[key];
    if (value instanceof Timestamp) {
      cleanData[key] = value.toDate().toISOString();
    }
  });
  return cleanData;
};

export const fetchAllPlayersSeasonOverallRating = createAsyncThunk(
  "ratings/fetchAllSeasonOverall",
  async (
    { groupId, currentYear }: { groupId: string; currentYear: string },
    { rejectWithValue },
  ) => {
    // 1. Strict Guard: Stop invalid paths before they are created
    if (!groupId?.trim() || !currentYear?.trim()) {
      console.error("[Ratings Thunk] Aborted: Missing groupId or currentYear", {
        groupId,
        currentYear,
      });
      return rejectWithValue("Missing or invalid parameters");
    }

    try {
      // 2. Safe path construction
      const playersColRef = collection(
        clientDB,
        "groups",
        groupId.trim(),
        "seasons",
        currentYear.trim(),
        "players",
      );

      const querySnapshot = await getDocs(playersColRef);

      const sanitizedRatings: Record<string, any> = {};
      querySnapshot.forEach((doc) => {
        sanitizedRatings[doc.id] = sanitizeData({ ...doc.data(), id: doc.id });
      });

      return { groupId, season: currentYear.trim(), players: sanitizedRatings };
    } catch (error: any) {
      console.error("[Ratings Thunk] Error:", error);
      return rejectWithValue(error.message);
    }
  },
  {
    // Skipped when this season's ratings are already in the store, e.g.
    // seeded from the server render. Without this the client refetched them
    // straight after hydration, and the pending state flashed the list back
    // to a skeleton.
    condition: ({ groupId, currentYear }, { getState }) => {
      const bucket = (getState() as any)?.playerRatings?.byGroupId?.[groupId];
      return !(bucket?.overallLoaded && bucket.season === currentYear?.trim());
    },
  },
);

export const fetchMatchPlayerRatings = createAsyncThunk(
  "ratings/fetchMatchSpecific",
  async (
    {
      matchId,
      groupId,
      currentYear,
    }: { matchId: string; groupId: string; currentYear: string },
    { rejectWithValue },
  ) => {
    try {
      const mid = String(matchId);
      const playersColRef = collection(
        clientDB,
        "groups",
        groupId,
        "seasons",
        currentYear,
        "playerRatings",
        mid,
        "players",
      );
      const motmDocRef = doc(
        clientDB,
        "groups",
        groupId,
        "seasons",
        currentYear,
        "playerRatings",
        mid,
      );

      // One doc holds the MOTM tally and every player's totals. Only matches
      // rated before it did need the doc per player.
      const motmSnapshot = await getDoc(motmDocRef);
      const { players, ...motm } = sanitizeData(motmSnapshot.data() ?? {});
      let playerRatings: Record<string, any> = players;
      if (!playerRatings) {
        playerRatings = {};
        (await getDocs(playersColRef)).forEach((doc) => {
          playerRatings[doc.id] = sanitizeData(doc.data());
        });
      }

      return {
        groupId,
        season: currentYear,
        matchId: mid,
        playerRatings,
        motmData: motmSnapshot.exists() ? motm : null,
      };
    } catch (error: any) {
      return rejectWithValue(error.message);
    }
  },
);

/**
 * Fetches all historical match ratings for a single specific player.
 * Path: groups/${groupId}/seasons/${currentYear}/players/${playerId}/matches
 */
export const fetchPlayerRatingsAllMatches = createAsyncThunk(
  "ratings/fetchPlayerAllMatches",
  async (
    {
      playerId,
      groupId,
      currentYear,
    }: { playerId: string; groupId: string; currentYear: string },
    { rejectWithValue },
  ) => {
    try {
      if (!playerId || !groupId) return;

      const matchesColRef = collection(
        clientDB,
        "groups",
        groupId,
        "seasons",
        currentYear,
        "players",
        playerId,
        "matches",
      );

      const querySnapshot = await getDocs(matchesColRef);

      const matchesData: Record<string, any> = {};
      querySnapshot.forEach((doc) => {
        // We use doc.id as the key (the matchId)
        matchesData[doc.id] = { id: doc.id, ...doc.data() };
      });

      return { groupId, season: currentYear, playerId, matchesData };
    } catch (error: any) {
      console.error("Error getting player ratings:", error);
      return rejectWithValue(error.message);
    }
  },
);

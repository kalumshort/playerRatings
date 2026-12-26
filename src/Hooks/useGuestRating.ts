"use client";

import { useCallback, useEffect, useState } from "react";

import { useAuth } from "@/context/AuthContext";
import { useClubView } from "@/context/ClubViewProvider";
import { trackEvent } from "@/lib/analytics";
import {
  PendingRatings,
  readPendingRatingsFor,
  savePendingRating,
  subscribePendingRatings,
} from "@/lib/guest/pendingRatings";

/**
 * Rate-first for signed-out fans, the full-time twin of useGuestPick.
 *
 * Only a fully signed-out visitor qualifies: a signed-in fan of another club
 * can't join this one without a transfer, so their ratings could never land.
 */
export default function useGuestRating({
  groupData,
  fixture,
  season,
  canRate,
}: {
  groupData: any;
  fixture: any;
  season: string;
  canRate: boolean;
}) {
  const { user, userLoading } = useAuth();
  const { isArchived, isClubArchived } = useClubView();

  const groupId = String(groupData?.id ?? groupData?.groupId ?? "");
  const matchId = String(fixture?.id ?? "");

  const canGuestRate =
    !userLoading &&
    !user &&
    canRate &&
    !isArchived &&
    !isClubArchived &&
    Boolean(groupId && matchId) &&
    groupData?.status !== "archived" &&
    groupData?.isGroupOpen !== false;

  const [pending, setPending] = useState<PendingRatings | null>(null);

  useEffect(() => {
    if (!groupId || !matchId) return;
    const read = () => setPending(readPendingRatingsFor(groupId, matchId));
    read();
    return subscribePendingRatings(read);
  }, [groupId, matchId]);

  const saveRating = useCallback(
    (player: { id: string; name?: string }, rating: number) => {
      const isFirst = !readPendingRatingsFor(groupId, matchId);
      const saved = savePendingRating({ groupId, matchId, season }, player, rating);
      if (saved && isFirst) {
        trackEvent("guest_vote_started", {
          match_id: matchId,
          group_id: groupId,
          kind: "rating",
        });
      }
      return { saved, isFirst };
    },
    [groupId, matchId, season],
  );

  return { canGuestRate, pending: canGuestRate ? pending : null, saveRating };
}

"use client";

import { useCallback, useEffect, useState } from "react";

import { useAuth } from "@/context/AuthContext";
import { useClubView } from "@/context/ClubViewProvider";
import { trackEvent } from "@/lib/analytics";
import {
  PendingPicks,
  PickInput,
  readPendingPicksFor,
  savePendingPick,
  subscribePendingPicks,
} from "@/lib/guest/pendingPicks";

/**
 * Vote-first for signed-out fans: whether this visitor may make a pick that is
 * held until they sign up, and the pick they've already made here.
 *
 * Only a fully signed-out visitor qualifies. A signed-in fan of another club
 * can't join this one without a transfer, so offering them a pick would end in
 * a pick that can never be saved.
 */
export default function useGuestPick({
  groupData,
  fixture,
  isPreMatch,
  season,
}: {
  groupData: any;
  fixture: any;
  isPreMatch: boolean;
  season: string;
}) {
  const { user, userLoading } = useAuth();
  const { isArchived, isClubArchived } = useClubView();

  const groupId = String(groupData?.id ?? groupData?.groupId ?? "");
  const matchId = String(fixture?.id ?? "");
  const kickoff = Number(fixture?.fixture?.timestamp);

  const canGuestPick =
    !userLoading &&
    !user &&
    isPreMatch &&
    !isArchived &&
    !isClubArchived &&
    Boolean(groupId) &&
    groupData?.status !== "archived" &&
    // Same test addUserToGroup applies: only clubs explicitly closed refuse
    // a self-service join. A pick there could never be saved.
    groupData?.isGroupOpen !== false &&
    Number.isFinite(kickoff) &&
    Date.now() < kickoff * 1000;

  const [pending, setPending] = useState<PendingPicks | null>(null);

  useEffect(() => {
    if (!groupId || !matchId) return;
    const read = () => setPending(readPendingPicksFor(groupId, matchId));
    read();
    return subscribePendingPicks(read);
  }, [groupId, matchId]);

  const savePick = useCallback(
    (
      kind: "winner" | "score" | "player_to_watch",
      pick: PickInput,
    ) => {
      const isFirstPick = !readPendingPicksFor(groupId, matchId);
      const saved = savePendingPick(
        { groupId, matchId, season, kickoff },
        pick,
      );
      if (isFirstPick) {
        trackEvent("guest_vote_started", {
          match_id: matchId,
          group_id: groupId,
          kind,
        });
      }
      return saved;
    },
    [groupId, matchId, season, kickoff],
  );

  return {
    canGuestPick,
    pending: canGuestPick ? pending : null,
    savePick,
  };
}

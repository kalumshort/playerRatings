import "server-only";
import { cache } from "react";
import { unstable_cache } from "next/cache";

import { adminDb } from "@/lib/firebase/admin";
import { getClubDirectoryServer } from "@/lib/firebase/firebase-admin-queries";
import { summariseRows, type MateRow } from "./board";

export interface MateLeague {
  id: string;
  name: string;
  ownerId: string;
  code: string;
  memberCount: number;
}

const toLeague = (id: string, d: Record<string, any> | undefined): MateLeague | null =>
  d
    ? {
        id,
        name: String(d.name ?? ""),
        ownerId: String(d.ownerId ?? ""),
        code: String(d.code ?? ""),
        memberCount: Number(d.memberCount) || 0,
      }
    : null;

/** The leagues a fan is in. */
export async function getMyMateLeagues(uid: string): Promise<MateLeague[]> {
  try {
    const index = await adminDb.collection(`users/${uid}/mateLeagues`).get();
    if (index.empty) return [];
    const docs = await adminDb.getAll(...index.docs.map((d) => adminDb.doc(`mateLeagues/${d.id}`)));
    return docs.map((d) => toLeague(d.id, d.data())).filter((l): l is MateLeague => !!l);
  } catch (error) {
    console.error("❌ Mates leagues read failed:", error);
    return [];
  }
}

/** A league and its member uids, or null. */
export const getMateLeague = cache(async (leagueId: string) => {
  if (!/^[A-Za-z0-9]{1,40}$/.test(leagueId)) return null;
  try {
    const ref = adminDb.doc(`mateLeagues/${leagueId}`);
    const [snap, members] = await Promise.all([ref.get(), ref.collection("members").get()]);
    const league = toLeague(snap.id, snap.data());
    return league ? { league, memberUids: members.docs.map((d) => d.id) } : null;
  } catch (error) {
    console.error("❌ Mates league read failed:", error);
    return null;
  }
});

/** What a join link shows before you join: name, size and owner's name. */
export const getMateLeagueByCode = cache(async (code: string) => {
  if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) return null;
  try {
    const codeSnap = await adminDb.doc(`mateLeagueCodes/${code}`).get();
    if (!codeSnap.exists) return null;
    const leagueSnap = await adminDb.doc(`mateLeagues/${codeSnap.get("leagueId")}`).get();
    const league = toLeague(leagueSnap.id, leagueSnap.data());
    if (!league) return null;
    const owner = await adminDb.doc(`userProgress/${league.ownerId}`).get();
    return { league, ownerName: (owner.get("displayName") as string | null) || null };
  } catch (error) {
    console.error("❌ Mates code read failed:", error);
    return null;
  }
});

/**
 * The table: each member's season across all their clubs. One single-field
 * query per member (50 at most), cached for five minutes.
 */
export const getMateLeagueBoard = cache((leagueId: string, memberUids: string[], season: string) =>
  unstable_cache(
    async (): Promise<MateRow[]> => {
      try {
        const [directory, ...perMember] = await Promise.all([
          getClubDirectoryServer(),
          ...memberUids.map((uid) =>
            adminDb.collection("userSeasonProgress").where("uid", "==", uid).get()
              .then((snap) => summariseRows(uid, snap.docs.map((d) => d.data()), season)),
          ),
        ]);
        const clubs = new Map((directory?.clubs ?? []).map((c: any) => [String(c.teamId), c]));
        return perMember.map((m) => {
          const club: any = m.groupId ? clubs.get(String(m.groupId)) : null;
          return {
            uid: m.uid,
            name: m.name,
            club: club ? { name: club.name, slug: club.slug, logoUrl: club.logoUrl ?? null } : null,
            xp: m.xp,
            predictionPoints: m.predictionPoints,
            weekXp: m.weekXp,
          };
        });
      } catch (error) {
        console.error("❌ Mates board read failed:", error);
        return [];
      }
    },
    ["mates-board", leagueId, season, memberUids.slice().sort().join(",")],
    { revalidate: 300 },
  )(),
);

import { getGroupBySlugServer, getTransferPollsServer } from "@/lib/firebase/firebase-admin-queries";
import { FALLBACK_CARD, OG_SIZE, renderOgCard, type OgCard } from "@/lib/og/card";
import { averageScore, choiceShares, pollQuestion } from "@/lib/transfers/polls";

/**
 * The transfers card: the latest poll with a result, as the fans' verdict.
 * "Arsenal fans rate the signing: 7.8/10".
 */
export const alt = "Transfer polls by the fans, on 11Votes";
export const size = OG_SIZE;
export const contentType = "image/png";
export const revalidate = 600;

async function buildCard(clubSlug: string): Promise<OgCard | null> {
  const group: any = await getGroupBySlugServer(clubSlug);
  if (!group) return null;
  const clubName = group.name || group.groupName || "";
  const base: OgCard = {
    eyebrow: "TRANSFER TALK",
    headline: `${clubName} fans rate every signing`,
    accent: "Out of 10, the morning after the deal",
    bars: [],
    footer: `${clubName} fans`,
  };
  if (group.isPublic !== true) return base;

  const polls = await getTransferPollsServer(group.id);
  for (const poll of polls) {
    const avg = averageScore(poll);
    if (avg !== null) {
      return {
        eyebrow: "RATE THE SIGNING",
        headline: `${clubName} fans rate ${poll.playerName}`,
        accent: `${avg.toFixed(1)} out of 10`,
        bars: [],
        footer: `Based on ${poll.totalVotes} fans`,
      };
    }
    const shares = choiceShares(poll);
    if (shares) {
      const yes = poll.kind === "sign" ? "Sign him" : "Good business";
      const no = poll.kind === "sign" ? "Don't" : "Bad business";
      return {
        eyebrow: poll.kind === "sign" ? "SHOULD WE SIGN HIM?" : "GOOD BUSINESS?",
        headline: pollQuestion(poll, clubName),
        accent: null,
        bars: [
          { label: yes, value: `${shares.yes}%` },
          ...(poll.kind === "sign" ? [{ label: "At the right price", value: `${shares.maybe}%` }] : []),
          { label: no, value: `${shares.no}%` },
        ],
        footer: `Based on ${poll.totalVotes} ${clubName} fans`,
      };
    }
  }
  return base;
}

export default async function Image({ params }: { params: Promise<{ clubSlug: string }> }) {
  const { clubSlug } = await params;
  let card: OgCard | null = null;
  try {
    card = await buildCard(clubSlug);
  } catch (error) {
    console.error("❌ transfers OG image:", error);
  }
  return renderOgCard(card ?? FALLBACK_CARD);
}

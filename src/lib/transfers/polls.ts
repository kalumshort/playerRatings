/**
 * Transfer polls on the client and in server components. Pure: no Firestore,
 * so the Node tests import it directly.
 *
 * Keep KINDS, CHOICES and MIN_VOTES in step with functions/transfers/polls.js
 * and isValidPollVote in firestore.rules. MIN_VOTES duplicates
 * MIN_VOTES_FOR_SPLIT (src/lib/utils/socialProof.ts) because the plain-Node
 * tests can't resolve the "@/" alias.
 */

export type PollKind = "rate" | "sign" | "sale";
export type PollChoice = "yes" | "maybe" | "no";
export type PollVote = number | PollChoice;

export interface TransferPoll {
  id: string;
  groupId: string;
  kind: PollKind;
  playerId: number | null;
  playerName: string;
  date: string;
  fee: string | null;
  otherClub: { id: number | null; name: string | null; logo: string | null };
  source: "feed" | "admin";
  totalVotes: number;
  scoreSum: number;
  tally: Partial<Record<string, number>>;
  closed: boolean;
  /** Millis. */
  createdAt: number;
  /** Millis. */
  closesAt: number;
}

export const MIN_VOTES = 5;
export const CHOICES: PollChoice[] = ["yes", "maybe", "no"];
export const SCORES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

const CHOICE_LABELS: Record<Exclude<PollKind, "rate">, Record<PollChoice, string>> = {
  sign: { yes: "Yes, sign him", maybe: "At the right price", no: "No" },
  sale: { yes: "Good business", maybe: "Not sure", no: "Bad business" },
};

export function choiceLabel(kind: PollKind, choice: PollChoice): string {
  return kind === "rate" ? choice : CHOICE_LABELS[kind][choice];
}

export function isValidVote(kind: PollKind, value: unknown): value is PollVote {
  if (kind === "rate") {
    return Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 10;
  }
  return CHOICES.includes(value as PollChoice);
}

export function isPollOpen(poll: Pick<TransferPoll, "closed" | "closesAt">, nowMs = Date.now()) {
  return !poll.closed && nowMs < poll.closesAt;
}

/** The poll's question, as a heading. */
export function pollQuestion(poll: Pick<TransferPoll, "kind" | "playerName" | "otherClub">, clubName: string) {
  const other = poll.otherClub?.name;
  switch (poll.kind) {
    case "rate":
      return `Rate the signing: ${poll.playerName}`;
    case "sign":
      return `Should ${clubName} sign ${poll.playerName}?`;
    case "sale":
      return other
        ? `${poll.playerName} to ${other}: good business?`
        : `${poll.playerName} sold: good business?`;
  }
}

/** One line of context under the question. */
export function pollContext(poll: Pick<TransferPoll, "kind" | "otherClub" | "fee">) {
  const other = poll.otherClub?.name;
  const parts: string[] = [];
  if (poll.kind === "rate" && other) parts.push(`From ${other}`);
  if (poll.kind === "sign" && other) parts.push(`Currently at ${other}`);
  if (poll.kind === "sale" && other) parts.push(`Joined ${other}`);
  if (poll.fee) parts.push(poll.fee);
  return parts.join(" · ");
}

/** Average out of 10, one decimal, or null with too few votes. */
export function averageScore(poll: Pick<TransferPoll, "kind" | "totalVotes" | "scoreSum">) {
  if (poll.kind !== "rate" || poll.totalVotes < MIN_VOTES) return null;
  return Math.round((poll.scoreSum / poll.totalVotes) * 10) / 10;
}

/** Each choice's share as a whole percentage, or null with too few votes. */
export function choiceShares(poll: Pick<TransferPoll, "kind" | "totalVotes" | "tally">) {
  if (poll.kind === "rate" || poll.totalVotes < MIN_VOTES) return null;
  const out = {} as Record<PollChoice, number>;
  for (const choice of CHOICES) {
    out[choice] = Math.round(((poll.tally[choice] ?? 0) / poll.totalVotes) * 100);
  }
  return out;
}

/**
 * The quotable result, or null below the minimum sample.
 * "Arsenal fans rate the Isak signing 7.8/10" · "64% of Arsenal fans say sign him".
 */
export function pollVerdict(poll: TransferPoll, clubName: string): string | null {
  const avg = averageScore(poll);
  if (avg !== null) return `${clubName} fans rate the ${poll.playerName} signing ${avg.toFixed(1)}/10`;
  const shares = choiceShares(poll);
  if (!shares) return null;
  if (poll.kind === "sign") {
    return `${shares.yes + shares.maybe}% of ${clubName} fans would sign ${poll.playerName}${shares.maybe ? ` (${shares.maybe}% only at the right price)` : ""}`;
  }
  return `${shares.yes}% of ${clubName} fans call selling ${poll.playerName} good business`;
}

/** Open polls first (newest first), then closed ones (newest first). */
export function sortPolls<T extends Pick<TransferPoll, "closed" | "closesAt" | "createdAt">>(polls: T[], nowMs = Date.now()) {
  return [...polls].sort((a, b) => {
    const openA = isPollOpen(a, nowMs) ? 1 : 0;
    const openB = isPollOpen(b, nowMs) ? 1 : 0;
    if (openA !== openB) return openB - openA;
    return b.createdAt - a.createdAt;
  });
}

export function playerPhoto(playerId: number | null) {
  return playerId ? `https://media.api-sports.io/football/players/${playerId}.png` : null;
}

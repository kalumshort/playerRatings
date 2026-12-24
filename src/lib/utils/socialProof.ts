/**
 * Below this many votes a split is noise: one fan reads as "100% expect a
 * win". Cards show an invitation to be among the first instead of percentages.
 */
export const MIN_VOTES_FOR_SPLIT = 5;

export const hasEnoughVotes = (totalVotes: number) =>
  totalVotes >= MIN_VOTES_FOR_SPLIT;

export function basedOnFans(totalVotes: number) {
  return hasEnoughVotes(totalVotes)
    ? `Based on ${totalVotes.toLocaleString("en-GB")} fans`
    : "Be one of the first to call it";
}

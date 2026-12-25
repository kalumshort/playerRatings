/**
 * Suggested captions for the "Ready to post" page: one per card, in the brand
 * voice (short, second person, every claim a real number from the page).
 *
 * Pure, so it's tested without Firestore.
 */

const BASE = "https://11votes.com";

export function resultCaption({
  clubName,
  clubSlug,
  matchId,
  home,
  away,
  score,
  lead,
}: {
  clubName: string;
  clubSlug: string;
  matchId: string | number;
  home: string;
  away: string;
  score: string;
  /** The verdict sentence, when enough fans rated to quote it. */
  lead: string | null;
}): string {
  const url = `${BASE}/${clubSlug}/fixture/${matchId}`;
  const opener = lead ?? `${home} ${score} ${away}. How would you rate them, ${clubName} fans?`;
  return `${opener}\n\nRate every player: ${url}`;
}

export function previewCaption({
  clubSlug,
  matchId,
  home,
  away,
  kickoff,
}: {
  clubSlug: string;
  matchId: string | number;
  home: string;
  away: string;
  /** "Sat 15:00". */
  kickoff: string | null;
}): string {
  const url = `${BASE}/${clubSlug}/fixture/${matchId}`;
  const when = kickoff ? ` (${kickoff})` : "";
  return `${home} v ${away}${when}. Call the score and pick your XI before kick-off: ${url}`;
}

export function managerCaption({
  clubSlug,
  sentence,
}: {
  clubSlug: string;
  sentence: string;
}): string {
  return `${sentence}\n\nRate the manager after every match: ${BASE}/${clubSlug}/manager`;
}

export function wrappedCaption({
  clubName,
  clubSlug,
  seasonLabel,
  playerOfSeason,
}: {
  clubName: string;
  clubSlug: string;
  /** "2026/27". */
  seasonLabel: string;
  playerOfSeason?: { name: string; average: number; votes: number } | null;
}): string {
  const url = `${BASE}/${clubSlug}/wrapped`;
  const lead = playerOfSeason
    ? `${clubName} fans' Player of the Season ${seasonLabel}: ${playerOfSeason.name}, rated ${playerOfSeason.average.toFixed(1)} across ${playerOfSeason.votes} votes.`
    : `${clubName} fans' ${seasonLabel} season, in numbers.`;
  return `${lead}\n\nSee the full Wrapped, and your own season: ${url}`;
}

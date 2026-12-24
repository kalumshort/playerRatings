/**
 * A club's fixtures as an iCalendar feed (RFC 5545).
 *
 * Subscribed to from the schedule page, so a fan's own calendar reminds them
 * before every match, with a link straight to the predictions. It reaches
 * iPhone fans who will never install the app, and asks no permission.
 *
 * Pure: no Firestore, so the format is tested on its own.
 */

export interface CalendarFixture {
  id: string | number;
  fixture?: {
    timestamp?: number;
    venue?: { name?: string | null; city?: string | null };
    status?: { short?: string };
  };
  league?: { name?: string };
  teams?: { home?: { name?: string }; away?: { name?: string } };
  goals?: { home?: number | null; away?: number | null };
}

const MATCH_LENGTH_SECONDS = 2 * 60 * 60;
const FINISHED = ["FT", "AET", "PEN"];
const CALLED_OFF = ["CANC", "ABD", "AWD", "WO"];
const UNCONFIRMED = ["TBD", "PST"];

/** 20270112T150000Z */
const icsDate = (seconds: number) =>
  new Date(seconds * 1000).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/** Escape text per RFC 5545 §3.3.11. */
export const icsEscape = (text: string) =>
  text
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");

/**
 * Fold lines longer than 75 octets (RFC 5545 §3.1). Counts UTF-8 bytes and
 * never splits a character, so club names with accents survive.
 */
export function foldLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = "";
  let bytes = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    const limit = parts.length === 0 ? 75 : 74; // continuation lines start with a space
    if (bytes + size > limit) {
      parts.push(current);
      current = "";
      bytes = 0;
    }
    current += char;
    bytes += size;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

export function buildClubCalendar({
  clubName,
  clubSlug,
  fixtures,
  siteUrl = "https://11votes.com",
  nowSeconds = Math.floor(Date.now() / 1000),
}: {
  clubName: string;
  clubSlug: string;
  fixtures: CalendarFixture[];
  siteUrl?: string;
  nowSeconds?: number;
}): string {
  const stamp = icsDate(nowSeconds);
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//11Votes//Club fixtures//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${icsEscape(`${clubName} fixtures · 11Votes`)}`,
    `X-WR-CALDESC:${icsEscape(`Every ${clubName} match, with a link to make your call.`)}`,
    // Ask subscribing calendars to re-check every few hours: kick-off times move.
    "REFRESH-INTERVAL;VALUE=DURATION:PT6H",
    "X-PUBLISHED-TTL:PT6H",
  ];

  for (const f of fixtures) {
    const start = Number(f.fixture?.timestamp);
    if (!Number.isFinite(start)) continue;
    const status = f.fixture?.status?.short ?? "";
    const home = f.teams?.home?.name ?? "Home";
    const away = f.teams?.away?.name ?? "Away";
    const url = `${siteUrl}/${clubSlug}/fixture/${f.id}`;
    const finished = FINISHED.includes(status);

    const summary = finished
      ? `${home} ${f.goals?.home ?? 0}-${f.goals?.away ?? 0} ${away}`
      : `${home} v ${away}`;
    const description = finished
      ? `See how ${clubName} fans rated every player: ${url}`
      : `Predict the result, pick the XI and rate the players with ${clubName} fans: ${url}`;
    const venue = [f.fixture?.venue?.name, f.fixture?.venue?.city].filter(Boolean).join(", ");

    lines.push(
      "BEGIN:VEVENT",
      `UID:${f.id}@11votes.com`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${icsDate(start)}`,
      `DTEND:${icsDate(start + MATCH_LENGTH_SECONDS)}`,
      `SUMMARY:${icsEscape(summary)}`,
      `DESCRIPTION:${icsEscape(description)}`,
      `URL:${url}`,
    );
    if (venue) lines.push(`LOCATION:${icsEscape(venue)}`);
    if (f.league?.name) lines.push(`CATEGORIES:${icsEscape(f.league.name)}`);
    if (CALLED_OFF.includes(status)) lines.push("STATUS:CANCELLED");
    else if (UNCONFIRMED.includes(status)) lines.push("STATUS:TENTATIVE");
    else lines.push("STATUS:CONFIRMED");

    // A reminder two hours out, while predictions are still open.
    if (!finished && !CALLED_OFF.includes(status) && start > nowSeconds) {
      lines.push(
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        "TRIGGER:-PT2H",
        `DESCRIPTION:${icsEscape(`${home} v ${away}: make your call on 11Votes`)}`,
        "END:VALARM",
      );
    }
    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}

/**
 * Club calendar feed suite.
 *
 * Run with:  npm run test:calendar
 *
 * Calendar apps are strict and silent: a malformed feed just fails to
 * subscribe, with no error the fan can report. So the cases pin the format.
 */
import assert from "node:assert/strict";

import { buildClubCalendar, foldLine, icsEscape } from "../src/lib/calendar/ics.ts";

let passed = 0;
let failed = 0;
const test = (name, fn) => {
  try {
    fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL ${name}\n       ${err.message}`);
  }
};

const NOW = Date.UTC(2027, 0, 10, 12) / 1000;
const fx = (id, hoursFromNow, status = "NS", extra = {}) => ({
  id,
  fixture: {
    timestamp: NOW + hoursFromNow * 3600,
    venue: { name: "Emirates Stadium", city: "London" },
    status: { short: status },
  },
  league: { name: "Premier League" },
  teams: { home: { name: "Arsenal" }, away: { name: "Chelsea" } },
  goals: { home: 2, away: 1 },
  ...extra,
});

const build = (fixtures) =>
  buildClubCalendar({ clubName: "Arsenal", clubSlug: "arsenal", fixtures, nowSeconds: NOW });

test("lines end in CRLF and the calendar is closed", () => {
  const ics = build([fx(1, 24)]);
  assert.ok(ics.startsWith("BEGIN:VCALENDAR\r\n"));
  assert.ok(ics.endsWith("END:VCALENDAR\r\n"));
  assert.ok(!/[^\r]\n/.test(ics), "bare LF found");
});

test("an upcoming match has UTC times, a link and a 2-hour reminder", () => {
  const ics = build([fx(123, 24)]);
  assert.ok(ics.includes("UID:123@11votes.com"));
  assert.ok(ics.includes("DTSTART:20270111T120000Z"));
  assert.ok(ics.includes("DTEND:20270111T140000Z"));
  assert.ok(ics.includes("URL:https://11votes.com/arsenal/fixture/123"));
  assert.ok(ics.includes("SUMMARY:Arsenal v Chelsea"));
  assert.ok(ics.includes("TRIGGER:-PT2H"));
});

test("a finished match shows the score and carries no reminder", () => {
  const ics = build([fx(5, -48, "FT")]);
  assert.ok(ics.includes("SUMMARY:Arsenal 2-1 Chelsea"));
  assert.ok(!ics.includes("VALARM"));
});

test("called-off matches are cancelled; postponed ones tentative", () => {
  assert.ok(build([fx(6, 24, "CANC")]).includes("STATUS:CANCELLED"));
  assert.ok(build([fx(7, 24, "PST")]).includes("STATUS:TENTATIVE"));
});

test("commas and semicolons in text are escaped", () => {
  assert.equal(icsEscape("Emirates Stadium, London; N5"), "Emirates Stadium\\, London\\; N5");
  assert.ok(build([fx(8, 24)]).includes("LOCATION:Emirates Stadium\\, London"));
});

test("long lines fold at 75 bytes without splitting characters", () => {
  const long = "DESCRIPTION:" + "Atlético é ".repeat(20);
  const folded = foldLine(long);
  const enc = new TextEncoder();
  for (const line of folded.split("\r\n")) assert.ok(enc.encode(line).length <= 75, line);
  assert.equal(folded.split("\r\n").map((l, i) => (i ? l.slice(1) : l)).join(""), long);
});

test("fixtures without a kick-off time are left out", () => {
  const ics = build([{ id: 9, fixture: {} }, fx(10, 24)]);
  assert.ok(!ics.includes("UID:9@"));
  assert.ok(ics.includes("UID:10@"));
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);

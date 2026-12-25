/**
 * Sprint 4 suite: the club home's matchday plan and attributed share links.
 *
 * Run with:  npm run test:loops
 */
import assert from "node:assert/strict";

import { matchdayPlan } from "../src/lib/matchday.ts";
import { attributedUrl, readAttribution, refFor } from "../src/lib/share/attribution.ts";
import { buildManagerSeasons, managerSentence } from "../src/lib/manager/approval.ts";
import { managerCaption, previewCaption, resultCaption } from "../src/lib/admin/captions.ts";

let passed = 0;
let failed = 0;
const test = (name, fn) => {
  try {
    fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL ${name}\n${err.stack}`);
  }
};

const fx = (short, elapsed = null) => ({ fixture: { status: { short, elapsed } } });

console.log("\nMatchday plan\n");

test("before kick-off, nothing done: make your call", () => {
  const p = matchdayPlan(fx("NS"), undefined);
  assert.equal(p.stage, "predict");
  assert.equal(p.cta, "Make your call");
  assert.deepEqual(p.steps.map((s) => s.done), [false, false, false, false]);
  assert.equal(p.complete, false);
});

test("before kick-off, some done: finish your calls", () => {
  const p = matchdayPlan(fx("NS"), { result: "home" });
  assert.equal(p.cta, "Finish your calls");
  assert.equal(p.steps[0].done, true);
});

test("before kick-off, all done: complete", () => {
  const p = matchdayPlan(fx("NS"), {
    result: "home", ScorePrediction: "2-1", preMatchMotm: 1, teamSubmitted: true,
  });
  assert.equal(p.complete, true);
  assert.equal(p.cta, "See the crowd's calls");
});

test("live before 80': the live window", () => {
  const p = matchdayPlan(fx("2H", 60), { moodTaps: 2 });
  assert.equal(p.stage, "live");
  assert.deepEqual(p.steps.map((s) => s.done), [true, false, false]);
});

test("live from 80': ratings open", () => {
  const p = matchdayPlan(fx("2H", 80), {});
  assert.equal(p.stage, "rate");
  assert.equal(p.cta, "Rate the XI");
});

test("full time, not rated: rate", () => {
  const p = matchdayPlan(fx("FT"), { ratingsSubmitted: true });
  assert.equal(p.stage, "rate");
  assert.equal(p.complete, false);
});

test("full time, rated and voted: the verdict", () => {
  const p = matchdayPlan(fx("FT"), { ratingsSubmitted: true, motmVote: "1" });
  assert.equal(p.stage, "verdict");
  assert.equal(p.cta, "See the fans' verdict");
});

test("postponed or missing status: no card", () => {
  assert.equal(matchdayPlan(fx("PST"), {}), null);
  assert.equal(matchdayPlan({}, {}), null);
});

console.log("\nAttributed share links\n");

test("tags a page URL and drops the hash", () => {
  const url = attributedUrl("https://11votes.com/arsenal/fixture/1#ratings", {
    contentType: "ratings", medium: "share", uid: "abcdefghijklmnop",
  });
  const u = new URL(url);
  assert.equal(u.hash, "");
  assert.equal(u.searchParams.get("ref"), "abcdefghij");
  assert.equal(u.searchParams.get("utm_source"), "share");
  assert.equal(u.searchParams.get("utm_medium"), "share");
  assert.equal(u.searchParams.get("utm_campaign"), "ratings");
});

test("keeps other params, replaces someone else's attribution", () => {
  const url = attributedUrl(
    "https://11votes.com/x?season=2025&ref=OTHER&utm_medium=copy",
    { contentType: "lineup", medium: "download", uid: null },
  );
  const u = new URL(url);
  assert.equal(u.searchParams.get("season"), "2025");
  assert.equal(u.searchParams.get("ref"), null);
  assert.equal(u.searchParams.get("utm_medium"), "download");
});

test("defaults when medium and type are unknown", () => {
  const u = new URL(attributedUrl("https://11votes.com/", {}));
  assert.equal(u.searchParams.get("utm_medium"), "unknown");
  assert.equal(u.searchParams.get("utm_campaign"), "card");
});

test("an unparseable URL comes back unchanged", () => {
  assert.equal(attributedUrl("not a url", { uid: "x" }), "not a url");
});

test("refFor never returns the whole uid", () => {
  assert.equal(refFor("abcdefghijklmnopqrstuvwxyz").length, 10);
  assert.equal(refFor(null), null);
});

test("readAttribution: only share visits, values sanitised", () => {
  assert.equal(readAttribution(new URLSearchParams("utm_source=google")), null);
  assert.deepEqual(
    readAttribution(new URLSearchParams("utm_source=share&ref=abc123&utm_medium=copy&utm_campaign=<x>")),
    { ref: "abc123", medium: "copy", campaign: null },
  );
});

console.log("\nManager approval\n");

const CLUB = 42;
const mkFixture = (id, ts, homeId, gh, ga, coachId = 7) => ({
  id: String(id),
  fixture: { timestamp: ts },
  teams: {
    home: { id: homeId, name: homeId === CLUB ? "Arsenal" : "Chelsea" },
    away: { id: homeId === CLUB ? 99 : CLUB, name: homeId === CLUB ? "Chelsea" : "Arsenal" },
  },
  goals: { home: gh, away: ga },
  lineups: [{ team: { id: CLUB }, coach: { id: coachId, name: "M. Arteta", photo: "p.png" } }],
});

// Seven matches, the first two poorly rated, the last five well.
const fixtures = [1, 2, 3, 4, 5, 6, 7].map((n) =>
  mkFixture(n, 1000 + n, n % 2 ? CLUB : 99, 2, 1),
);
const ratings = {
  coach_7: Object.fromEntries(
    [1, 2, 3, 4, 5, 6, 7].map((n) => [String(n), { totalRating: n <= 2 ? 15 : 24, totalSubmits: 3 }]),
  ),
};

test("season and form averages are vote-weighted, with the trend", () => {
  const [m] = buildManagerSeasons({ ratings, fixtures, clubId: CLUB });
  assert.equal(m.name, "M. Arteta");
  assert.equal(m.matches.length, 7);
  assert.equal(m.totalVotes, 21);
  // (2*15 + 5*24) / 21 = 7.14
  assert.equal(m.seasonAverage, 7.1);
  assert.equal(m.formAverage, 8);
  // before: 30/6 = 5.0
  assert.equal(m.trend, 3);
});

test("results are read from the club's side", () => {
  const [m] = buildManagerSeasons({ ratings, fixtures, clubId: CLUB });
  const home = m.matches.find((x) => x.home);
  const away = m.matches.find((x) => !x.home);
  assert.equal(home.result, "W");
  assert.equal(away.result, "L");
  assert.equal(away.score, "1–2");
  assert.equal(away.opponent, "Chelsea");
});

test("below 5 votes nothing is quoted", () => {
  const thin = { coach_7: { 1: { totalRating: 8, totalSubmits: 1 } } };
  const [m] = buildManagerSeasons({ ratings: thin, fixtures, clubId: CLUB });
  assert.equal(m.seasonAverage, null);
  assert.equal(managerSentence(m, "Arsenal"), null);
});

test("current manager first; nameless coaches dropped", () => {
  const two = {
    coach_7: { 1: { totalRating: 8, totalSubmits: 1 } },
    coach_8: { 7: { totalRating: 8, totalSubmits: 1 } },
    coach_9: { 3: { totalRating: 8, totalSubmits: 1 } },
  };
  const fx2 = fixtures.map((f) => (f.id === "7" ? mkFixture(7, 1007, CLUB, 1, 1, 8) : f));
  const out = buildManagerSeasons({ ratings: two, fixtures: fx2, clubId: CLUB });
  assert.deepEqual(out.map((m) => m.coachId), ["coach_8", "coach_7"]);
});

test("sentence names the trend", () => {
  const [m] = buildManagerSeasons({ ratings, fixtures, clubId: CLUB });
  assert.equal(
    managerSentence(m, "Arsenal"),
    "Arsenal fans rate Arteta 7.1 this season, 8.0 over the last 5 (up 3.0). Based on 21 votes.",
  );
});

console.log("\nCaptions\n");

test("result caption leads with the verdict when there is one", () => {
  const c = resultCaption({
    clubName: "Arsenal", clubSlug: "arsenal", matchId: 1, home: "Arsenal", away: "Chelsea",
    score: "2–1", lead: "Arsenal fans voted Saka Man of the Match (40% of votes). Based on 9 fans.",
  });
  assert.ok(c.startsWith("Arsenal fans voted Saka"));
  assert.ok(c.endsWith("Rate every player: https://11votes.com/arsenal/fixture/1"));
});

test("result caption without a verdict asks the question", () => {
  const c = resultCaption({
    clubName: "Arsenal", clubSlug: "arsenal", matchId: 1, home: "Arsenal", away: "Chelsea",
    score: "2–1", lead: null,
  });
  assert.ok(c.startsWith("Arsenal 2–1 Chelsea. How would you rate them, Arsenal fans?"));
});

test("preview and manager captions link to the right page", () => {
  assert.equal(
    previewCaption({ clubSlug: "arsenal", matchId: 9, home: "Arsenal", away: "Spurs", kickoff: "Sat 15:00" }),
    "Arsenal v Spurs (Sat 15:00). Call the score and pick your XI before kick-off: https://11votes.com/arsenal/fixture/9",
  );
  assert.ok(managerCaption({ clubSlug: "arsenal", sentence: "X." }).endsWith("https://11votes.com/arsenal/manager"));
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);

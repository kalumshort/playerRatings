/**
 * Both-sides match page and the embeddable widget.
 * Run with:  npm run test:derby
 */
import assert from "node:assert/strict";

import { DERBY_MIN_VOTES, derbySentence, derbySide, sidePrediction } from "../src/lib/derby/derby.ts";
import { embedHtml, esc, latestFinished } from "../src/lib/embed/widget.ts";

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

console.log("Both sides");

test("each side's split is read from its own point of view", () => {
  const r = { home: 6, draw: 2, away: 2, totalVotes: 10 };
  assert.deepEqual(sidePrediction(r, "home"), { own: 60, draw: 20, other: 20, total: 10 });
  assert.deepEqual(sidePrediction(r, "away"), { own: 20, draw: 20, other: 60, total: 10 });
  assert.equal(sidePrediction({ ...r, totalVotes: DERBY_MIN_VOTES - 1 }, "home"), null);
  assert.equal(sidePrediction(null, "home"), null);
});

test("a side keeps players only, top three, with its Fan MOTM", () => {
  const verdict = {
    rows: [
      { id: "1", name: "A", isCoach: false, average: 8, votes: 6 },
      { id: "coach_9", name: "Boss", isCoach: true, average: 9, votes: 6 },
      { id: "2", name: "B", isCoach: false, average: 7.5, votes: 6 },
      { id: "3", name: "C", isCoach: false, average: 7, votes: 6 },
      { id: "4", name: "D", isCoach: false, average: 6, votes: 6 },
    ],
    raters: 6,
    motm: { id: "1", name: "A", share: 50, votes: 3 },
  };
  const s = derbySide({ clubId: "42", name: "Arsenal", slug: "arsenal", side: "home", predictions: null, verdict });
  assert.deepEqual(s.top.map((p) => p.id), ["1", "2", "3"]);
  assert.equal(s.motm.name, "A");
  assert.equal(s.prediction, null);
});

test("the sentence needs both sides to have enough", () => {
  const mk = (name, own, motm, raters) => ({ clubId: "1", name, slug: "x", prediction: own == null ? null : { own, draw: 10, other: 10, total: 9 }, top: [], motm, raters });
  assert.equal(
    derbySentence(mk("Arsenal", 70, { name: "Saka", share: 40, votes: 4 }, 8), mk("Spurs", 55, { name: "Son", share: 30, votes: 3 }, 6)),
    "70% of Arsenal fans backed their side; 55% of Spurs fans backed theirs. Fan Men of the Match: Saka and Son.",
  );
  assert.equal(derbySentence(mk("Arsenal", null, null, 0), mk("Spurs", 55, null, 0)), null);
});

console.log("Embed widget");

test("the latest finished match is picked", () => {
  const f = (id, ts, short) => ({ id, timestamp: ts, fixture: { status: { short } } });
  assert.equal(latestFinished([f("1", 100, "FT"), f("2", 300, "NS"), f("3", 200, "PEN")]).id, "3");
  assert.equal(latestFinished([f("2", 300, "NS")]), null);
});

test("everything from the data is escaped", () => {
  assert.equal(esc(`<a href="x">'&`), "&lt;a href=&quot;x&quot;&gt;&#39;&amp;");
  const html = embedHtml({
    clubName: "<Arsenal>",
    clubSlug: "arsenal",
    fixture: { id: 9, teams: { home: { name: "Arsenal" }, away: { name: "<script>" } }, goals: { home: 2, away: 1 } },
    verdict: { rows: [{ id: "1", name: "<b>Saka</b>", isCoach: false, average: 8.25, votes: 3 }], raters: 3, motm: { name: "Saka\"", share: 60 } },
  });
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(html.includes("&lt;b&gt;Saka&lt;/b&gt;"));
  assert.ok(html.includes("Based on 3 &lt;Arsenal&gt; fans"));
  assert.ok(html.includes("https://11votes.com/arsenal/fixture/9?utm_source=embed"));
});

test("a match with no ratings says so", () => {
  const html = embedHtml({ clubName: "Arsenal", clubSlug: "arsenal", fixture: null, verdict: null });
  assert.ok(html.includes("No fan ratings for this one yet."));
  assert.ok(html.includes("https://11votes.com/arsenal?utm_source=embed"));
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);

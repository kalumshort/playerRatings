/**
 * Fan verdict suite: the server-rendered ratings table and the meta
 * description sentence on finished fixture pages.
 *
 * Run with:  npm run test:seo
 */
import assert from "node:assert/strict";

import { buildFanVerdict, isQuotable, shortName, verdictSentence } from "../src/lib/seo/fanVerdict.ts";
import { buildSeasonTable, seasonTableSentence } from "../src/lib/seo/playerSeason.ts";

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

const CLUB = 42;
const fixture = {
  lineups: [
    {
      team: { id: CLUB },
      coach: { id: 7, name: "M. Arteta" },
      startXI: [
        { player: { id: 1, name: "B. Saka" } },
        { player: { id: 2, name: "D. Rice" } },
      ],
      substitutes: [{ player: { id: 3, name: "L. Trossard" } }],
    },
    { team: { id: 99 }, startXI: [{ player: { id: 50, name: "Opponent" } }] },
  ],
  events: [
    {
      type: "subst",
      team: { id: CLUB },
      player: { id: 2, name: "D. Rice" },
      assist: { id: 4, name: "E. Nwaneri" },
    },
  ],
};

const players = {
  1: { totalRating: 85, totalSubmits: 10 }, // 8.5
  2: { totalRating: 70, totalSubmits: 10 }, // 7.0
  4: { totalRating: 16, totalSubmits: 2 }, // 8.0, named from the sub event
  50: { totalRating: 9, totalSubmits: 1 }, // the other side: no name, dropped
  3: { totalRating: 0, totalSubmits: 0 }, // nobody rated: dropped
  coach_7: { totalRating: 90, totalSubmits: 10 }, // 9.0 but listed last
};

const motm = { motmTotalVotes: 12, playerVotes: { 1: 5, 2: 7 } };

test("rows: named, rated, sorted by average with the coach last", () => {
  const v = buildFanVerdict({ fixture, clubId: CLUB, players, motm });
  assert.deepEqual(
    v.rows.map((r) => [r.id, r.average, r.votes]),
    [["1", 8.5, 10], ["4", 8, 2], ["2", 7, 10], ["coach_7", 9, 10]],
  );
  assert.equal(v.rows.at(-1).isCoach, true);
  assert.equal(v.rows.at(-1).playerId, null);
  assert.equal(v.rows[0].playerId, "1");
});

test("raters is the most votes on any one row", () => {
  assert.equal(buildFanVerdict({ fixture, clubId: CLUB, players, motm }).raters, 10);
});

test("motm: most votes with its share of all votes", () => {
  const v = buildFanVerdict({ fixture, clubId: CLUB, players, motm });
  assert.deepEqual(v.motm, { id: "2", name: "D. Rice", votes: 7, share: 58 });
});

test("clubId as a string matches numeric lineup ids", () => {
  const v = buildFanVerdict({ fixture, clubId: "42", players, motm });
  assert.equal(v.rows.length, 4);
});

test("squad names fill gaps, lineup names win", () => {
  const v = buildFanVerdict({
    fixture: {},
    clubId: CLUB,
    players: { 1: { totalRating: 8, totalSubmits: 1 } },
    motm: null,
    squadNames: { 1: "Bukayo Saka" },
  });
  assert.equal(v.rows[0].name, "Bukayo Saka");
  const w = buildFanVerdict({ fixture, clubId: CLUB, players, motm, squadNames: { 1: "X" } });
  assert.equal(w.rows[0].name, "B. Saka");
});

test("no ratings: empty verdict and no sentence", () => {
  const v = buildFanVerdict({ fixture, clubId: CLUB, players: null, motm: null });
  assert.deepEqual(v, { rows: [], raters: 0, motm: null, motmVotes: 0 });
  assert.equal(verdictSentence(v, "Arsenal"), null);
});

test("sentence: MOTM and a different top-rated player", () => {
  const v = buildFanVerdict({ fixture, clubId: CLUB, players, motm });
  assert.equal(
    verdictSentence(v, "Arsenal"),
    "Arsenal fans voted D. Rice Man of the Match (58% of votes) and rated B. Saka highest at 8.5. Based on 10 fans.",
  );
});

test("sentence: MOTM is also top-rated", () => {
  const v = buildFanVerdict({
    fixture, clubId: CLUB, players,
    motm: { motmTotalVotes: 4, playerVotes: { 1: 4 } },
  });
  assert.equal(
    verdictSentence(v, "Arsenal"),
    "Arsenal fans voted B. Saka Man of the Match (100% of votes), rated 8.5. Based on 10 fans.",
  );
});

test("sentence: ratings without a MOTM vote", () => {
  const v = buildFanVerdict({
    fixture, clubId: CLUB, players: { 1: { totalRating: 35, totalSubmits: 5 } }, motm: null,
  });
  assert.equal(verdictSentence(v, "Arsenal"), "Arsenal fans rated B. Saka highest at 7.0. Based on 5 fans.");
});

test("fewer than 5 raters: table rows kept, nothing quoted", () => {
  const v = buildFanVerdict({
    fixture, clubId: CLUB, players: { 1: { totalRating: 40, totalSubmits: 4 } },
    motm: { motmTotalVotes: 4, playerVotes: { 1: 4 } },
  });
  assert.equal(v.rows.length, 1);
  assert.equal(isQuotable(v), false);
  assert.equal(verdictSentence(v, "Arsenal"), null);
});

test("shortName keeps the surname", () => {
  assert.equal(shortName("B. Saka"), "Saka");
  assert.equal(shortName("Rodri"), "Rodri");
});

const squad = {
  activeSquad: [
    { id: 1, name: "B. Saka", position: "Attacker" },
    { id: 2, name: "D. Rice", position: "Midfielder" },
    { id: 4720, name: "Placeholder", position: "Midfielder" },
  ],
  seasonSquad: [{ id: 9, name: "Old Boy", position: "Defender" }],
};

test("season table: squad players only, coach and placeholder out, best first", () => {
  const rows = buildSeasonTable({
    squad,
    ratings: {
      1: { totalRating: 40, totalSubmits: 5 }, // 8.0
      2: { totalRating: 63, totalSubmits: 9 }, // 7.0
      9: { totalRating: 9, totalSubmits: 1 }, // left in seasonSquad: kept
      4720: { totalRating: 50, totalSubmits: 5 },
      coach_7: { totalRating: 50, totalSubmits: 5 },
      77: { totalRating: 50, totalSubmits: 5 }, // not in the squad
      3: { totalRating: 0, totalSubmits: 0 },
    },
  });
  assert.deepEqual(rows.map((r) => [r.playerId, r.average, r.votes]), [
    ["9", 9, 1], ["1", 8, 5], ["2", 7, 9],
  ]);
  assert.equal(rows[1].position, "Attacker");
});

test("season sentence skips players under 5 votes", () => {
  const rows = buildSeasonTable({
    squad,
    ratings: { 1: { totalRating: 40, totalSubmits: 5 }, 9: { totalRating: 9, totalSubmits: 1 } },
  });
  assert.equal(
    seasonTableSentence(rows, "Arsenal"),
    "Arsenal fans rate B. Saka highest this season at 8.0 (5 votes).",
  );
  assert.equal(seasonTableSentence(rows.filter((r) => r.votes < 5), "Arsenal"), null);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);

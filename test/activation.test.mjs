/**
 * Vote-first activation suite: the pieces that decide whether a guest's pick
 * survives to their account, and where sign-in sends them.
 *
 * Run with:  npm run test:activation
 *
 * Plain node through type stripping, like test/leagueTable.test.mjs.
 */
import assert from "node:assert/strict";

import {
  isPendingPicksValid,
  readPendingPicks,
  readPendingPicksFor,
  savePendingPick,
  clearPendingPicks,
  describeWinnerPick,
  describePendingPicks,
} from "../src/lib/guest/pendingPicks.ts";
import {
  isPendingRatingsValid,
  savePendingRating,
  readPendingRatingsFor,
  clearPendingRatings,
  describePendingRatings,
  MAX_RATING_AGE_MS,
} from "../src/lib/guest/pendingRatings.ts";
import { parseReferral, rememberReferral, takePendingReferral } from "../src/lib/share/referral.ts";
import { safeNextPath } from "../src/lib/utils/safeNextPath.ts";
import { isInAppBrowser } from "../src/lib/utils/inAppBrowser.ts";
import { closesIn } from "../src/lib/onboarding.ts";
import { basedOnFans, hasEnoughVotes } from "../src/lib/utils/socialProof.ts";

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

// A minimal window.localStorage, so the storage helpers run as in a browser.
const store = new Map();
globalThis.window = {
  localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  },
  dispatchEvent: () => true,
  addEventListener: () => {},
  removeEventListener: () => {},
};

const NOW = Date.UTC(2027, 0, 10, 12, 0, 0);
const kickoffIn = (hours) => Math.floor((NOW + hours * 3600_000) / 1000);
const base = { v: 1, groupId: "g1", matchId: "m1", season: "2026", kickoff: kickoffIn(5), savedAt: NOW };

console.log("Pending picks");

test("a fresh winner pick is valid", () => {
  assert.equal(isPendingPicksValid({ ...base, winner: "home" }, NOW), true);
});

test("a record with no pick in it is dropped", () => {
  assert.equal(isPendingPicksValid({ ...base }, NOW), false);
});

test("a pick is dropped once its match has kicked off", () => {
  assert.equal(isPendingPicksValid({ ...base, winner: "away", kickoff: kickoffIn(-1) }, NOW), false);
});

test("a pick older than a week is dropped", () => {
  const savedAt = NOW - 8 * 24 * 3600_000;
  assert.equal(isPendingPicksValid({ ...base, winner: "draw", kickoff: kickoffIn(1), savedAt }, NOW), false);
});

test("an unknown version is dropped", () => {
  assert.equal(isPendingPicksValid({ ...base, v: 2, winner: "home" }, NOW), false);
});

test("winner then score on one fixture are kept together", () => {
  store.clear();
  const target = { groupId: "g1", matchId: "m1", season: "2026", kickoff: Math.floor(Date.now() / 1000) + 3600 };
  savePendingPick(target, { winner: "home" });
  savePendingPick(target, { score: { home: 2, away: 1 } });
  const record = readPendingPicks();
  assert.equal(record.winner, "home");
  assert.deepEqual(record.score, { home: 2, away: 1 });
});

test("a pick on another fixture replaces the first", () => {
  store.clear();
  const kickoff = Math.floor(Date.now() / 1000) + 3600;
  savePendingPick({ groupId: "g1", matchId: "m1", season: "2026", kickoff }, { winner: "home" });
  savePendingPick({ groupId: "g1", matchId: "m2", season: "2026", kickoff }, { winner: "away" });
  assert.equal(readPendingPicksFor("g1", "m1"), null);
  assert.equal(readPendingPicksFor("g1", "m2").winner, "away");
});

test("an expired record is removed from storage on read", () => {
  store.clear();
  store.set("11v:pendingPicks", JSON.stringify({ ...base, winner: "home", kickoff: 1 }));
  assert.equal(readPendingPicks(), null);
  assert.equal(store.size, 0);
});

test("clear empties storage", () => {
  const kickoff = Math.floor(Date.now() / 1000) + 3600;
  savePendingPick({ groupId: "g1", matchId: "m1", season: "2026", kickoff }, { winner: "draw" });
  clearPendingPicks();
  assert.equal(readPendingPicks(), null);
});

test("picks are described in words", () => {
  const teams = { home: { name: "Arsenal" }, away: { name: "Chelsea" } };
  assert.equal(describeWinnerPick("home", teams), "Arsenal to win");
  assert.equal(describeWinnerPick("draw", teams), "a draw");
});

test("a player-to-watch pick on its own is valid", () => {
  assert.equal(isPendingPicksValid({ ...base, playerToWatch: { id: "p7", name: "Saka" } }, NOW), true);
});

test("all three picks on one fixture are kept together", () => {
  store.clear();
  const target = { groupId: "g1", matchId: "m1", season: "2026", kickoff: Math.floor(Date.now() / 1000) + 3600 };
  savePendingPick(target, { winner: "home" });
  savePendingPick(target, { playerToWatch: { id: "p7", name: "Saka" } });
  savePendingPick(target, { score: { home: 1, away: 0 } });
  const record = readPendingPicks();
  assert.equal(record.winner, "home");
  assert.deepEqual(record.score, { home: 1, away: 0 });
  assert.deepEqual(record.playerToWatch, { id: "p7", name: "Saka" });
});

test("the lock-in summary lists every held pick", () => {
  const teams = { home: { name: "Arsenal" }, away: { name: "Chelsea" } };
  const record = { ...base, winner: "home", score: { home: 2, away: 1 }, playerToWatch: { id: "p7", name: "Saka" } };
  assert.equal(describePendingPicks(record, teams), "Arsenal to win · 2-1 · Saka to watch");
  assert.equal(describePendingPicks({ ...base, score: { home: 0, away: 0 } }, teams), "0-0");
  assert.equal(describePendingPicks(null, teams), "");
});

console.log("Sign-in redirects");

test("same-site paths pass through", () => {
  assert.equal(safeNextPath("/arsenal/fixture/123?season=2026"), "/arsenal/fixture/123?season=2026");
});

test("off-site and odd values fall back to home", () => {
  for (const bad of ["https://evil.com", "//evil.com", "/\\evil.com", "evil.com", "", null, undefined]) {
    assert.equal(safeNextPath(bad), "/", String(bad));
  }
});

console.log("In-app browsers");

test("Instagram, TikTok and Facebook web views are detected", () => {
  assert.equal(isInAppBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Instagram 300.0"), true);
  assert.equal(isInAppBrowser("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36 trill_330000 BytedanceWebview/d8a21c6"), true);
  assert.equal(isInAppBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 [FBAN/FBIOS;FBAV/440.0]"), true);
});

test("ordinary Safari and Chrome are not", () => {
  assert.equal(isInAppBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"), false);
  assert.equal(isInAppBrowser("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36"), false);
});

console.log("Copy helpers");

test("closing time reads naturally", () => {
  assert.equal(closesIn(kickoffIn(0.5), NOW), "30 min");
  assert.equal(closesIn(kickoffIn(5), NOW), "5h");
  assert.equal(closesIn(kickoffIn(72), NOW), "3 days");
  assert.equal(closesIn(kickoffIn(-1), NOW), "0 min");
});

test("splits only show from five votes", () => {
  assert.equal(hasEnoughVotes(4), false);
  assert.equal(hasEnoughVotes(5), true);
  assert.equal(basedOnFans(3), "Be one of the first to call it");
  assert.equal(basedOnFans(1234), "Based on 1,234 fans");
});

console.log("Guest ratings");

const rBase = { v: 1, groupId: "g1", matchId: "m1", season: "2026", ratings: { 10: 8 }, names: { 10: "Bukayo Saka" }, savedAt: NOW };

test("held ratings must be real scores and recent", () => {
  assert.equal(isPendingRatingsValid(rBase, NOW), true);
  assert.equal(isPendingRatingsValid({ ...rBase, ratings: {} }, NOW), false);
  assert.equal(isPendingRatingsValid({ ...rBase, ratings: { 10: 11 } }, NOW), false);
  assert.equal(isPendingRatingsValid({ ...rBase, ratings: { 10: "8" } }, NOW), false);
  assert.equal(isPendingRatingsValid(rBase, NOW + MAX_RATING_AGE_MS + 1), false);
  // Unlike picks, ratings are given after kick-off.
  assert.equal(isPendingRatingsValid({ ...rBase, kickoff: 1 }, NOW), true);
});

test("ratings for one fixture add up; another fixture starts over", () => {
  clearPendingRatings();
  savePendingRating({ groupId: "g1", matchId: "m1", season: "2026" }, { id: "10", name: "Bukayo Saka" }, 8);
  savePendingRating({ groupId: "g1", matchId: "m1", season: "2026" }, { id: "41", name: "Declan Rice" }, 7.5);
  assert.deepEqual(readPendingRatingsFor("g1", "m1").ratings, { 10: 8, 41: 7.5 });
  assert.equal(describePendingRatings(readPendingRatingsFor("g1", "m1")), "Saka 8 · Rice 7.5");
  assert.equal(savePendingRating({ groupId: "g1", matchId: "m1", season: "2026" }, { id: "9" }, 0), null);
  savePendingRating({ groupId: "g1", matchId: "m2", season: "2026" }, { id: "7" }, 6);
  assert.equal(readPendingRatingsFor("g1", "m1"), null);
  assert.deepEqual(readPendingRatingsFor("g1", "m2").ratings, { 7: 6 });
  clearPendingRatings();
});

test("a long list is shortened in the dialog", () => {
  const ratings = { 1: 7, 2: 7, 3: 7, 4: 7, 5: 7 };
  assert.equal(describePendingRatings({ ...rBase, ratings, names: {} }), "Player 7 · Player 7 · Player 7 +2 more");
});

console.log("Referrals");

test("a held ref is read once, and only while fresh", () => {
  rememberReferral({ ref: "AbC123xyZ0", medium: "whatsapp", campaign: "match_card" }, Date.now());
  const r = takePendingReferral();
  assert.equal(r.ref, "AbC123xyZ0");
  assert.equal(r.medium, "whatsapp");
  assert.equal(takePendingReferral(), null);
  assert.equal(parseReferral(JSON.stringify({ ref: "AbC123", at: NOW }), NOW + 31 * 86400_000), null);
  assert.equal(parseReferral("AbC123xyZ0", NOW).ref, "AbC123xyZ0");
  assert.equal(parseReferral("bad ref!", NOW), null);
  assert.equal(parseReferral(JSON.stringify({ ref: "../x", at: NOW }), NOW), null);
  rememberReferral({ ref: null, medium: null, campaign: null });
  assert.equal(takePendingReferral(), null);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);

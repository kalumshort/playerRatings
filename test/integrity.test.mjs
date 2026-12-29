/**
 * Sprint 6 suite: season config and the Wrapped opening time.
 *
 * Run with:  npm run test:integrity
 *
 * The season lives in two code constants (the web app's and the functions'
 * fallback) plus config/season in Firestore. The rollover script rewrites all
 * three; this catches a hand edit that moved one and not the other.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

import {
  WRAPPED_OPENS_AT,
  isWrappedOpen,
  resolveWrappedOpensAt,
  wrappedOpensLabel,
} from "../src/lib/config/wrapped.ts";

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

const web = readFileSync(new URL("../src/lib/config/season.ts", import.meta.url), "utf8");
const fn = readFileSync(new URL("../functions/helperFunctions.js", import.meta.url), "utf8");
const wrapped = readFileSync(new URL("../src/lib/config/wrapped.ts", import.meta.url), "utf8");

const webSeason = web.match(/CURRENT_SEASON = "(\d{4})"/)?.[1];
const fnSeason = fn.match(/^const SEASON = (\d{4});/m)?.[1];
const selectable = [...(web.match(/SELECTABLE_SEASONS = \[([^\]]*)\]/)?.[1] ?? "").matchAll(/"(\d{4})"/g)].map((m) => m[1]);

console.log("\nSeason constants\n");

test("web and functions agree on the season", () => {
  assert.ok(webSeason && fnSeason, "couldn't parse a constant; the rollover script's patterns need updating too");
  assert.equal(webSeason, fnSeason);
});

test("the current season is the first selectable one", () => {
  assert.equal(selectable[0], webSeason);
});

test("Wrapped is for the current or the previous season", () => {
  const w = wrapped.match(/WRAPPED_SEASON = "(\d{4})"/)?.[1];
  assert.ok([webSeason, String(Number(webSeason) - 1)].includes(w), `WRAPPED_SEASON is ${w}`);
});

console.log("\nWrapped opening time\n");

test("the fallback opens after the final day's 16:00 BST kick-offs", () => {
  assert.ok(Date.parse(WRAPPED_OPENS_AT) >= Date.parse("2027-05-30T16:45:00Z"));
  assert.equal(wrappedOpensLabel(), "30 May");
});

test("a valid config value wins, normalised", () => {
  assert.equal(resolveWrappedOpensAt("2027-06-01T12:00:00Z"), "2027-06-01T12:00:00.000Z");
});

test("junk or a typo'd year falls back to the constant", () => {
  assert.equal(resolveWrappedOpensAt(undefined), WRAPPED_OPENS_AT);
  assert.equal(resolveWrappedOpensAt("next sunday"), WRAPPED_OPENS_AT);
  assert.equal(resolveWrappedOpensAt("2072-05-30T17:00:00Z"), WRAPPED_OPENS_AT);
  assert.equal(resolveWrappedOpensAt(1780000000000), WRAPPED_OPENS_AT);
});

test("open and closed either side of the time", () => {
  const at = "2027-05-30T17:00:00Z";
  assert.equal(isWrappedOpen(at, Date.parse(at) - 1), false);
  assert.equal(isWrappedOpen(at, Date.parse(at)), true);
});

console.log("\nSigned-in identity\n");

test("no server code trusts an unverified uid cookie", () => {
  // Sign-in sets only the httpOnly `session` cookie. Reading a plain `uid`
  // cookie treats every fan as a guest and lets anyone pose as another account.
  const src = new URL("../src/", import.meta.url);
  const offenders = readdirSync(src, { recursive: true })
    .filter((f) => /\.tsx?$/.test(f))
    .filter((f) => /\.get\(\s*["'`]uid["'`]\s*\)\?*\.value/.test(readFileSync(new URL(f.replaceAll("\\", "/"), src), "utf8")));
  assert.deepEqual(offenders, []);
});

test("getUserIdFromSession goes through the verified session", () => {
  const code = readFileSync(new URL("../src/lib/auth-server.ts", import.meta.url), "utf8");
  assert.match(code, /await getAuthSession\(\)/);
  assert.doesNotMatch(code, /next\/headers/);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);

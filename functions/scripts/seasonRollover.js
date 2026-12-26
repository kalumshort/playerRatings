/**
 * Season rollover: checks, then (with --apply) moves the app to a new season.
 *
 * The season used to live in two hand-edited constants. Now:
 *   - `config/season` in Firestore is what the scheduled functions read
 *     (functions/seasonConfig.js), so they switch on their next run;
 *   - the two code constants stay as fallbacks, and the web app's build-time
 *     season, so this script rewrites them too.
 *
 * Usage (from the repo root):
 *   node functions/scripts/seasonRollover.js --to=2027
 *       Read-only. Checks the feed and Firestore, prints what would change.
 *
 *   node functions/scripts/seasonRollover.js --to=2027 --apply
 *       Writes config/season and rewrites the constants, then prints the
 *       steps that still need a human: ingest, deploys, Wrapped.
 *
 *   node functions/scripts/seasonRollover.js --to=<current> --apply
 *       Re-syncs config/season without changing season, e.g. after editing
 *       WRAPPED_OPENS_AT: the doc's wrappedOpensAt is always copied from that
 *       constant, which is what both the Wrapped page and its launch push read.
 *
 * Do it in the summer gap, once the feed has published the new fixtures
 * (usually mid-June), and never on a matchday.
 */
const fs = require("node:fs");
const path = require("node:path");
const { bootstrap, arg } = require("./_env");

const ROOT = path.resolve(__dirname, "..", "..");
const FILES = {
  web: path.join(ROOT, "src", "lib", "config", "season.ts"),
  functions: path.join(ROOT, "functions", "helperFunctions.js"),
  wrapped: path.join(ROOT, "src", "lib", "config", "wrapped.ts"),
};
const LEAGUE_ID = 39;

const read = (file) => fs.readFileSync(file, "utf8");

/**
 * The seasons the code currently says, parsed from source.
 * @return {object} { web, functions, selectable, wrappedSeason }.
 */
function codeSeasons() {
  const web = read(FILES.web);
  const fn = read(FILES.functions);
  const wrapped = read(FILES.wrapped);
  const selectable = (web.match(/SELECTABLE_SEASONS = \[([^\]]*)\]/) || [])[1];
  return {
    web: (web.match(/CURRENT_SEASON = "(\d{4})"/) || [])[1] || null,
    functions: (fn.match(/^const SEASON = (\d{4});/m) || [])[1] || null,
    selectable: selectable ? [...selectable.matchAll(/"(\d{4})"/g)].map((m) => m[1]) : [],
    wrappedSeason: (wrapped.match(/WRAPPED_SEASON = "(\d{4})"/) || [])[1] || null,
    wrappedOpensAt: (wrapped.match(/WRAPPED_OPENS_AT = "([^"]+)"/) || [])[1] || null,
  };
}

/**
 * Fixtures the feed has for the league in a season, or null without a key.
 * @param {string} apiKey - API-Football key.
 * @param {string} season - Target season.
 * @return {Promise<object|null>} `{ count, firstKickoff }` (seconds), or null.
 */
async function feedFixtures(apiKey, season) {
  if (!apiKey) return null;
  const res = await fetch(
    `https://v3.football.api-sports.io/fixtures?league=${LEAGUE_ID}&season=${season}`,
    { headers: { "x-apisports-key": apiKey } },
  );
  const body = await res.json();
  const errors = body?.errors && Object.keys(body.errors).length ? body.errors : null;
  if (errors) throw new Error(`Feed error: ${JSON.stringify(errors)}`);
  const list = Array.isArray(body?.response) ? body.response : [];
  const kickoffs = list.map((f) => Number(f?.fixture?.timestamp)).filter((t) => t > 0);
  return { count: list.length, firstKickoff: kickoffs.length ? Math.min(...kickoffs) : null };
}

/**
 * Rewrites one regex match in a file, failing loudly if it isn't there.
 * @param {string} file - Path.
 * @param {RegExp} pattern - What to replace.
 * @param {string} replacement - Replacement text.
 * @return {void}
 */
function rewrite(file, pattern, replacement) {
  const before = read(file);
  if (!pattern.test(before)) throw new Error(`Pattern ${pattern} not found in ${file}`);
  fs.writeFileSync(file, before.replace(pattern, replacement));
}

(async () => {
  const to = String(arg("to") || "");
  const apply = arg("apply") === true;

  if (!/^\d{4}$/.test(to)) {
    console.error("\n  Usage: node functions/scripts/seasonRollover.js --to=2027 [--apply]\n");
    process.exit(1);
  }

  const { db, env } = bootstrap({ requireApiKey: false });
  const code = codeSeasons();
  const configSnap = await db.doc("config/season").get();
  const config = configSnap.exists ? configSnap.data() : null;

  console.log("\n  Season rollover\n");
  console.log(`  Web constant        : ${code.web}`);
  console.log(`  Functions constant  : ${code.functions}`);
  console.log(`  config/season       : ${config ? config.current : "(not written yet)"}`);
  console.log(`  Selectable seasons  : ${code.selectable.join(", ")}`);
  console.log(`  Wrapped opens       : ${code.wrappedOpensAt} (doc: ${config?.wrappedOpensAt ?? "unset"})`);
  console.log(`  Target              : ${to}\n`);

  const problems = [];
  const warnings = [];

  if (code.web !== code.functions) {
    problems.push(`The code constants disagree (web ${code.web}, functions ${code.functions}). Fix that first.`);
  }
  if (code.web === to) {
    warnings.push(`The code is already on ${to}; --apply will only (re)write config/season.`);
  } else if (Number(to) !== Number(code.web) + 1) {
    problems.push(`${to} is not the season after ${code.web}.`);
  }

  // 1. Has the feed published the new season?
  // The first kick-off also sets when season predictions lock.
  let firstKickoff = null;
  try {
    const feed = await feedFixtures(env.FOOTBALL_API_KEY, to);
    const n = feed === null ? null : feed.count;
    firstKickoff = feed?.firstKickoff ?? null;
    if (firstKickoff) console.log(`  · Season predictions will lock at the first kick-off: ${new Date(firstKickoff * 1000).toISOString()}`);
    if (n === null) warnings.push("No FOOTBALL_API_KEY in functions/.env.local, so the feed wasn't checked.");
    else if (n < 380) problems.push(`The feed has ${n} Premier League fixtures for ${to}; a full season is 380. Wait for the fixture release.`);
    else console.log(`  ✓ Feed has ${n} fixtures for ${to}`);
  } catch (error) {
    warnings.push(`Feed check failed: ${error.message}`);
  }

  // 2. Anything already ingested? (Informational: the ingest runs after apply.)
  const ingested = await db.collection(`fixtures/${to}/fixtures`).count().get();
  console.log(`  · ${ingested.data().count} fixtures already stored under fixtures/${to}`);

  // 3. The outgoing season's Wrapped. It's pinned to WRAPPED_SEASON, so rolling
  //    over doesn't break it, but bumping WRAPPED_SEASON too early would.
  if (code.wrappedSeason !== code.web) {
    warnings.push(`WRAPPED_SEASON is ${code.wrappedSeason}, not ${code.web}. Check src/lib/config/wrapped.ts.`);
  }

  warnings.forEach((w) => console.log(`  ! ${w}`));
  problems.forEach((p) => console.log(`  ✗ ${p}`));

  if (problems.length && !arg("force")) {
    console.log("\n  Not applying. Fix the above, or pass --force if you're sure.\n");
    process.exit(1);
  }

  const selectable = [to, ...code.selectable.filter((s) => s !== to)];

  if (!apply) {
    console.log(`\n  Dry run. --apply would:`);
    console.log(`    - write config/season { current: "${to}", selectable: [${selectable.join(", ")}], wrappedOpensAt: "${code.wrappedOpensAt}" }`);
    console.log(`    - set CURRENT_SEASON = "${to}" and SELECTABLE_SEASONS in src/lib/config/season.ts`);
    console.log(`    - set SEASON = ${to} in functions/helperFunctions.js\n`);
    process.exit(0);
  }

  if (code.web !== to) {
    rewrite(FILES.web, /CURRENT_SEASON = "\d{4}"/, `CURRENT_SEASON = "${to}"`);
    rewrite(
      FILES.web,
      /SELECTABLE_SEASONS = \[[^\]]*\]/,
      `SELECTABLE_SEASONS = [${selectable.map((s) => `"${s}"`).join(", ")}]`,
    );
    rewrite(FILES.functions, /^const SEASON = \d{4};/m, `const SEASON = ${to};`);
  }

  const { FieldValue, Timestamp } = require("firebase-admin/firestore");
  await db.doc("config/season").set(
    {
      current: to,
      // Season predictions open now and lock at the first kick-off.
      ...(firstKickoff && { seasonPicksLockAt: Timestamp.fromMillis(firstKickoff * 1000) }),
      selectable,
      previous: code.web === to ? config?.previous ?? null : code.web,
      wrappedOpensAt: code.wrappedOpensAt,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  console.log(`\n  ✓ config/season is now ${to}. Scheduled functions switch within 5 minutes.`);
  console.log("  ✓ Constants rewritten.\n");
  console.log("  Still to do, in order:");
  console.log("    1. node functions/scripts/syncLeagues.js            (new season's clubs)");
  console.log("    2. node functions/scripts/updateNow.js              (clubs, fixtures, squads)");
  console.log("    3. npm run test:integrity && npm run build          (constants agree, app builds)");
  console.log("    4. Commit, then deploy functions and start a web rollout");
  console.log("    5. Check /arsenal/schedule shows the new fixtures and the season switcher lists both years");
  console.log(`    6. After the old season's Wrapped has had its run, set WRAPPED_SEASON = "${to}"`);
  console.log("       and WRAPPED_OPENS_AT to the new final day in src/lib/config/wrapped.ts,");
  console.log(`       then rerun this script with --to=${to} --apply to sync config/season`);
  console.log("    7. Resubmit the sitemap in Search Console\n");
  process.exit(0);
})().catch((error) => {
  console.error(`\n  Rollover failed: ${error.message}\n`);
  process.exit(1);
});

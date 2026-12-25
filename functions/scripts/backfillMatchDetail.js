/**
 * Fills in match detail (events, statistics, player stats, team sheets) for
 * finished fixtures that never got it.
 *
 * The nightly updateFixtures job only writes each club's fixture list:
 * status, score and kick-off. The detail the fixture pages show is written by
 * the live poller, and only while a match is on. So any finished match the
 * poller missed (an outage, a lapsed API plan, a deploy at the wrong moment)
 * keeps its score but has no timeline, stats or line-ups. This puts them back,
 * through the same fetchAllMatchData the poller uses.
 *
 * Club-tier fixtures only (the ones with hubs), since those are the pages fans
 * open. Two API calls per fixture: the fixture, and its team sheets.
 *
 * Usage:
 *   node functions/scripts/backfillMatchDetail.js --dry-run
 *       List what's missing. No API calls, no writes.
 *
 *   node functions/scripts/backfillMatchDetail.js
 *       Fetch and save them.
 *
 *   --season=2026    Season to scan (defaults to the current one).
 *   --limit=50       Stop after this many fixtures.
 */
const { arg, bootstrap, pad } = require("./_env");

const dryRun = arg("dry-run") === true;
const limit = Number(arg("limit")) || Infinity;

const { db, env } = bootstrap({ requireApiKey: !dryRun });
const { fetchAllMatchData, SEASON } = require("../helperFunctions");

const season = String(arg("season") || SEASON);
const FINISHED = ["FT", "AET", "PEN"];
// One at a time with a pause: API-Football also has a per-minute cap, and a
// burst of parallel fetches hits it (HTTP 429) long before the daily one.
const PAUSE_MS = 700;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Whether a stored fixture lacks the detail only the live fetch writes.
 * @param {object} fixture - Fixture doc data.
 * @return {boolean} True if events or statistics were never saved.
 */
const missingDetail = (fixture) =>
  !Array.isArray(fixture.events) || !Array.isArray(fixture.statistics);

(async () => {
  const now = Math.floor(Date.now() / 1000);
  const snapshot = await db
    .collection(`fixtures/${season}/fixtures`)
    .where("timestamp", "<", now)
    .get();

  const todo = snapshot.docs
    .map((doc) => ({ id: doc.id, ...doc.data() }))
    .filter((f) => FINISHED.includes(f.fixture?.status?.short))
    .filter((f) => (f.livePollTier || "club") === "club")
    .filter(missingDetail)
    .sort((a, b) => a.timestamp - b.timestamp)
    .slice(0, limit);

  console.log("");
  console.log(`  Project : ${env.ADMIN_PROJECT_ID}`);
  console.log(`  Season  : ${season}`);
  console.log(`  Missing : ${todo.length} finished club-tier fixture(s)`);
  console.log(`  Mode    : ${dryRun ? "dry run" : `fetching (~${todo.length * 2} API calls)`}`);
  console.log("");

  for (const f of todo) {
    const date = new Date(f.timestamp * 1000).toISOString().slice(0, 10);
    console.log(
      `  ${pad(f.id, 9)} ${date}  ${pad(f.teams?.home?.name, 18)} ${pad(
        `${f.goals?.home ?? "?"}-${f.goals?.away ?? "?"}`,
        5,
      )} ${pad(f.teams?.away?.name, 18)} ${f.league?.name ?? ""}`,
    );
  }

  if (dryRun || todo.length === 0) process.exit(0);

  let done = 0;
  let failed = 0;
  for (const f of todo) {
    try {
      await fetchAllMatchData({ fixtureId: f.id });
      done++;
    } catch (error) {
      failed++;
      console.error(`  ! ${f.id}: ${error.message}`);
    }
    await sleep(PAUSE_MS);
  }

  console.log(`\n  Saved ${done}, failed ${failed}.`);
  process.exit(failed ? 1 : 0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});

const { SEASON } = require("./helperFunctions");

/**
 * The season the scheduled jobs work on, read from `config/season`.
 *
 * Rollover used to mean editing a constant and redeploying every function.
 * Now `scripts/season-rollover.mjs --apply` writes this doc, and every job
 * picks the new season up on its next run. That lets the summer ingest start
 * pulling next season's fixtures the day the feed publishes them, without a
 * deploy.
 *
 * The code constant `SEASON` stays as the fallback, so a missing doc, a bad
 * value or a Firestore hiccup never stops a job: it carries on with the season
 * it was deployed with. The rollover script updates that constant too.
 *
 * The web app still reads its own build-time constant (client components need
 * the season synchronously), so a rollover also needs a web deploy. The script
 * prints that step.
 */
const CONFIG_PATH = "config/season";

/** How long one function instance trusts the value it read. */
const TTL_MS = 5 * 60 * 1000;

let cached = null;

/**
 * Validates a season value from the config doc.
 *
 * @param {unknown} value - The doc's `current` field.
 * @return {number|null} The season as a number, or null if it isn't a
 *   plausible four-digit year.
 */
function parseSeason(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 2020 || n > 2100) return null;
  return n;
}

/**
 * The current season for the scheduled jobs.
 *
 * @param {FirebaseFirestore.Firestore} db - Admin Firestore.
 * @param {object} [opts] - Options.
 * @param {number} [opts.now] - Clock override for tests.
 * @param {object} [opts.logger] - console-compatible logger.
 * @return {Promise<number>} The season, e.g. 2026.
 */
async function currentSeason(db, { now = Date.now(), logger = console } = {}) {
  if (cached && now - cached.at < TTL_MS) return cached.season;

  let season = SEASON;
  try {
    const snap = await db.doc(CONFIG_PATH).get();
    const fromDoc = snap.exists ? parseSeason(snap.data()?.current) : null;
    if (fromDoc) season = fromDoc;
    else if (snap.exists) {
      logger.warn?.(`[season] ${CONFIG_PATH}.current is not a season; using ${SEASON}.`);
    }
  } catch (error) {
    logger.warn?.(`[season] Could not read ${CONFIG_PATH}; using ${SEASON}.`, error.message);
  }

  cached = { season, at: now };
  return season;
}

/** Test hook: forget the cached value. */
function resetSeasonCache() {
  cached = null;
}

module.exports = { currentSeason, parseSeason, resetSeasonCache, CONFIG_PATH };

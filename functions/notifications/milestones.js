/**
 * Matchday milestones: the moments worth a push notification, worked out from
 * a fixture doc as the live poller writes it.
 *
 * Pure, so the rules for "has this match reached X, and is it still worth
 * saying?" are tested without Firestore. Sending happens in notify.js, which
 * claims each milestone in a transaction first so the minute-by-minute poller
 * can never send one twice.
 */

const { PREDICTION } = require("../gamification/xpConfig");

const FINISHED = ["FT", "AET", "PEN"];
// Past regular time but not over: ratings are open in all of these.
const LATE_STAGES = ["ET", "BT", "P"];
const NOT_STARTED = ["NS", "TBD"];
const ABANDONED = ["PST", "CANC", "ABD", "AWD", "WO", "SUSP", "INT"];

// Ratings open at 80'. Mirrors the client gate in PlayerRatings.
const RATINGS_OPEN_MINUTE = 80;

// How long before kick-off the "predictions close soon" nudge goes out, and the
// latest it's still worth sending. The closing-soon job runs every 15 minutes,
// so the window has to be wider than that or a fixture could fall between runs.
const CLOSING_SOON_MAX_SECONDS = 2 * 60 * 60;
const CLOSING_SOON_MIN_SECONDS = 30 * 60;

// The next-morning "your result" push goes out once a day, for matches that
// kicked off in this window before the run: wide enough to cover yesterday's
// late kick-offs, and two hours clear of anything still being played.
const RESULT_WINDOW_MAX_SECONDS = 30 * 60 * 60;
const RESULT_WINDOW_MIN_SECONDS = 2 * 60 * 60;

/** Milestone keys, in matchday order. Also the notification preference keys. */
const MILESTONES = ["closingSoon", "lineups", "ratingsOpen", "fullTime", "result"];

const statusOf = (fixture) => fixture?.fixture?.status?.short ?? "";
const elapsedOf = (fixture) => Number(fixture?.fixture?.status?.elapsed) || 0;

/**
 * Which in-play milestones this fixture has newly reached.
 *
 * `claimed` is the fixture's existing `notify` map. A milestone that is
 * already claimed is never returned, and a stale one is returned as `skip` so
 * the caller can claim it silently: if the poller was down at 80' and comes
 * back at full time, fans get "full time" and not a late "ratings are open"
 * as well.
 *
 * @param {object} fixture - Fixture doc as written by fetchAllMatchData.
 * @param {object} claimed - The doc's `notify` map (milestone → timestamp).
 * @return {{send: string[], skip: string[]}}
 */
function detectMatchMilestones(fixture, claimed = {}) {
  const status = statusOf(fixture);
  const send = [];
  const skip = [];
  const consider = (key, reached, stillTimely) => {
    if (!reached || claimed?.[key]) return;
    (stillTimely ? send : skip).push(key);
  };

  if (ABANDONED.includes(status)) return { send, skip };

  const finished = FINISHED.includes(status);
  const lateStage = LATE_STAGES.includes(status);
  const secondHalf = status === "2H";
  const started = Boolean(status) && !NOT_STARTED.includes(status);

  const hasLineups = Array.isArray(fixture?.lineups) && fixture.lineups.length > 0;
  // Team news is only news before the second half. The poller fetches sheets
  // at kick-off, so this normally fires in the first few minutes.
  consider("lineups", hasLineups, !finished && !lateStage && !secondHalf);

  const ratingsOpen =
    (secondHalf && elapsedOf(fixture) >= RATINGS_OPEN_MINUTE) ||
    lateStage ||
    finished;
  // Once it's over, the full-time message says "rate them" itself.
  consider("ratingsOpen", started && ratingsOpen, !finished);

  consider("fullTime", finished, true);

  return { send, skip };
}

/**
 * Whether the "predictions close soon" nudge is due for a fixture.
 * @param {object} fixture - Fixture doc.
 * @param {object} claimed - The doc's `notify` map.
 * @param {number} nowSeconds - Unix seconds.
 * @return {boolean}
 */
function isClosingSoonDue(fixture, claimed = {}, nowSeconds) {
  if (claimed?.closingSoon) return false;
  if (!NOT_STARTED.includes(statusOf(fixture))) return false;
  const kickoff = Number(fixture?.timestamp ?? fixture?.fixture?.timestamp);
  if (!Number.isFinite(kickoff)) return false;
  const untilKickoff = kickoff - nowSeconds;
  return (
    untilKickoff <= CLOSING_SOON_MAX_SECONDS &&
    untilKickoff >= CLOSING_SOON_MIN_SECONDS
  );
}

/**
 * Whether the next-morning result push is due for a fixture.
 * @param {object} fixture - Fixture doc.
 * @param {object} claimed - The doc's `notify` map.
 * @param {number} nowSeconds - Unix seconds.
 * @return {boolean}
 */
function isResultDue(fixture, claimed = {}, nowSeconds) {
  if (claimed?.result) return false;
  if (!FINISHED.includes(statusOf(fixture))) return false;
  const kickoff = Number(fixture?.timestamp ?? fixture?.fixture?.timestamp);
  if (!Number.isFinite(kickoff)) return false;
  const since = nowSeconds - kickoff;
  return since >= RESULT_WINDOW_MIN_SECONDS && since <= RESULT_WINDOW_MAX_SECONDS;
}

/**
 * Whether a fan made any call on the match, so has a result to hear about.
 * @param {object} doc - The per-user match doc.
 * @return {boolean}
 */
function madePredictions(doc) {
  const d = doc || {};
  return Boolean(d.result || d.ScorePrediction || d.preMatchMotm || d.chosenTeam);
}

/**
 * One fan's next-morning result: "Your Arsenal v Chelsea result: +55 points",
 * then what earned them.
 * @param {object} fixture - Fixture doc.
 * @param {{points: number, breakdown: object}} scored - computePredictionPoints.
 * @return {{title: string, body: string}}
 */
function resultMessage(fixture, { points, breakdown = {} }) {
  const home = fixture?.teams?.home?.name ?? "Home";
  const away = fixture?.teams?.away?.name ?? "Away";
  const parts = [];
  if (breakdown.correctResult) parts.push("right result");
  if (breakdown.exactScore) parts.push("exact score");
  if (breakdown.xiHits) {
    const hits = Math.round(breakdown.xiHits / PREDICTION.xiHit);
    parts.push(breakdown.perfectXi ? "the perfect XI" : `${hits}/11 of the XI`);
  }
  if (breakdown.playerToWatchInvolved) parts.push("your player to watch delivered");

  if (points <= 0 || parts.length === 0) {
    return {
      title: `${home} v ${away}: no points this time`,
      body: "Your calls didn't land. The next match is open for predictions.",
    };
  }
  const list = parts.join(", ");
  return {
    title: `Your ${home} v ${away} result: +${points} points`,
    body: `${list.charAt(0).toUpperCase()}${list.slice(1)}. See where you are on the table.`,
  };
}

/**
 * The words on the notification. `club` is the hub's club name, so a
 * Chelsea fan's push talks about Chelsea even when they're the away side.
 *
 * @param {string} milestone - A key from MILESTONES.
 * @param {object} fixture - Fixture doc.
 * @param {string} club - The receiving hub's club name.
 * @return {{title: string, body: string}}
 */
function messageFor(milestone, fixture, club) {
  const home = fixture?.teams?.home?.name ?? "Home";
  const away = fixture?.teams?.away?.name ?? "Away";
  const match = `${home} v ${away}`;

  switch (milestone) {
    case "closingSoon":
      return {
        title: "Predictions close in 2 hours",
        body: `${match}: call the result, the score and your player to watch.`,
      };
    case "lineups":
      return {
        title: `${club} team news is in`,
        body: `${match}: see how many of the XI you called.`,
      };
    case "ratingsOpen":
      return {
        title: "Ratings are open",
        body: `Rate the ${club} players from ${match}.`,
      };
    case "fullTime": {
      const hg = fixture?.goals?.home ?? 0;
      const ag = fixture?.goals?.away ?? 0;
      return {
        title: `Full time: ${home} ${hg}-${ag} ${away}`,
        body: "Rate the players and crown your Fan Man of the Match.",
      };
    }
    default:
      return { title: "11Votes", body: match };
  }
}

module.exports = {
  MILESTONES,
  RATINGS_OPEN_MINUTE,
  CLOSING_SOON_MAX_SECONDS,
  CLOSING_SOON_MIN_SECONDS,
  RESULT_WINDOW_MAX_SECONDS,
  RESULT_WINDOW_MIN_SECONDS,
  detectMatchMilestones,
  isClosingSoonDue,
  isResultDue,
  madePredictions,
  resultMessage,
  messageFor,
};

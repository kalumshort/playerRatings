/**
 * First-party product metrics, built during the nightly reconcile.
 *
 * WHY HERE. GA4 only sees visitors who accept the cookie banner, so it
 * undercounts exactly the fans the activation work is trying to measure. The
 * reconcile job already reads every member's per-match docs to rebuild XP, so
 * counting participation alongside costs no extra reads for the core numbers.
 *
 * WHAT "PARTICIPATED" MEANS. Any XP at all for a match, the same bar the
 * participation counter and streaks use. One mood tap counts, deliberately.
 *
 * WAV (Weekly Active Voters) is the north-star metric: unique users who took
 * part in at least one match that kicked off in the trailing seven days. It is
 * counted over finished fixtures only, because the job runs at 03:00 after the
 * day's matches are over and only finished fixtures are loaded.
 *
 * Pure and stateful-by-instance only: no Firestore in here, so it can be
 * tested as plain functions like computeMatchXp.
 */

const WEEK_SECONDS = 7 * 24 * 60 * 60;

/**
 * Creates an accumulator for one reconcile run.
 *
 * @param {object} args - Configuration.
 * @param {number} args.nowSeconds - Run time, unix seconds.
 * @param {Map<string, object>} args.fixtures - Finished fixtures by match id;
 *   each needs a numeric `timestamp` (kickoff, unix seconds).
 * @return {object} `{ recordMember, recordParticipation, summarise }`.
 */
function createMetricsAccumulator({ nowSeconds, fixtures }) {
  const weekStart = nowSeconds - WEEK_SECONDS;

  // Unique across groups: a fan in a club hub AND a private club is one fan.
  const members = new Set();
  const seasonParticipants = new Set();
  const weeklyActive = new Set();

  /** groupId -> { members, seasonParticipants, weeklyActive } as Sets. */
  const byGroup = new Map();

  const groupBucket = (groupId) => {
    const key = String(groupId);
    if (!byGroup.has(key)) {
      byGroup.set(key, {
        members: new Set(),
        seasonParticipants: new Set(),
        weeklyActive: new Set(),
      });
    }
    return byGroup.get(key);
  };

  const inLastWeek = (matchId) => {
    const kickoff = Number(fixtures.get(String(matchId))?.timestamp);
    return Number.isFinite(kickoff) && kickoff > weekStart && kickoff <= nowSeconds;
  };

  return {
    /**
     * A user holding any role in a group, whether or not they ever voted.
     * @param {string} groupId - Group id.
     * @param {string} uid - User id.
     */
    recordMember(groupId, uid) {
      members.add(uid);
      groupBucket(groupId).members.add(uid);
    },

    /**
     * A match the user earned XP in.
     * @param {string} groupId - Group id.
     * @param {string} uid - User id.
     * @param {string} matchId - Fixture id.
     */
    recordParticipation(groupId, uid, matchId) {
      const bucket = groupBucket(groupId);
      seasonParticipants.add(uid);
      bucket.seasonParticipants.add(uid);

      if (inLastWeek(matchId)) {
        weeklyActive.add(uid);
        bucket.weeklyActive.add(uid);
      }
    },

    /**
     * Plain-number snapshot, ready to write.
     * @return {object} The metrics.
     */
    summarise() {
      const groups = {};
      for (const [groupId, bucket] of byGroup) {
        // Groups nobody belongs to are noise in a daily doc.
        if (bucket.members.size === 0) continue;
        groups[groupId] = {
          members: bucket.members.size,
          seasonParticipants: bucket.seasonParticipants.size,
          wav: bucket.weeklyActive.size,
        };
      }

      return {
        members: members.size,
        seasonParticipants: seasonParticipants.size,
        wav: weeklyActive.size,
        // Share of club members who have taken part at all this season. Null
        // rather than NaN when nobody has joined anything.
        seasonActivationRate:
          members.size > 0
            ? Number((seasonParticipants.size / members.size).toFixed(4))
            : null,
        groups,
      };
    },
  };
}

/**
 * The doc id for a day's metrics, in UK time so "the day" matches the
 * matchday a fan would name.
 *
 * @param {Date} date - When the run happened.
 * @return {string} e.g. "2026-12-27".
 */
function metricsDateKey(date) {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

module.exports = { createMetricsAccumulator, metricsDateKey, WEEK_SECONDS };

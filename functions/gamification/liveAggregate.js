/**
 * Server-side totals for everything still counted in the browser before
 * Sprint 7: live stances, the mood chart, event reactions, player ratings and
 * the Fan MOTM vote. Pure, so the tests need no emulator.
 *
 * Each total is the sum of what every fan's own doc says, applied as the
 * difference between a doc's old and new state. One doc per fan is what makes
 * it one vote each; validation here is what stops a hand-written doc from
 * inventing keys.
 *
 *  live      groups/{g}/seasons/{s}/livePlayerStats/{m}/voters/{uid}
 *            -> livePlayerStats/{m}   (live, totals, per-minute, voterCount)
 *  moods     groups/{g}/seasons/{s}/fixtureMoods/{m}/fans/{uid}
 *            { taps: { [minute]: mood } }  -> fixtureMoods/{m} { [minute]: { [mood]: n } }
 *  reactions groups/{g}/seasons/{s}/eventsReactions/{m}/fans/{uid}
 *            { reactions: { [eventKey]: emoji } } -> eventsReactions/{m} { [eventKey]: { [emoji]: n } }
 *  ratings   users/{uid}/groups/{g}/seasons/{s}/matches/{m} .players / .motmVote
 *            -> playerRatings/{m}/players/{p}, players/{p}/matches/{m},
 *               players/{p}, playerRatings/{m} { motmTotalVotes, playerVotes }
 *
 * Keep MOODS, STANCE_MOODS and EMOJIS in step with moodConfig.ts, heat.ts and
 * EMOJI_OPTIONS in Events.tsx.
 */

const ID = /^[A-Za-z0-9_-]{1,24}$/;
const EVENT_KEY = /^\d{1,3}_[A-Za-z ]{1,16}_[A-Za-z0-9-]{1,24}$/;
const MOODS = ["excited", "happy", "hopeful", "nervous", "sad", "angry"];
const STANCE_MOODS = ["hot", "cold"];
const EMOJIS = ["🔥", "⚽", "🤩", "🪄", "🤯", "🧱", "🤫", "🧤", "🤨", "🤡", "🤬"];
const MAX_MINUTE = 130;
const MAX_KEYS = 200;

const isMinute = (m) => /^\d{1,3}$/.test(String(m)) && Number(m) <= MAX_MINUTE;

/**
 * Adds `by` to `out[path]`, dropping zeros.
 * @param {Map<string, number>} out - Accumulator.
 * @param {string} path - Dotted path.
 * @param {number} by - Amount.
 */
function bump(out, path, by) {
  const next = (out.get(path) || 0) + by;
  if (next === 0) out.delete(path);
  else out.set(path, next);
}

// --- Live stances -----------------------------------------------------------

/**
 * A stance with anything it holds that isn't valid removed.
 * @param {object} s - Raw stance.
 * @return {object} `{ mood, moodMinute, subFor, subMinute }`.
 */
function cleanStance(s) {
  const mood = STANCE_MOODS.includes(s?.mood) ? s.mood : null;
  const subFor = s?.subFor != null && ID.test(String(s.subFor)) ? String(s.subFor) : null;
  const minute = (v) => (isMinute(v) ? Number(v) : 0);
  return {
    mood,
    moodMinute: mood ? minute(s?.moodMinute) : null,
    subFor,
    subMinute: subFor ? minute(s?.subMinute) : null,
  };
}

/**
 * A voter doc's valid stances, by player id.
 * @param {object|null} doc - Voter doc data.
 * @return {Object<string, object>} Clean stances.
 */
function stancesOf(doc) {
  const out = {};
  const raw = doc?.stances && typeof doc.stances === "object" ? doc.stances : {};
  for (const [playerId, stance] of Object.entries(raw).slice(0, MAX_KEYS)) {
    if (ID.test(playerId)) out[playerId] = cleanStance(stance);
  }
  return out;
}

/**
 * The live counters that move one player from `from` to `to`. Mirrors
 * stanceDelta in src/lib/live/heat.ts, which paints the same thing on the
 * fan's screen before this runs.
 * @param {object} from - Clean stance.
 * @param {object} to - Clean stance.
 * @return {Object<string, number>} Key -> delta.
 */
function stanceDelta(from, to) {
  const delta = new Map();
  if (from.mood !== to.mood) {
    if (from.mood) bump(delta, from.mood, -1);
    if (to.mood) bump(delta, to.mood, 1);
  }
  if (from.subFor !== to.subFor) {
    if (from.subFor) {
      bump(delta, "subOut", -1);
      bump(delta, `sub_req_${from.subFor}`, -1);
    }
    if (to.subFor) {
      bump(delta, "subOut", 1);
      bump(delta, `sub_req_${to.subFor}`, 1);
    }
  }
  return Object.fromEntries(delta);
}

const NO_STANCE = { mood: null, moodMinute: null, subFor: null, subMinute: null };

/**
 * What a voter doc's change does to livePlayerStats/{m}.
 *
 * `live` follows the fan's current stance both ways. `totals` and the minute
 * buckets only ever count up: the full-time story records that the fan felt
 * it at that minute, and changing their mind later doesn't un-feel it. `sub`
 * is the history name for `subOut`, as the client always wrote it.
 *
 * @param {object|null} before - Voter doc before.
 * @param {object|null} after - Voter doc after.
 * @return {Map<string, number>} Dotted path -> delta.
 */
function liveVoterDelta(before, after) {
  const out = new Map();
  const prev = stancesOf(before);
  const next = stancesOf(after);
  for (const playerId of new Set([...Object.keys(prev), ...Object.keys(next)])) {
    const from = prev[playerId] ?? NO_STANCE;
    const to = next[playerId] ?? NO_STANCE;
    for (const [key, by] of Object.entries(stanceDelta(from, to))) {
      bump(out, `live.${playerId}.${key}`, by);
      if (by > 0) {
        const historyKey = key === "subOut" ? "sub" : key;
        const minute = key === "hot" || key === "cold" ? to.moodMinute : to.subMinute;
        bump(out, `totals.${playerId}.${historyKey}`, 1);
        bump(out, `${minute ?? 0}.${playerId}.${historyKey}`, 1);
      }
    }
  }
  if (!before && after) bump(out, "voterCount", 1);
  return out;
}

// --- Moods and reactions ----------------------------------------------------

/**
 * A fan's valid mood taps, minute -> mood.
 * @param {object|null} doc - Fan doc data.
 * @return {Object<string, string>} Taps.
 */
function moodsOf(doc) {
  const out = {};
  const raw = doc?.taps && typeof doc.taps === "object" ? doc.taps : {};
  for (const [minute, mood] of Object.entries(raw).slice(0, MAX_KEYS)) {
    if (isMinute(minute) && MOODS.includes(mood)) out[String(Number(minute))] = mood;
  }
  return out;
}

/**
 * A fan's valid reactions, eventKey -> emoji.
 * @param {object|null} doc - Fan doc data.
 * @return {Object<string, string>} Reactions.
 */
function reactionsOf(doc) {
  const out = {};
  const raw = doc?.reactions && typeof doc.reactions === "object" ? doc.reactions : {};
  for (const [key, emoji] of Object.entries(raw).slice(0, MAX_KEYS)) {
    if (EVENT_KEY.test(key) && EMOJIS.includes(emoji)) out[key] = emoji;
  }
  return out;
}

/**
 * The change to a `{ [outer]: { [inner]: n } }` aggregate when a fan's
 * outer -> inner map changes.
 * @param {Object<string, string>} prev - Before.
 * @param {Object<string, string>} next - After.
 * @return {Map<string, number>} Dotted path -> delta.
 */
function pickMapDelta(prev, next) {
  const out = new Map();
  for (const key of new Set([...Object.keys(prev), ...Object.keys(next)])) {
    if (prev[key] === next[key]) continue;
    if (prev[key]) bump(out, `${key}.${prev[key]}`, -1);
    if (next[key]) bump(out, `${key}.${next[key]}`, 1);
  }
  return out;
}

const moodDelta = (before, after) => pickMapDelta(moodsOf(before), moodsOf(after));
const reactionDelta = (before, after) => pickMapDelta(reactionsOf(before), reactionsOf(after));

// --- Ratings and MOTM -------------------------------------------------------

/**
 * A fan's valid ratings, playerId -> 0..10.
 * @param {object|null} doc - The fan's match doc.
 * @return {Object<string, number>} Ratings.
 */
function ratingsOf(doc) {
  const out = {};
  const raw = doc?.players && typeof doc.players === "object" ? doc.players : {};
  for (const [playerId, rating] of Object.entries(raw).slice(0, MAX_KEYS)) {
    const value = Number(rating);
    if (ID.test(playerId) && typeof rating === "number" && value >= 0 && value <= 10) {
      out[playerId] = value;
    }
  }
  return out;
}

const motmOf = (doc) =>
  doc?.motmVote != null && ID.test(String(doc.motmVote)) ? String(doc.motmVote) : null;

/**
 * The per-player rating changes from one write of a fan's match doc.
 * @param {object|null} before - Doc before.
 * @param {object|null} after - Doc after.
 * @return {Map<string, {submits: number, rating: number}>} playerId -> delta.
 */
function ratingDelta(before, after) {
  const prev = ratingsOf(before);
  const next = ratingsOf(after);
  const out = new Map();
  for (const playerId of new Set([...Object.keys(prev), ...Object.keys(next)])) {
    const a = prev[playerId];
    const b = next[playerId];
    if (a === b) continue;
    const submits = (b !== undefined ? 1 : 0) - (a !== undefined ? 1 : 0);
    const rating = (b ?? 0) - (a ?? 0);
    if (submits !== 0 || rating !== 0) out.set(playerId, { submits, rating });
  }
  return out;
}

/**
 * The MOTM tally change, as paths on playerRatings/{m}.
 * @param {object|null} before - Doc before.
 * @param {object|null} after - Doc after.
 * @return {Map<string, number>} Dotted path -> delta.
 */
function motmDelta(before, after) {
  const out = new Map();
  const a = motmOf(before);
  const b = motmOf(after);
  if (a === b) return out;
  if (a) {
    bump(out, "motmTotalVotes", -1);
    bump(out, `playerVotes.${a}`, -1);
  }
  if (b) {
    bump(out, "motmTotalVotes", 1);
    bump(out, `playerVotes.${b}`, 1);
  }
  return out;
}

// --- XP inputs --------------------------------------------------------------

/**
 * What a fan verifiably did live, from their server-counted docs. The XP
 * engine uses these in place of the self-reported counters on users/**.
 * @param {object} docs - `{ voter, moods, reactions }` doc data (or null).
 * @return {object} `{ liveVotes, moodTaps, reactions }`.
 */
function activityCounts({ voter, moods, reactions }) {
  const stances = Object.values(stancesOf(voter));
  return {
    liveVotes: stances.filter((s) => s.mood || s.subFor).length,
    moodTaps: Object.keys(moodsOf(moods)).length,
    reactions: Object.keys(reactionsOf(reactions)).length,
  };
}

/**
 * The fan's match doc with its live counters replaced by verified ones.
 *
 * Matches that kicked off before the switch keep the counters they have:
 * nothing recorded them server-side then, and wiping them would take XP
 * fans earned honestly. After it, each counter is the smaller of the two, so
 * a forged `moodTaps: 5` with no taps behind it is worth nothing.
 *
 * @param {object|null} doc - users/... match doc.
 * @param {object|null} activity - activityCounts result, or null.
 * @param {number|null} kickoffSeconds - Fixture timestamp, if known.
 * @param {number} since - The switch, in seconds.
 * @return {object|null} Doc for computeMatchXp.
 */
function withVerifiedActivity(doc, activity, kickoffSeconds, since) {
  if (!doc) return doc;
  if (kickoffSeconds != null && kickoffSeconds < since) return doc;
  const cap = (field) => Math.min(Number(doc[field]) || 0, Number(activity?.[field]) || 0);
  return { ...doc, liveVotes: cap("liveVotes"), moodTaps: cap("moodTaps"), reactions: cap("reactions") };
}

module.exports = {
  MOODS,
  STANCE_MOODS,
  EMOJIS,
  liveVoterDelta,
  moodDelta,
  reactionDelta,
  ratingDelta,
  motmDelta,
  ratingsOf,
  motmOf,
  activityCounts,
  withVerifiedActivity,
  stancesOf,
  moodsOf,
  reactionsOf,
};

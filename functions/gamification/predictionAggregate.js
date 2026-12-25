/**
 * The crowd's predictions, computed on the server from each fan's own doc.
 *
 * `groups/{g}/seasons/{s}/predictions/{matchId}` used to be written by the
 * client with increment() sentinels. Rules can't see inside an increment, so
 * any member with the console open could add a thousand votes for a draw. That
 * doc feeds the share cards and the numbers we quote, so it can't be forgeable.
 *
 * Now each fan writes only their own match doc (as before), and the
 * onUserMatchWrite trigger applies the difference between that doc's
 * contribution before and after the write. One doc per fan per match means one
 * vote per fan per match, whatever the client sends. The nightly reconcile
 * rebuilds recent finished matches from source, which repairs anything a
 * dropped trigger missed.
 *
 * Everything here is pure, so the trigger, the reconcile and the tests all
 * agree on what a doc is worth.
 */

const RESULTS = new Set(["home", "draw", "away"]);

// What a fan may put in the keys we copy into the aggregate. Their doc is
// self-writable, so without this a forged doc could stuff thousands of junk
// keys (or a key with a dot in it) into the shared doc.
const ID = /^[A-Za-z0-9_]{1,24}$/;
const SCORE = /^(\d{1,2})-(\d{1,2})$/;
// Names like "4-3-2-1 (Xmas Tree)": letters, digits, spaces, hyphens, brackets.
// Never a dot, which would split the path.
const FORMATION = /^[A-Za-z0-9 ()-]{1,32}$/;
const MAX_XI = 11;

/**
 * The counters one fan's match doc adds to the aggregate.
 *
 * Keys are dotted paths into the aggregate doc, e.g. `result.home` or
 * `positionConsensus.7.1100`. The parts are validated above, so a dot can only
 * ever be a separator.
 *
 * @param {object|null|undefined} doc - The fan's match doc.
 * @return {Map<string, number>} path -> count (always 1 per key here).
 */
function predictionContribution(doc) {
  const out = new Map();
  if (!doc || typeof doc !== "object") return out;

  // Winner.
  if (typeof doc.result === "string" && RESULTS.has(doc.result)) {
    out.set(`result.${doc.result}`, 1);
    out.set("result.totalVotes", 1);
  }

  // Scoreline, plus each side's goals (the score card's "most predicted").
  const score = typeof doc.ScorePrediction === "string" ? doc.ScorePrediction.trim() : "";
  const m = SCORE.exec(score);
  if (m) {
    const home = String(Number(m[1]));
    const away = String(Number(m[2]));
    out.set(`scorePredictions.${home}-${away}`, 1);
    out.set(`homeGoals.${home}`, 1);
    out.set(`awayGoals.${away}`, 1);
    out.set("totalScoreVotes", 1);
  }

  // Player to watch.
  if (doc.preMatchMotm != null && ID.test(String(doc.preMatchMotm))) {
    out.set(`preMatchMotm.${doc.preMatchMotm}`, 1);
    out.set("preMatchMotmVotes", 1);
  }

  // The XI. Counted once submitted, by slot and by player.
  if (doc.teamSubmitted === true && doc.chosenTeam && typeof doc.chosenTeam === "object") {
    const slots = Object.entries(doc.chosenTeam)
      .filter(([slot, player]) => ID.test(slot) && player != null && ID.test(String(player)))
      .slice(0, MAX_XI);

    if (slots.length > 0) {
      out.set("totalTeamSubmits", 1);
      if (typeof doc.formation === "string" && FORMATION.test(doc.formation)) {
        out.set(`formations.${doc.formation}`, 1);
      }
      const seen = new Set();
      for (const [slot, player] of slots) {
        const id = String(player);
        out.set(`positionConsensus.${slot}.${id}`, 1);
        // A player picked in two slots is still one fan backing them.
        if (!seen.has(id)) {
          seen.add(id);
          out.set(`totalPlayersSubmits.${id}`, 1);
        }
      }
    }
  }

  return out;
}

/**
 * What changed between two versions of a fan's doc, as counter deltas.
 *
 * @param {object|null} before - Doc before the write.
 * @param {object|null} after - Doc after the write.
 * @return {Map<string, number>} path -> non-zero delta.
 */
function contributionDelta(before, after) {
  const a = predictionContribution(before);
  const b = predictionContribution(after);
  const out = new Map();
  for (const [k, v] of b) out.set(k, v - (a.get(k) || 0));
  for (const [k, v] of a) if (!b.has(k)) out.set(k, -v);
  for (const [k, v] of out) if (v === 0) out.delete(k);
  return out;
}

/**
 * Adds one contribution into a running total (for the nightly rebuild).
 *
 * @param {Map<string, number>} total - Accumulator, mutated.
 * @param {Map<string, number>} contribution - One fan's counters.
 * @return {Map<string, number>} The accumulator.
 */
function addContribution(total, contribution) {
  for (const [k, v] of contribution) total.set(k, (total.get(k) || 0) + v);
  return total;
}

/**
 * Turns dotted paths into the nested object Firestore stores.
 *
 * @param {Map<string, number>} flat - path -> value.
 * @param {function(number): *} [wrap] - Maps each value, e.g. to
 *   FieldValue.increment. Defaults to the raw number.
 * @return {object} Nested object.
 */
function toNested(flat, wrap = (v) => v) {
  const out = {};
  for (const [path, value] of flat) {
    const parts = path.split(".");
    let node = out;
    for (let i = 0; i < parts.length - 1; i++) {
      node[parts[i]] = node[parts[i]] || {};
      node = node[parts[i]];
    }
    node[parts[parts.length - 1]] = wrap(value);
  }
  return out;
}

/**
 * Flattens a stored aggregate doc back into dotted paths, dropping zeros, so
 * it can be compared with a rebuilt one.
 *
 * @param {object|null|undefined} data - The aggregate doc.
 * @param {string} [prefix] - Internal.
 * @param {Map<string, number>} [out] - Internal.
 * @return {Map<string, number>} path -> non-zero count.
 */
function flattenAggregate(data, prefix = "", out = new Map()) {
  if (!data || typeof data !== "object") return out;
  for (const [k, v] of Object.entries(data)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "number") {
      if (v !== 0) out.set(path, v);
    } else if (v && typeof v === "object" && !Array.isArray(v)) {
      flattenAggregate(v, path, out);
    }
  }
  return out;
}

/**
 * True when two flattened aggregates hold the same counts.
 *
 * @param {Map<string, number>} a - One aggregate.
 * @param {Map<string, number>} b - The other.
 * @return {boolean} Whether they match.
 */
function sameAggregate(a, b) {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
}

module.exports = {
  predictionContribution,
  contributionDelta,
  addContribution,
  toNested,
  flattenAggregate,
  sameAggregate,
};

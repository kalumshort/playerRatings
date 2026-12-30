/**
 * The pure half of the vote queue: adding up buckets, and the small summary a
 * live match page listens to. No Firestore, so it's tested on its own.
 */
const { flattenAggregate, toNested } = require("./predictionAggregate");

/** Minutes of history behind the momentum arrow: MOMENTUM_WINDOW in src/lib/live/heat.ts. */
const MOMENTUM_WINDOW = 10;

/**
 * Adds up the deltas waiting in a match's buckets.
 * @param {Array<object>} buckets - Each bucket's `{ kind: { path: delta } }`.
 * @return {Object<string, Map<string, number>>} kind -> path -> non-zero delta.
 *   A kind whose deltas cancel out is left out: its totals haven't moved.
 */
function sumBuckets(buckets) {
  const out = {};
  for (const bucket of buckets) {
    for (const [kind, paths] of Object.entries(bucket ?? {})) {
      const total = (out[kind] = out[kind] ?? new Map());
      for (const [path, by] of Object.entries(paths ?? {})) {
        const next = (total.get(path) || 0) + (Number(by) || 0);
        // Ratings are decimals, so "zero" allows for floating-point dust.
        if (Math.abs(next) < 1e-9) total.delete(path);
        else total.set(path, next);
      }
    }
  }
  for (const [kind, total] of Object.entries(out)) if (total.size === 0) delete out[kind];
  return out;
}

/**
 * A totals doc as it will be once the deltas are added.
 * @param {object|undefined} data - The stored doc.
 * @param {Map<string, number>|undefined} delta - path -> delta.
 * @return {object} Nested counts, zeros dropped.
 */
function applyDeltas(data, delta) {
  const flat = flattenAggregate(data);
  for (const [path, by] of delta ?? []) {
    const next = (flat.get(path) || 0) + by;
    if (next === 0) flat.delete(path);
    else flat.set(path, next);
  }
  return toNested(flat);
}

/**
 * What a live match page listens to: current stances, each player's momentum,
 * the mood chart and the event reactions. The per-minute history stays in
 * livePlayerStats for the full-time story; sending it to every fan every few
 * seconds is most of what a live match would cost, and all the pitch needs
 * from it is one number a player.
 *
 * @param {object} args - Arguments.
 * @param {object} args.live - livePlayerStats, up to date.
 * @param {object} args.moods - fixtureMoods, up to date.
 * @param {object} args.reactions - eventsReactions, up to date.
 * @param {number} args.minute - Match minute; NaN when unknown.
 * @param {number} args.publishedAt - Milliseconds.
 * @return {object} The matchPulse doc.
 */
function buildPulse({ live, moods, reactions, minute, publishedAt }) {
  const minutes = Object.keys(live).filter((key) => /^\d+$/.test(key)).map(Number);
  // A minute's grace, for a vote that beats our copy of the match clock.
  const latest = Number.isFinite(minute) ? minute + 1 : Math.max(-1, ...minutes);
  const momentum = {};
  for (const m of minutes) {
    if (m > latest || m <= latest - MOMENTUM_WINDOW) continue;
    for (const [playerId, c] of Object.entries(live[m] ?? {})) {
      const net = (c.hot || 0) - (c.cold || 0);
      if (net !== 0) momentum[playerId] = (momentum[playerId] || 0) + net;
    }
  }
  return {
    live: { live: live.live ?? {}, voterCount: live.voterCount ?? 0, momentum },
    moods,
    reactions,
    publishedAt,
  };
}

module.exports = { MOMENTUM_WINDOW, sumBuckets, applyDeltas, buildPulse };

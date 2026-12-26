/**
 * Transfer-window polls: the pure parts. No Firestore here, so the tests run
 * without an emulator.
 *
 * Three kinds of poll, each living at groups/{groupId}/polls/{pollId}:
 *   rate - "Rate the signing": 1 to 10, for a player who has joined.
 *   sign - "Should we sign him?": yes / maybe / no, for a rumour.
 *   sale - "Good business?": yes / maybe / no, for a player who has left.
 *
 * Fans vote in groups/{groupId}/polls/{pollId}/votes/{uid}, one doc each, and
 * the onPollVoteWrite trigger turns the change into increments on the poll
 * doc. Clients never write the totals, for the same reason as predictions.
 *
 * Keep KINDS, CHOICES and MIN_VOTES in step with src/lib/transfers/polls.ts
 * and the vote rule in firestore.rules.
 */

const KINDS = ["rate", "sign", "sale"];
const CHOICES = ["yes", "maybe", "no"];
const SCORE_MIN = 1;
const SCORE_MAX = 10;

/** How long a poll stays open, by default. */
const POLL_DAYS = 21;
/** Signings older than this when first seen don't get a poll. */
const FEED_LOOKBACK_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

const MAX_NAME_LENGTH = 60;

/** Moves that aren't really transfers: loans ending, academy promotions. */
const NOT_A_SIGNING = /back from loan|return|end of loan|loan end/i;
const YOUTH_TEAM = /\b(u\s?1[5-9]|u\s?2[0-3]|ii|b team|reserves?|academy|youth)\b/i;

/**
 * Whether a vote is one this poll accepts.
 * @param {string} kind - Poll kind.
 * @param {*} value - The fan's vote.
 * @return {boolean} Valid.
 */
function isValidVote(kind, value) {
  if (kind === "rate") {
    return Number.isInteger(value) && value >= SCORE_MIN && value <= SCORE_MAX;
  }
  if (kind === "sign" || kind === "sale") return CHOICES.includes(value);
  return false;
}

/**
 * What one vote adds to the poll's totals, as dotted field paths.
 * @param {string} kind - Poll kind.
 * @param {*} value - The vote, or undefined for none.
 * @return {Object<string, number>} Path -> amount.
 */
function voteContribution(kind, value) {
  if (!isValidVote(kind, value)) return {};
  const out = { totalVotes: 1, [`tally.${value}`]: 1 };
  if (kind === "rate") out.scoreSum = value;
  return out;
}

/**
 * The change a vote doc's write makes to the totals.
 * @param {string} kind - Poll kind.
 * @param {object|null} before - Vote doc data before.
 * @param {object|null} after - Vote doc data after.
 * @return {Object<string, number>} Non-zero path -> delta.
 */
function voteDelta(kind, before, after) {
  const out = {};
  const add = (parts, sign) => {
    for (const [path, amount] of Object.entries(parts)) {
      out[path] = (out[path] || 0) + sign * amount;
    }
  };
  add(voteContribution(kind, before?.value), -1);
  add(voteContribution(kind, after?.value), 1);
  for (const path of Object.keys(out)) if (out[path] === 0) delete out[path];
  return out;
}

/**
 * Totals rebuilt from every vote, for the nightly repair.
 * @param {string} kind - Poll kind.
 * @param {object[]} votes - Vote doc data.
 * @return {object} `{ totalVotes, scoreSum, tally }`.
 */
function tallyFromVotes(kind, votes) {
  const result = { totalVotes: 0, scoreSum: 0, tally: {} };
  for (const vote of votes) {
    if (!isValidVote(kind, vote?.value)) continue;
    result.totalVotes += 1;
    result.tally[vote.value] = (result.tally[vote.value] || 0) + 1;
    if (kind === "rate") result.scoreSum += vote.value;
  }
  return result;
}

/**
 * Whether two sets of totals match (a missing count is zero).
 * @param {object} a - Totals.
 * @param {object} b - Totals.
 * @return {boolean} Equal.
 */
function sameTally(a, b) {
  if ((a?.totalVotes || 0) !== (b?.totalVotes || 0)) return false;
  if ((a?.scoreSum || 0) !== (b?.scoreSum || 0)) return false;
  const keys = new Set([...Object.keys(a?.tally || {}), ...Object.keys(b?.tally || {})]);
  for (const key of keys) {
    if ((a?.tally?.[key] || 0) !== (b?.tally?.[key] || 0)) return false;
  }
  return true;
}

/**
 * The feed's fee field as something worth showing, or null.
 * "€ 50M" stays; "Loan" and "Free" say what kind of move it was; "Transfer",
 * "N/A" and "-" say nothing.
 * @param {string} type - API-Football transfer type.
 * @return {string|null} Label.
 */
function feeLabel(type) {
  const value = String(type ?? "").trim();
  if (!value || value === "-" || /^n\/a$/i.test(value) || /^transfer$/i.test(value)) {
    return null;
  }
  if (/loan/i.test(value)) return "Loan";
  if (/free/i.test(value)) return "Free";
  return value.slice(0, 20);
}

/**
 * A poll id that's the same however often the feed repeats a move, so a
 * second sight of it can't create a second poll.
 * @param {string} kind - Poll kind.
 * @param {number|string} playerId - API player id.
 * @param {string} date - Transfer date, YYYY-MM-DD.
 * @return {string} Doc id.
 */
function pollIdFor(kind, playerId, date) {
  return `${kind}_${String(playerId).replace(/\W/g, "")}_${String(date).replace(/\D/g, "")}`;
}

/**
 * The moves in a club's transfer feed that deserve a poll.
 *
 * Incoming senior signings within the lookback get "rate". Outgoing moves get
 * "sale" only for players the club's fans have actually rated this season
 * (`notableIds`): the feed lists every youth loan, and nobody wants a poll on
 * an under-21 going to Peterborough.
 *
 * @param {object[]} feed - API-Football /transfers?team= response.
 * @param {number|string} clubId - The club's API team id.
 * @param {object} [options] - Options.
 * @param {number} [options.nowMs] - Current time.
 * @param {Set<string>} [options.notableIds] - Player ids fans have rated.
 * @return {object[]} Moves: `{ kind, pollId, playerId, playerName, date,
 *   fee, otherClub: { id, name, logo } }`.
 */
function pickTransfers(feed, clubId, { nowMs = Date.now(), notableIds = new Set() } = {}) {
  const club = String(clubId);
  const earliest = nowMs - FEED_LOOKBACK_DAYS * DAY_MS;
  const latest = nowMs + DAY_MS; // announced for tomorrow is fine
  const seen = new Set();
  const out = [];

  for (const entry of Array.isArray(feed) ? feed : []) {
    const playerId = entry?.player?.id;
    const playerName = String(entry?.player?.name ?? "").trim().slice(0, MAX_NAME_LENGTH);
    if (!playerId || !playerName) continue;

    for (const move of entry.transfers ?? []) {
      const when = Date.parse(`${move?.date}T12:00:00Z`);
      if (!Number.isFinite(when) || when < earliest || when > latest) continue;
      if (NOT_A_SIGNING.test(String(move?.type ?? ""))) continue;

      const into = move?.teams?.in ?? {};
      const from = move?.teams?.out ?? {};
      let kind = null;
      let other = null;
      if (String(into.id) === club && String(from.id) !== club) {
        if (YOUTH_TEAM.test(String(from.name ?? ""))) continue; // promotion
        kind = "rate";
        other = from;
      } else if (String(from.id) === club && String(into.id) !== club) {
        if (!notableIds.has(String(playerId))) continue;
        kind = "sale";
        other = into;
      }
      if (!kind) continue;

      // The feed repeats moves, sometimes on neighbouring dates.
      const key = `${kind}:${playerId}`;
      if (seen.has(key)) continue;
      seen.add(key);

      out.push({
        kind,
        pollId: pollIdFor(kind, playerId, move.date),
        playerId: Number(playerId),
        playerName,
        date: String(move.date),
        fee: feeLabel(move.type),
        otherClub: {
          id: other?.id ? Number(other.id) : null,
          name: String(other?.name ?? "").slice(0, MAX_NAME_LENGTH) || null,
          logo: typeof other?.logo === "string" ? other.logo : null,
        },
      });
    }
  }
  return out;
}

/**
 * Validates an admin's "should we sign him?" (or any) poll before it's
 * written. Throws with a readable message.
 * @param {object} input - Callable data.
 * @return {object} Clean fields.
 */
function cleanPollInput(input) {
  const kind = String(input?.kind ?? "");
  if (!KINDS.includes(kind)) throw new Error("kind must be rate, sign or sale.");
  const playerName = String(input?.playerName ?? "").trim();
  if (!playerName || playerName.length > MAX_NAME_LENGTH) {
    throw new Error("playerName is required (60 characters at most).");
  }
  const otherClubName = String(input?.otherClubName ?? "").trim();
  if (otherClubName.length > MAX_NAME_LENGTH) throw new Error("otherClubName is too long.");
  const playerId = input?.playerId == null || input.playerId === "" ?
    null :
    Number(input.playerId);
  if (playerId !== null && (!Number.isInteger(playerId) || playerId <= 0)) {
    throw new Error("playerId must be a positive whole number.");
  }
  const days = input?.days == null ? POLL_DAYS : Number(input.days);
  if (!Number.isInteger(days) || days < 1 || days > 60) {
    throw new Error("days must be between 1 and 60.");
  }
  const fee = input?.fee ? String(input.fee).trim().slice(0, 20) : null;
  return { kind, playerName, otherClubName: otherClubName || null, playerId, days, fee };
}

module.exports = {
  KINDS,
  CHOICES,
  POLL_DAYS,
  FEED_LOOKBACK_DAYS,
  DAY_MS,
  isValidVote,
  voteContribution,
  voteDelta,
  tallyFromVotes,
  sameTally,
  feeLabel,
  pollIdFor,
  pickTransfers,
  cleanPollInput,
};

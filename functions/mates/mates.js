/**
 * Mates leagues: a friends' leaderboard across any clubs, joined by link.
 *
 * Separate from private clubs on purpose. A club is where you vote; a mates
 * league only ranks people by what they've already earned in their own clubs
 * (season XP and Prediction Points from userSeasonProgress), so it sidesteps
 * the one-club rule rather than bending it.
 *
 *   mateLeagues/{id}               { name, ownerId, code, memberCount, createdAt }
 *   mateLeagues/{id}/members/{uid} { uid, joinedAt }
 *   mateLeagueCodes/{code}         { leagueId }
 *   users/{uid}/mateLeagues/{id}   { name, joinedAt }  (an index for "my leagues")
 *
 * Only these functions write any of it; the rules deny clients.
 */
const crypto = require("crypto");
const { FieldValue } = require("firebase-admin/firestore");

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 6;
const MAX_NAME_LENGTH = 40;
const MAX_MEMBERS = 50;
const MAX_OWNED = 10;
const MAX_JOINED = 20;

/** An error whose message is safe to show the fan. */
class MatesError extends Error {
  /**
   * @param {string} code - HttpsError code.
   * @param {string} message - Fan-facing message.
   */
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/**
 * A league name, trimmed and checked.
 * @param {*} value - Raw input.
 * @return {string} Clean name.
 */
function cleanName(value) {
  const name = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!name) throw new MatesError("invalid-argument", "Give your league a name.");
  if (name.length > MAX_NAME_LENGTH) {
    throw new MatesError("invalid-argument", `Keep the name to ${MAX_NAME_LENGTH} characters.`);
  }
  return name;
}

/**
 * A join code as typed, normalised, or null if it can't be one.
 * @param {*} value - Raw input.
 * @return {string|null} Code.
 */
function normaliseCode(value) {
  const code = String(value ?? "").trim().toUpperCase();
  return new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`).test(code) ? code : null;
}

/** @return {string} A random join code. */
function generateCode() {
  const bytes = crypto.randomBytes(CODE_LENGTH);
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
}

/**
 * Creates a league with the caller as owner and first member.
 * @param {FirebaseFirestore.Firestore} db - Admin Firestore.
 * @param {string} uid - Caller.
 * @param {*} rawName - League name.
 * @return {Promise<object>} `{ leagueId, code }`.
 */
async function createMateLeague(db, uid, rawName) {
  const name = cleanName(rawName);
  const owned = await db.collection("mateLeagues").where("ownerId", "==", uid).count().get();
  if (owned.data().count >= MAX_OWNED) {
    throw new MatesError("resource-exhausted", `You can run up to ${MAX_OWNED} leagues.`);
  }

  const ref = db.collection("mateLeagues").doc();
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateCode();
    try {
      await db.runTransaction(async (tx) => {
        const codeRef = db.collection("mateLeagueCodes").doc(code);
        if ((await tx.get(codeRef)).exists) throw new MatesError("aborted", "collision");
        tx.create(codeRef, { leagueId: ref.id });
        tx.create(ref, {
          name,
          ownerId: uid,
          code,
          memberCount: 1,
          createdAt: FieldValue.serverTimestamp(),
        });
        tx.create(ref.collection("members").doc(uid), { uid, joinedAt: FieldValue.serverTimestamp() });
        tx.set(db.doc(`users/${uid}/mateLeagues/${ref.id}`), { name, joinedAt: FieldValue.serverTimestamp() });
      });
      return { leagueId: ref.id, code };
    } catch (error) {
      if (!(error instanceof MatesError && error.message === "collision")) throw error;
    }
  }
  throw new MatesError("internal", "Couldn't create a join code. Try again.");
}

/**
 * Adds the caller to the league a code belongs to. Joining twice is fine.
 * @param {FirebaseFirestore.Firestore} db - Admin Firestore.
 * @param {string} uid - Caller.
 * @param {*} rawCode - Join code.
 * @return {Promise<object>} `{ leagueId, name, alreadyMember }`.
 */
async function joinMateLeague(db, uid, rawCode) {
  const code = normaliseCode(rawCode);
  if (!code) throw new MatesError("invalid-argument", "That code doesn't look right.");
  const codeSnap = await db.collection("mateLeagueCodes").doc(code).get();
  if (!codeSnap.exists) throw new MatesError("not-found", "No league has that code.");
  const leagueId = codeSnap.get("leagueId");

  const joined = await db.collection(`users/${uid}/mateLeagues`).count().get();

  return db.runTransaction(async (tx) => {
    const ref = db.collection("mateLeagues").doc(leagueId);
    const memberRef = ref.collection("members").doc(uid);
    const [league, member] = await Promise.all([tx.get(ref), tx.get(memberRef)]);
    if (!league.exists) throw new MatesError("not-found", "That league has closed.");
    const name = league.get("name");
    if (member.exists) return { leagueId, name, alreadyMember: true };
    if ((league.get("memberCount") || 0) >= MAX_MEMBERS) {
      throw new MatesError("resource-exhausted", `That league is full (${MAX_MEMBERS} fans).`);
    }
    if (joined.data().count >= MAX_JOINED) {
      throw new MatesError("resource-exhausted", `You can be in up to ${MAX_JOINED} leagues.`);
    }
    tx.create(memberRef, { uid, joinedAt: FieldValue.serverTimestamp() });
    tx.update(ref, { memberCount: FieldValue.increment(1) });
    tx.set(db.doc(`users/${uid}/mateLeagues/${leagueId}`), { name, joinedAt: FieldValue.serverTimestamp() });
    return { leagueId, name, alreadyMember: false };
  });
}

/**
 * Removes a member: the caller leaving, or the owner removing someone. When
 * the owner leaves, the longest-standing member takes over; when the last
 * member leaves, the league and its code go.
 * @param {FirebaseFirestore.Firestore} db - Admin Firestore.
 * @param {string} callerUid - Who's asking.
 * @param {string} leagueId - League.
 * @param {string} [targetUid] - Who goes (defaults to the caller).
 * @return {Promise<object>} `{ removed, deleted, newOwner? }`.
 */
async function removeFromMateLeague(db, callerUid, leagueId, targetUid = callerUid) {
  if (!/^[A-Za-z0-9]{1,40}$/.test(String(leagueId ?? ""))) {
    throw new MatesError("invalid-argument", "Unknown league.");
  }
  const ref = db.collection("mateLeagues").doc(leagueId);
  // Read outside the transaction: the next owner, if one is needed.
  const nextOwner = await ref.collection("members").orderBy("joinedAt").limit(2).get();

  return db.runTransaction(async (tx) => {
    const league = await tx.get(ref);
    if (!league.exists) throw new MatesError("not-found", "That league has closed.");
    const ownerId = league.get("ownerId");
    if (targetUid !== callerUid && ownerId !== callerUid) {
      throw new MatesError("permission-denied", "Only the league's owner can remove fans.");
    }
    const memberRef = ref.collection("members").doc(targetUid);
    if (!(await tx.get(memberRef)).exists) return { removed: false, deleted: false };

    tx.delete(memberRef);
    tx.delete(db.doc(`users/${targetUid}/mateLeagues/${leagueId}`));

    const remaining = (league.get("memberCount") || 1) - 1;
    if (remaining <= 0) {
      tx.delete(ref);
      tx.delete(db.collection("mateLeagueCodes").doc(league.get("code")));
      return { removed: true, deleted: true };
    }
    const update = { memberCount: FieldValue.increment(-1) };
    let newOwner;
    if (targetUid === ownerId) {
      newOwner = nextOwner.docs.map((d) => d.id).find((id) => id !== targetUid);
      if (newOwner) update.ownerId = newOwner;
    }
    tx.update(ref, update);
    return { removed: true, deleted: false, ...(newOwner && { newOwner }) };
  });
}

/**
 * Renames a league (owner only).
 * @param {FirebaseFirestore.Firestore} db - Admin Firestore.
 * @param {string} uid - Caller.
 * @param {string} leagueId - League.
 * @param {*} rawName - New name.
 * @return {Promise<string>} The clean name.
 */
async function renameMateLeague(db, uid, leagueId, rawName) {
  const name = cleanName(rawName);
  const ref = db.collection("mateLeagues").doc(String(leagueId));
  const league = await ref.get();
  if (!league.exists) throw new MatesError("not-found", "That league has closed.");
  if (league.get("ownerId") !== uid) throw new MatesError("permission-denied", "Only the owner can rename it.");
  await ref.update({ name });
  return name;
}

module.exports = {
  MatesError,
  MAX_MEMBERS,
  MAX_OWNED,
  MAX_JOINED,
  cleanName,
  normaliseCode,
  generateCode,
  createMateLeague,
  joinMateLeague,
  removeFromMateLeague,
  renameMateLeague,
};

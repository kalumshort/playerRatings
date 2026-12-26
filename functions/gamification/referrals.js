// Referral XP: a fan whose share link brings in a new fan earns XP once that
// fan takes part in a match.
//
// Everything is server-side. The share link carries a short ref (the first
// characters of the sharer's uid, see src/lib/share/attribution.ts); sign-up
// passes it to createUserDoc, which records referrals/{newUid} only for a
// brand-new account. The nightly reconcile then pays the referrer for each
// referred fan who has participated this season, capped, written as an
// absolute figure so a rerun never double-pays.
const { FieldValue, FieldPath } = require("firebase-admin/firestore");
const { seasonRowId } = require("./progressStore");

const REFERRAL_XP = 50;
// Per season. Ten mates is a lot of mates; past that it's farming.
const REFERRAL_CAP = 10;
const REF_RE = /^[A-Za-z0-9]{6,12}$/;

// XP for a number of qualified referrals.
const referralBonus = (qualified) =>
  Math.max(0, Math.min(Number(qualified) || 0, REFERRAL_CAP)) * REFERRAL_XP;

// The uid a ref points at, or null when it's malformed, ambiguous, unknown or
// the new fan's own.
const resolveRef = async (db, ref, newUid) => {
  if (typeof ref !== "string" || !REF_RE.test(ref)) return null;
  const snap = await db
    .collection("users")
    .orderBy(FieldPath.documentId())
    .startAt(ref)
    .endAt(`${ref}\uf8ff`)
    .limit(2)
    .get();
  if (snap.size !== 1) return null;
  const uid = snap.docs[0].id;
  return uid === newUid ? null : uid;
};

// Records who referred a new account. Only the first record stands.
const recordReferral = async (db, newUid, ref, { campaign = null, medium = null } = {}) => {
  const referrerUid = await resolveRef(db, ref, newUid);
  if (!referrerUid) return null;
  const docRef = db.collection("referrals").doc(newUid);
  const created = await docRef
    .create({
      referrerUid,
      ref,
      campaign: typeof campaign === "string" ? campaign.slice(0, 40) : null,
      medium: typeof medium === "string" ? medium.slice(0, 40) : null,
      createdAt: FieldValue.serverTimestamp(),
    })
    .then(() => true)
    .catch(() => false); // already exists
  return created ? referrerUid : null;
};

// Adds referral XP to each referrer's club row for the season.
//
// rowXp: rowId -> the absolute XP the reconcile just wrote (without referrals).
// participants: uids who took part in at least one match this season.
const applyReferralXp = async ({ db, season, rowXp, participants, dryRun = false }) => {
  const summary = { referrers: 0, qualified: 0 };
  const snap = await db.collection("referrals").get().catch(() => null);
  if (!snap || snap.empty) return summary;

  const qualifiedBy = new Map();
  for (const doc of snap.docs) {
    const { referrerUid } = doc.data();
    if (!referrerUid || !participants.has(doc.id)) continue;
    qualifiedBy.set(referrerUid, (qualifiedBy.get(referrerUid) || 0) + 1);
  }

  const writer = dryRun ? { set: () => {}, close: async () => {} } : db.bulkWriter();
  for (const [referrerUid, qualified] of qualifiedBy) {
    const user = await db.collection("users").doc(referrerUid).get().catch(() => null);
    const hubId = user?.get("leagueTeams")?.["premier-league"];
    if (!hubId) continue;
    const rowId = seasonRowId(season, String(hubId), referrerUid);
    if (!rowXp.has(rowId)) continue;
    const bonus = referralBonus(qualified);
    writer.set(
      db.collection("userSeasonProgress").doc(rowId),
      { xp: rowXp.get(rowId) + bonus, referralXp: bonus, referralsQualified: qualified },
      { merge: true },
    );
    summary.referrers++;
    summary.qualified += qualified;
  }
  await writer.close();
  return summary;
};

module.exports = {
  REFERRAL_XP,
  REFERRAL_CAP,
  referralBonus,
  resolveRef,
  recordReferral,
  applyReferralXp,
};

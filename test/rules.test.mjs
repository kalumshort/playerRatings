/**
 * Firestore security rules regression suite.
 *
 * Run with:  npm run test:rules
 * (wraps `firebase emulators:exec --only firestore "node test/rules.test.mjs"`)
 *
 * Each case names the behaviour it protects. The write-access and vote-dedup
 * cases in particular are guarding against regressions that are invisible in the
 * app: a rule that is too permissive breaks nothing until someone abuses it.
 */
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from "@firebase/rules-unit-testing";
import {
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  writeBatch,
  increment,
  serverTimestamp,
  Timestamp,
} from "firebase/firestore";
import { readFileSync } from "node:fs";

const PUB = "pub1"; // public group
const PRIV = "priv1"; // private group
const YEAR = "2026";
const MATCH = "m1";
const PLAYER = "p1";

const MEMBER = "user_member";
const ADMIN = "user_admin";
const OUTSIDER = "user_outsider";
const OWNER = "user_owner";

const CODE = "AB3K9P"; // invite for PRIV, doc id is the code itself

let testEnv;
let passed = 0;
let failed = 0;

async function it(name, fn) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ ${name}\n      ${err.message.split("\n")[0]}`);
    failed++;
  }
}

/** Paths the app actually writes, so the tests track real behaviour. */
const p = {
  seasonPlayer: (g) => `groups/${g}/seasons/${YEAR}/players/${PLAYER}`,
  playerMatch: (g) =>
    `groups/${g}/seasons/${YEAR}/players/${PLAYER}/matches/${MATCH}`,
  matchPlayer: (g) =>
    `groups/${g}/seasons/${YEAR}/playerRatings/${MATCH}/players/${PLAYER}`,
  matchRatings: (g) => `groups/${g}/seasons/${YEAR}/playerRatings/${MATCH}`,
  predictions: (g) => `groups/${g}/seasons/${YEAR}/predictions/${MATCH}`,
  liveStats: (g) => `groups/${g}/seasons/${YEAR}/livePlayerStats/${MATCH}`,
  liveVoter: (g, u) =>
    `groups/${g}/seasons/${YEAR}/livePlayerStats/${MATCH}/voters/${u}`,
  moods: (g) => `groups/${g}/seasons/${YEAR}/fixtureMoods/${MATCH}`,
  userMatch: (u, g) =>
    `users/${u}/groups/${g}/seasons/${YEAR}/matches/${MATCH}`,
};

/**
 * The exact payload handleMatchMotmVote() writes. These key names are the
 * contract between client-actions.ts and firestore.rules.
 */
const motmVote = (playerId) => ({
  motmTotalVotes: increment(1),
  playerVotes: { [playerId]: increment(1) },
});

/** Mirrors handlePlayerRatingSubmit: 4 writes, one batch. */
function ratingBatch(db, groupId, rating = 7) {
  const batch = writeBatch(db);
  const bump = { totalSubmits: increment(1), totalRating: increment(rating) };
  batch.set(doc(db, p.matchPlayer(groupId)), bump, { merge: true });
  batch.set(doc(db, p.playerMatch(groupId)), bump, { merge: true });
  batch.set(doc(db, p.seasonPlayer(groupId)), bump, { merge: true });
  batch.set(
    doc(db, p.userMatch(MEMBER, groupId)),
    { players: { [PLAYER]: rating } },
    { merge: true },
  );
  return batch.commit();
}

async function main() {
  testEnv = await initializeTestEnvironment({
    projectId: "rules-test",
    firestore: {
      rules: readFileSync("firestore.rules", "utf8"),
      host: "127.0.0.1",
      port: 8080,
    },
  });

  // --- Seed: groups + role docs, bypassing rules ---
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, `groups/${PUB}`), {
      slug: "pub",
      name: "Public FC",
      visibility: "public",
      groupClubId: "33",
    });
    await setDoc(doc(db, `groups/${PRIV}`), {
      slug: "priv",
      name: "Private FC",
      visibility: "private",
      groupClubId: "34",
      // The invite rules gate on the ownerId field, not the owners role doc.
      ownerId: OWNER,
    });
    // An invite plus one redemption, as createInviteCode/joinGroupByCode write
    // them. Both are Admin-SDK-only writes, so the suite seeds them directly.
    await setDoc(doc(db, `groupInvites/${CODE}`), {
      inviteCode: CODE,
      groupId: PRIV,
      role: "member",
      active: true,
      usageCount: 1,
    });
    await setDoc(doc(db, `groupInvites/${CODE}/redemptions/${MEMBER}`), {
      uid: MEMBER,
      groupId: PRIV,
      role: "member",
    });
    await setDoc(doc(db, `inviteAttempts/${OUTSIDER}`), { count: 3 });
    // MEMBER is a plain member of both; ADMIN is an admin of the private group
    // and has NO members doc — the case that locked staff out.
    for (const g of [PUB, PRIV]) {
      await setDoc(doc(db, `groupUsers/${g}/members/${MEMBER}`), {
        uid: MEMBER,
        role: "member",
      });
    }
    await setDoc(doc(db, `groupUsers/${PRIV}/admins/${ADMIN}`), {
      uid: ADMIN,
      role: "admin",
    });
    await setDoc(doc(db, `fixtures/${YEAR}/fixtures/f1`), { id: "f1" });
    await setDoc(doc(db, `teamSquads/33/season/${YEAR}`), { players: [] });
    await setDoc(doc(db, "config/clubDirectory"), {
      season: YEAR,
      clubs: [{ teamId: "33", name: "Public FC", slug: "pub" }],
    });
    await setDoc(doc(db, `leagues/season/${YEAR}/39`), { name: "Premier League" });
    const later = Timestamp.fromMillis(Date.now() + 86400000);
    const earlier = Timestamp.fromMillis(Date.now() - 86400000);
    await setDoc(doc(db, `groups/${PUB}/polls/rate1`), { kind: "rate", closesAt: later, closed: false, totalVotes: 0 });
    await setDoc(doc(db, `groups/${PUB}/polls/sign1`), { kind: "sign", closesAt: later, closed: false, totalVotes: 0 });
    await setDoc(doc(db, `groups/${PUB}/polls/expired`), { kind: "sign", closesAt: earlier, closed: false });
    await setDoc(doc(db, `groups/${PUB}/polls/shut`), { kind: "sign", closesAt: later, closed: true });
    await setDoc(doc(db, `groups/${PRIV}/polls/priv1`), { kind: "sign", closesAt: later, closed: false });
    await setDoc(doc(db, "config/season"), { current: YEAR, seasonPicksLockAt: later });
    await setDoc(doc(db, `leagues/season/${YEAR}/39/table/current`), {
      groups: [{ name: "Premier League", rows: [] }],
    });
  });

  const member = testEnv.authenticatedContext(MEMBER).firestore();
  const admin = testEnv.authenticatedContext(ADMIN).firestore();
  const outsider = testEnv.authenticatedContext(OUTSIDER).firestore();
  const owner = testEnv.authenticatedContext(OWNER).firestore();
  const anon = testEnv.unauthenticatedContext().firestore();

  console.log("\nReads");
  await it("anonymous can read a public group", () =>
    assertSucceeds(getDoc(doc(anon, `groups/${PUB}`))));
  await it("anonymous CANNOT read a private group", () =>
    assertFails(getDoc(doc(anon, `groups/${PRIV}`))));
  await it("admin (no members doc) CAN read their private group", () =>
    assertSucceeds(getDoc(doc(admin, `groups/${PRIV}`))));
  await it("admin CAN read private group season data", () =>
    assertSucceeds(getDoc(doc(admin, p.predictions(PRIV)))));
  await it("outsider CANNOT read a private group", () =>
    assertFails(getDoc(doc(outsider, `groups/${PRIV}`))));
  await it("anonymous can read fixtures", () =>
    assertSucceeds(getDoc(doc(anon, `fixtures/${YEAR}/fixtures/f1`))));
  await it("anonymous can read team squads", () =>
    assertSucceeds(getDoc(doc(anon, `teamSquads/33/season/${YEAR}`))));
  // The club picker reads this signed out, so it must be world-readable — and
  // Admin-SDK-only for writes, since it decides which clubs the app offers.
  await it("anonymous can read the club directory", () =>
    assertSucceeds(getDoc(doc(anon, "config/clubDirectory"))));
  await it("a signed-in user CANNOT write the club directory", () =>
    assertFails(setDoc(doc(member, "config/clubDirectory"), { clubs: [] })));
  await it("a signed-in user CANNOT read other config docs", () =>
    assertFails(getDoc(doc(member, "config/somethingElse"))));

  // The live league table reads standings from the client, so the subtree has
  // to be world-readable — and Admin-SDK-only for writes, since it is the
  // official record a fan's provisional table is computed against.
  await it("anonymous can read a league table", () =>
    assertSucceeds(getDoc(doc(anon, `leagues/season/${YEAR}/39/table/current`))));
  await it("anonymous can read the league doc", () =>
    assertSucceeds(getDoc(doc(anon, `leagues/season/${YEAR}/39`))));
  await it("a signed-in user CANNOT write a league table", () =>
    assertFails(
      setDoc(doc(member, `leagues/season/${YEAR}/39/table/current`), {
        groups: [],
      }),
    ));

  console.log("\nWrite access requires a group role (#1)");
  await it("outsider CANNOT write predictions on a PUBLIC group", () =>
    assertFails(
      setDoc(
        doc(outsider, p.predictions(PUB)),
        { result: { home: increment(1) } },
        { merge: true },
      ),
    ));
  await it("outsider CANNOT write the MOTM tally on a PUBLIC group", () =>
    assertFails(setDoc(doc(outsider, p.matchRatings(PUB)), motmVote(PLAYER), {
      merge: true,
    })));
  await it("outsider CANNOT write ratings on a PUBLIC group", () =>
    assertFails(
      setDoc(
        doc(outsider, p.matchPlayer(PUB)),
        { totalSubmits: increment(1), totalRating: increment(7) },
        { merge: true },
      ),
    ));
  // The crowd totals are server-computed from each fan's own match doc
  // (functions/gamification/predictionAggregate.js). No client writes them,
  // whatever their role: increments can't be inspected, so a client write is
  // a forgeable one.
  console.log("\nPrediction totals are server-only");
  await it("member CANNOT write predictions", () =>
    assertFails(
      setDoc(
        doc(member, p.predictions(PUB)),
        { result: { home: increment(1), totalVotes: increment(1) } },
        { merge: true },
      ),
    ));
  await it("member CANNOT create a predictions doc", () =>
    assertFails(
      setDoc(doc(member, `groups/${PUB}/seasons/${YEAR}/predictions/m_new`), {
        result: { home: 1, totalVotes: 1 },
      }),
    ));
  await it("admin CANNOT write predictions", () =>
    assertFails(
      setDoc(
        doc(admin, p.predictions(PRIV)),
        { result: { draw: increment(1000) } },
        { merge: true },
      ),
    ));
  await it("owner CANNOT write predictions", () =>
    assertFails(
      setDoc(
        doc(owner, p.predictions(PRIV)),
        { totalTeamSubmits: increment(1) },
        { merge: true },
      ),
    ));
  await it("member CAN record their own pick on their match doc", () =>
    assertSucceeds(
      setDoc(
        doc(member, `users/${MEMBER}/groups/${PUB}/seasons/${YEAR}/matches/${MATCH}`),
        { result: "home", ScorePrediction: "2-1" },
        { merge: true },
      ),
    ));

  // Sprint 7: ratings, the MOTM tally, live stats, moods and reactions are
  // computed server-side from one doc per fan. No client writes a total.
  console.log("\nRating and MOTM totals are server-only");
  await it("member CANNOT write a match rating total", () =>
    assertFails(
      setDoc(doc(member, p.matchPlayer(PUB)), { totalSubmits: increment(1), totalRating: increment(7) }, { merge: true }),
    ));
  await it("member CANNOT write a player's season total", () =>
    assertFails(
      setDoc(doc(member, `groups/${PUB}/seasons/${YEAR}/players/${PLAYER}`), { totalSubmits: 1, totalRating: 7 }, { merge: true }),
    ));
  await it("member CANNOT write a player's match history", () =>
    assertFails(
      setDoc(doc(member, `groups/${PUB}/seasons/${YEAR}/players/${PLAYER}/matches/${MATCH}`), { totalSubmits: 1, totalRating: 7 }, { merge: true }),
    ));
  await it("member CANNOT write the MOTM tally", () =>
    assertFails(setDoc(doc(member, p.matchRatings(PUB)), motmVote(PLAYER), { merge: true })));
  await it("owner CANNOT write the MOTM tally", () =>
    assertFails(setDoc(doc(owner, p.matchRatings(PRIV)), motmVote(PLAYER), { merge: true })));
  await it("member CAN record ratings and an MOTM vote on their own match doc", () =>
    assertSucceeds(
      setDoc(doc(member, p.userMatch(MEMBER, PUB)), { players: { [PLAYER]: 8 }, motmVote: PLAYER }, { merge: true }),
    ));

  console.log("\nLive totals are server-only");
  await it("member CANNOT write live player stats", () =>
    assertFails(setDoc(doc(member, p.liveStats(PRIV)), { totals: { [PLAYER]: { hot: increment(1) } } }, { merge: true })));
  await it("member CANNOT write the mood chart", () =>
    assertFails(setDoc(doc(member, p.moods(PRIV)), { 12: { happy: increment(1) } }, { merge: true })));
  await it("member CANNOT write reaction counts", () =>
    assertFails(
      setDoc(doc(member, `groups/${PRIV}/seasons/${YEAR}/eventsReactions/${MATCH}`), { "12_Goal_1": { "🔥": increment(1) } }, { merge: true }),
    ));

  console.log("\nFans' own mood and reaction docs");
  const moodFan = (g, uid) => `groups/${g}/seasons/${YEAR}/fixtureMoods/${MATCH}/fans/${uid}`;
  const reactFan = (g, uid) => `groups/${g}/seasons/${YEAR}/eventsReactions/${MATCH}/fans/${uid}`;
  await it("member CAN tap a mood", () =>
    assertSucceeds(setDoc(doc(member, moodFan(PUB, MEMBER)), { taps: { 12: "happy" } }, { merge: true })));
  await it("member CAN tap another minute", () =>
    assertSucceeds(setDoc(doc(member, moodFan(PUB, MEMBER)), { taps: { 13: "nervous" } }, { merge: true })));
  await it("member CANNOT add other fields to their mood doc", () =>
    assertFails(setDoc(doc(member, moodFan(PUB, MEMBER)), { taps: { 14: "sad" }, weight: 50 }, { merge: true })));
  await it("member CANNOT write another fan's mood doc", () =>
    assertFails(setDoc(doc(member, moodFan(PRIV, ADMIN)), { taps: { 12: "happy" } }, { merge: true })));
  await it("outsider CANNOT tap a mood in a public club", () =>
    assertFails(setDoc(doc(outsider, moodFan(PUB, OUTSIDER)), { taps: { 12: "happy" } }, { merge: true })));
  await it("member CAN react to an event", () =>
    assertSucceeds(setDoc(doc(member, reactFan(PUB, MEMBER)), { reactions: { "12_Goal_1": "🔥" } }, { merge: true })));
  await it("member CANNOT react as someone else", () =>
    assertFails(setDoc(doc(member, reactFan(PUB, OUTSIDER)), { reactions: { "12_Goal_1": "🔥" } }, { merge: true })));
  await it("member CANNOT delete their reactions", () =>
    assertFails(deleteDoc(doc(member, reactFan(PUB, MEMBER)))));

  console.log("\nDeletes are denied");
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, p.liveStats(PUB)), { totals: {} });
    await setDoc(doc(db, p.moods(PUB)), { 1: {} });
  });
  await it("member CANNOT delete live player stats", () =>
    assertFails(deleteDoc(doc(member, p.liveStats(PUB)))));
  await it("member CANNOT delete fixture moods", () =>
    assertFails(deleteDoc(doc(member, p.moods(PUB)))));
  await it("member CANNOT delete the MOTM tally", () =>
    assertFails(deleteDoc(doc(member, p.matchRatings(PUB)))));
  await it("member CANNOT delete a predictions doc", () =>
    assertFails(deleteDoc(doc(member, p.predictions(PUB)))));
  await it("member CANNOT delete a rating aggregate", () =>
    assertFails(deleteDoc(doc(member, p.matchPlayer(PUB)))));

  // The dedup behind live manager mode. A fan holds one stance per player, and
  // the only part rules can actually enforce is WHOSE doc you may write — so
  // that is what these guard. See the note on the voters match in the rules.
  console.log("\nLive vote stances are owner-scoped");
  const stance = { stances: { [PLAYER]: { mood: "hot", moodMinute: 34 } } };

  await it("member CAN write their own live stance doc", () =>
    assertSucceeds(
      setDoc(doc(member, p.liveVoter(PRIV, MEMBER)), stance, { merge: true }),
    ));
  await it("member CAN change their own stance", () =>
    assertSucceeds(
      setDoc(
        doc(member, p.liveVoter(PRIV, MEMBER)),
        { stances: { [PLAYER]: { mood: "cold", moodMinute: 61 } } },
        { merge: true },
      ),
    ));
  await it("member CANNOT add other fields to their stance doc", () =>
    assertFails(
      setDoc(doc(member, p.liveVoter(PRIV, MEMBER)), { ...stance, voterCount: 99 }, { merge: true }),
    ));
  await it("member CANNOT write another member's stance doc", () =>
    assertFails(
      setDoc(doc(member, p.liveVoter(PRIV, ADMIN)), stance, { merge: true }),
    ));
  await it("outsider CANNOT write a stance in a private club", () =>
    assertFails(
      setDoc(doc(outsider, p.liveVoter(PRIV, OUTSIDER)), stance, {
        merge: true,
      }),
    ));
  // Public clubs are readable by anyone but writable only by members — a
  // throwaway login must not be able to vote in every public club.
  await it("outsider CANNOT write a stance in a public club", () =>
    assertFails(
      setDoc(doc(outsider, p.liveVoter(PUB, OUTSIDER)), stance, {
        merge: true,
      }),
    ));
  await it("member CANNOT delete their live stance doc", () =>
    assertFails(deleteDoc(doc(member, p.liveVoter(PRIV, MEMBER)))));

  console.log("\nUser data isolation");
  await it("member CAN read their own match doc", () =>
    assertSucceeds(getDoc(doc(member, p.userMatch(MEMBER, PUB)))));
  await it("outsider CANNOT read another user's match doc", () =>
    assertFails(getDoc(doc(outsider, p.userMatch(MEMBER, PUB)))));
  await it("outsider CANNOT read another user's profile", () =>
    assertFails(getDoc(doc(outsider, `users/${MEMBER}`))));

  console.log("\nRole docs are never client-writable");
  await it("outsider CANNOT write themselves into admins", () =>
    assertFails(
      setDoc(doc(outsider, `groupUsers/${PUB}/admins/${OUTSIDER}`), {
        role: "admin",
      }),
    ));
  await it("outsider CANNOT write themselves into members", () =>
    assertFails(
      setDoc(doc(outsider, `groupUsers/${PUB}/members/${OUTSIDER}`), {
        role: "member",
      }),
    ));
  await it("member CAN read their own role doc", () =>
    assertSucceeds(getDoc(doc(member, `groupUsers/${PUB}/members/${MEMBER}`))));
  await it("outsider CANNOT read someone else's role doc", () =>
    assertFails(getDoc(doc(outsider, `groupUsers/${PRIV}/members/${MEMBER}`))));

  // An invite code is a bearer token: anyone who can read groupInvites can join
  // every group they can enumerate. Only the owner of the target group may.
  console.log("\nInvites");
  await it("owner CAN read their group's invite", () =>
    assertSucceeds(getDoc(doc(owner, `groupInvites/${CODE}`))));
  await it("member of the group CANNOT read its invite", () =>
    assertFails(getDoc(doc(member, `groupInvites/${CODE}`))));
  await it("admin of the group CANNOT read its invite", () =>
    assertFails(getDoc(doc(admin, `groupInvites/${CODE}`))));
  await it("outsider CANNOT read an invite", () =>
    assertFails(getDoc(doc(outsider, `groupInvites/${CODE}`))));
  await it("anonymous CANNOT read an invite", () =>
    assertFails(getDoc(doc(anon, `groupInvites/${CODE}`))));

  // Deactivation is a direct client write from GroupInviteGenerator, so the
  // update branch has to stay open to the owner and shut to everyone else.
  await it("owner CAN deactivate their invite", () =>
    assertSucceeds(
      setDoc(doc(owner, `groupInvites/${CODE}`), { active: false }, { merge: true }),
    ));
  await it("member CANNOT deactivate an invite", () =>
    assertFails(
      setDoc(doc(member, `groupInvites/${CODE}`), { active: false }, { merge: true }),
    ));
  await it("outsider CANNOT forge an invite for a group they don't own", () =>
    assertFails(
      setDoc(doc(outsider, "groupInvites/FORGED"), {
        groupId: PRIV,
        role: "admin",
        active: true,
      }),
    ));

  await it("owner CAN read who redeemed their invite", () =>
    assertSucceeds(
      getDoc(doc(owner, `groupInvites/${CODE}/redemptions/${MEMBER}`)),
    ));
  await it("member CANNOT read redemption records", () =>
    assertFails(
      getDoc(doc(member, `groupInvites/${CODE}/redemptions/${MEMBER}`)),
    ));
  await it("owner CANNOT write a redemption record (Admin SDK only)", () =>
    assertFails(
      setDoc(doc(owner, `groupInvites/${CODE}/redemptions/${OUTSIDER}`), {
        uid: OUTSIDER,
        groupId: PRIV,
      }),
    ));

  // Reading or resetting these would defeat the join rate limit.
  await it("user CANNOT read their own invite attempt counter", () =>
    assertFails(getDoc(doc(outsider, `inviteAttempts/${OUTSIDER}`))));
  await it("user CANNOT reset their own invite attempt counter", () =>
    assertFails(setDoc(doc(outsider, `inviteAttempts/${OUTSIDER}`), { count: 0 })));

  // Fan XP is authoritative and server-computed. The whole reason it lives in
  // top-level collections rather than under users/** is that users/** is
  // fully self-writable — so the one thing these rules must guarantee is that
  // a signed-in user cannot write their own score.
  console.log("\nGamification");
  await it("anyone CAN read a leaderboard row", () =>
    assertSucceeds(
      getDoc(doc(outsider, `userSeasonProgress/2026_${PUB}_${MEMBER}`)),
    ));
  await it("anyone CAN read a user's progress", () =>
    assertSucceeds(getDoc(doc(outsider, `userProgress/${MEMBER}`))));

  await it("user CANNOT write their OWN progress doc", () =>
    assertFails(
      setDoc(doc(member, `userProgress/${MEMBER}`), { totalXp: 999999 }),
    ));
  await it("user CANNOT write their OWN leaderboard row", () =>
    assertFails(
      setDoc(doc(member, `userSeasonProgress/2026_${PUB}_${MEMBER}`), {
        uid: MEMBER,
        xp: 999999,
      }),
    ));
  await it("user CANNOT write someone else's leaderboard row", () =>
    assertFails(
      setDoc(doc(member, `userSeasonProgress/2026_${PUB}_${OUTSIDER}`), {
        uid: OUTSIDER,
        xp: 0,
      }),
    ));
  await it("user CANNOT delete their leaderboard row to reset it", () =>
    assertFails(
      deleteDoc(doc(member, `userSeasonProgress/2026_${PUB}_${MEMBER}`)),
    ));

  // The participation record the XP engine reads stays self-writable — that is
  // by design (it is also the dedupe ledger the rating rules get()), and the
  // per-match XP caps are what bound the damage.
  await it("user CAN still write their own match participation doc", () =>
    assertSucceeds(
      setDoc(
        doc(member, `users/${MEMBER}/groups/${PUB}/seasons/2026/matches/m1`),
        { moodTaps: 3 },
        { merge: true },
      ),
    ));

  console.log("\nTransfer polls");
  const vote = (db, gid, pid, uid, value, extra = {}) =>
    setDoc(doc(db, `groups/${gid}/polls/${pid}/votes/${uid}`), { value, updatedAt: serverTimestamp(), ...extra });
  await it("anyone CAN read a public club's poll", () =>
    assertSucceeds(getDoc(doc(anon, `groups/${PUB}/polls/rate1`))));
  await it("outsider CANNOT read a private club's poll", () =>
    assertFails(getDoc(doc(outsider, `groups/${PRIV}/polls/priv1`))));
  await it("member CANNOT write poll totals", () =>
    assertFails(setDoc(doc(member, `groups/${PUB}/polls/rate1`), { totalVotes: 999 }, { merge: true })));
  await it("member CAN rate a signing 1-10", () => assertSucceeds(vote(member, PUB, "rate1", MEMBER, 8)));
  await it("member CAN change their rating", () => assertSucceeds(vote(member, PUB, "rate1", MEMBER, 6)));
  await it("member CANNOT rate 11", () => assertFails(vote(member, PUB, "rate1", MEMBER, 11)));
  await it("member CANNOT rate 7.5", () => assertFails(vote(member, PUB, "rate1", MEMBER, 7.5)));
  await it("member CANNOT give a choice on a rate poll", () => assertFails(vote(member, PUB, "rate1", MEMBER, "yes")));
  await it("member CAN vote maybe on a sign poll", () => assertSucceeds(vote(member, PUB, "sign1", MEMBER, "maybe")));
  await it("member CANNOT add extra fields to a vote", () => assertFails(vote(member, PUB, "sign1", MEMBER, "yes", { weight: 100 })));
  await it("member CANNOT vote as someone else", () => assertFails(vote(member, PUB, "sign1", OUTSIDER, "yes")));
  await it("member CANNOT vote on an expired poll", () => assertFails(vote(member, PUB, "expired", MEMBER, "yes")));
  await it("member CANNOT vote on a closed poll", () => assertFails(vote(member, PUB, "shut", MEMBER, "yes")));
  await it("member CANNOT vote on a poll that doesn't exist", () => assertFails(vote(member, PUB, "nope", MEMBER, "yes")));
  await it("outsider CANNOT vote in a public club they haven't joined", () => assertFails(vote(outsider, PUB, "sign1", OUTSIDER, "yes")));
  await it("private-club admin CAN vote", () => assertSucceeds(vote(admin, PRIV, "priv1", ADMIN, "no")));
  await it("member CANNOT delete their vote", () =>
    assertFails(deleteDoc(doc(member, `groups/${PUB}/polls/sign1/votes/${MEMBER}`))));
  await it("member CAN read their own vote", () =>
    assertSucceeds(getDoc(doc(member, `groups/${PUB}/polls/sign1/votes/${MEMBER}`))));
  await it("member CANNOT read another fan's vote", () =>
    assertFails(getDoc(doc(member, `groups/${PRIV}/polls/priv1/votes/${ADMIN}`))));

  console.log("\nSeason predictions");
  const pick = (db, season, uid, data) =>
    setDoc(doc(db, `groups/${PUB}/seasons/${season}/seasonPicks/${uid}`), { ...data, updatedAt: serverTimestamp() }, { merge: true });
  await it("member CAN make season picks", () =>
    assertSucceeds(pick(member, YEAR, MEMBER, { position: 3, topScorer: "p1", playerOfSeason: "p2" })));
  await it("member CAN change a pick before the lock", () =>
    assertSucceeds(pick(member, YEAR, MEMBER, { position: 2 })));
  await it("member CANNOT pick position 21", () => assertFails(pick(member, YEAR, MEMBER, { position: 21 })));
  await it("member CANNOT add other fields", () => assertFails(pick(member, YEAR, MEMBER, { position: 2, weight: 9 })));
  await it("member CANNOT pick for another season", () => assertFails(pick(member, "2025", MEMBER, { position: 2 })));
  await it("member CANNOT pick as someone else", () => assertFails(pick(member, YEAR, OUTSIDER, { position: 2 })));
  await it("outsider CANNOT pick in a club they haven't joined", () => assertFails(pick(outsider, YEAR, OUTSIDER, { position: 2 })));
  await it("member CANNOT write the crowd totals", () =>
    assertFails(setDoc(doc(member, `groups/${PUB}/seasons/${YEAR}/seasonPicksTotals/current`), { total: 99 })));
  await it("member CANNOT write the result", () =>
    assertFails(setDoc(doc(member, `groups/${PUB}/seasons/${YEAR}/seasonPicksResult/current`), { position: 1 })));
  await it("anyone CAN read the crowd totals", () =>
    assertSucceeds(getDoc(doc(anon, `groups/${PUB}/seasons/${YEAR}/seasonPicksTotals/current`))));
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), "config/season"), { current: YEAR, seasonPicksLockAt: Timestamp.fromMillis(Date.now() - 1000) });
  });
  await it("member CANNOT change picks after the lock", () => assertFails(pick(member, YEAR, MEMBER, { position: 1 })));

  console.log("\nMates leagues");
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "mateLeagues/L1"), { name: "Lads", ownerId: MEMBER, code: "AB3K9Q", memberCount: 1 });
    await setDoc(doc(db, `mateLeagues/L1/members/${MEMBER}`), { uid: MEMBER });
    await setDoc(doc(db, "mateLeagueCodes/AB3K9Q"), { leagueId: "L1" });
  });
  await it("member CAN read their league", () => assertSucceeds(getDoc(doc(member, "mateLeagues/L1"))));
  await it("member CAN read its members", () => assertSucceeds(getDoc(doc(member, `mateLeagues/L1/members/${MEMBER}`))));
  await it("outsider CANNOT read the league", () => assertFails(getDoc(doc(outsider, "mateLeagues/L1"))));
  await it("member CANNOT rename the league directly", () =>
    assertFails(setDoc(doc(member, "mateLeagues/L1"), { name: "Mine" }, { merge: true })));
  await it("outsider CANNOT add themselves", () =>
    assertFails(setDoc(doc(outsider, `mateLeagues/L1/members/${OUTSIDER}`), { uid: OUTSIDER })));
  await it("nobody CAN read join codes", () => assertFails(getDoc(doc(member, "mateLeagueCodes/AB3K9Q"))));

  console.log("\nLive match summary");
  const pulse = (g) => `groups/${g}/seasons/${YEAR}/matchPulse/${MATCH}`;
  const queue = `voteQueue/${PRIV}__${YEAR}__${MATCH}`;
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    for (const g of [PUB, PRIV]) await setDoc(doc(ctx.firestore(), pulse(g)), { publishedAt: 1 });
    await setDoc(doc(ctx.firestore(), `${queue}/voteBuckets/0`), { d: {} });
  });
  await it("member CAN follow their private club's live summary", () =>
    assertSucceeds(getDoc(doc(member, pulse(PRIV)))));
  await it("outsider CANNOT read a private club's live summary", () =>
    assertFails(getDoc(doc(outsider, pulse(PRIV)))));
  await it("member CANNOT write the live summary", () =>
    assertFails(setDoc(doc(member, pulse(PRIV)), { publishedAt: 2 })));
  await it("nobody touches the queued votes", async () => {
    await assertFails(getDoc(doc(member, `${queue}/voteBuckets/0`)));
    await assertFails(setDoc(doc(member, `${queue}/voteBuckets/0`), { d: { live: {} } }));
  });

  console.log("\nPrivate club plans");
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, `groupUsers/${PRIV}/owners/${OWNER}`), { uid: OWNER, role: "owner" });
    await setDoc(doc(db, `groups/${PRIV}`), { plan: "free", planStatus: "free", memberLimit: 30 }, { merge: true });
    await setDoc(doc(db, `groupBilling/${PRIV}`), { customerId: "cus_1" });
  });
  await it("owner CAN rename their club", () =>
    assertSucceeds(setDoc(doc(owner, `groups/${PRIV}`), { name: "Renamed FC" }, { merge: true })));
  await it("owner CANNOT give their club Pro", () =>
    assertFails(setDoc(doc(owner, `groups/${PRIV}`), { plan: "pro", planStatus: "active" }, { merge: true })));
  await it("owner CANNOT change how their plan is billed", () =>
    assertFails(setDoc(doc(owner, `groups/${PRIV}`), { planInterval: "season" }, { merge: true })));
  await it("owner CANNOT raise the member limit", () =>
    assertFails(setDoc(doc(owner, `groups/${PRIV}`), { memberLimit: 5000 }, { merge: true })));
  await it("owner CANNOT delete their club", () =>
    assertFails(deleteDoc(doc(owner, `groups/${PRIV}`))));
  await it("nobody creates a club from the client", () =>
    assertFails(setDoc(doc(owner, "groups/new_club"), { name: "Mine", visibility: "private" })));
  await it("admin CANNOT edit the club doc", () =>
    assertFails(setDoc(doc(admin, `groups/${PRIV}`), { name: "Hijack" }, { merge: true })));
  await it("owner CANNOT read billing ids", () =>
    assertFails(getDoc(doc(owner, `groupBilling/${PRIV}`))));
  await it("nobody reads Stripe events or slug reservations", async () => {
    await assertFails(getDoc(doc(owner, "stripeEvents/evt_1")));
    await assertFails(setDoc(doc(owner, "groupSlugs/taken"), { groupId: "x" }));
  });

  console.log("\nCatch-all");
  await it("member CANNOT read contact_messages", () =>
    assertFails(getDoc(doc(member, "contact_messages/anything"))));
  await it("member CANNOT read legacy groupInviteLinks", () =>
    assertFails(getDoc(doc(member, "groupInviteLinks/anything"))));

  await testEnv.cleanup();

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

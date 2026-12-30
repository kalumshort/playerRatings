/**
 * What one fan costs over a busy match: runs the real vote handlers against the
 * Firestore emulator and counts every read and write.
 *
 *   firebase emulators:exec --only firestore --project sim-test "node scripts/simulateMatch.js"
 *
 * Each simulated fan does what the pricing calls the worst case: every
 * prediction, 41 live taps, a rating for every player and a MOTM vote. The
 * clock is simulated too, so publishes happen as often as they would in a real
 * match. Checks the totals are exact at the end.
 */
if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("Emulator only.");
const fs = require("node:fs");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore, WriteBatch, Transaction, Query, Firestore } = require("firebase-admin/firestore");

const FANS = Number(process.env.FANS) || 60;
const MATCH_MS = 150 * 60 * 1000;
initializeApp({ projectId: "sim-test" });
const db = getFirestore();
const { applyPredictionDelta, cachedGroupRole } = require("../gamification/predictionStore");
const { applyLiveWrite, applyRatingWrite, verifiedMatchDoc } = require("../gamification/liveStore");
const { computeMatchXp } = require("../gamification/computeMatchXp");
const { applyXpDelta } = require("../gamification/progressStore");
const { createScheduler, runPublishTask, publishMatch } = require("../gamification/voteQueue");

const ops = { reads: 0, writes: 0 };
const patch = (proto, name, count) => {
  const real = proto[name];
  proto[name] = function(...args) {
    const out = real.apply(this, args);
    if (out && typeof out.then === "function") return out.then((v) => (count(args, v), v));
    count(args, out);
    return out;
  };
};
for (const w of ["set", "update", "delete", "create"]) patch(WriteBatch.prototype, w, () => (ops.writes += 1));
// Single gets go through getAll in the SDK, so counting there covers both.
patch(Firestore.prototype, "getAll", (args, v) => (ops.reads += v.length));
patch(Query.prototype, "get", (args, v) => (ops.reads += Math.max(1, v.size ?? 1)));
patch(Transaction.prototype, "get", (args, v) => (ops.reads += Math.max(1, v.size ?? 1)));
patch(Transaction.prototype, "getAll", (args, v) => (ops.reads += v.length));

const G = { groupId: "sim", season: "2026", matchId: "m1" };
const base = "groups/sim/seasons/2026";
const MOODS = ["excited", "happy", "hopeful", "nervous", "sad", "angry"];
const pick = (list, n) => list[n % list.length];

(async () => {
  // Calibrate the counters against known operations.
  const probe = db.doc("probe/a");
  await probe.set({ a: 1 });
  await probe.get();
  await db.runTransaction(async (tx) => {
    await tx.get(probe);
    tx.set(probe, { a: 2 });
  });
  await db.collection("probe").get();
  if (ops.reads !== 3 || ops.writes !== 2) throw new Error(`counters off: ${JSON.stringify(ops)}`);

  await db.doc("fixtures/2026/fixtures/m1").set({ timestamp: 1798800000, fixture: { status: { elapsed: 60 } } });
  await Promise.all(Array.from({ length: FANS }, (_, i) => db.doc(`groupUsers/sim/members/f${i}`).set({ uid: `f${i}` })));

  let t = 1.8e12;
  const tasks = [];
  let publishes = 0;
  const now = () => t;
  const isMember = cachedGroupRole();
  const schedule = createScheduler({ db, logger: console, now, enqueue: async (k, at) => void tasks.push(at) });
  const runDue = async () => {
    while (tasks.length && tasks[0] <= t) {
      tasks.shift();
      publishes += 1;
      await runPublishTask({ db, now, ...G });
    }
  };

  // Every action of every fan, spread over the match, in time order.
  const plan = [];
  for (let f = 0; f < FANS; f += 1) {
    const acts = ["result", "score", "watch", "xi"].map((a) => [a, 0.02 + 0.2 * ((f * 7 % 100) / 100)]);
    for (let i = 0; i < 30; i += 1) acts.push([`mood${i}`, 0.25 + 0.55 * (i / 30)]);
    for (let i = 0; i < 8; i += 1) acts.push([`stance${i}`, 0.3 + 0.5 * (i / 8)]);
    for (let i = 0; i < 3; i += 1) acts.push([`react${i}`, 0.35 + 0.4 * (i / 3)]);
    for (let i = 0; i < 14; i += 1) acts.push([`rate${i}`, 0.85 + 0.01 * i]);
    acts.push(["motm", 0.995]);
    acts.forEach(([a, at]) => plan.push({ f, a, at: at * MATCH_MS + (f * 977 % 15000) }));
  }
  plan.sort((x, y) => x.at - y.at);

  const setup = { ...ops };
  const docs = {};
  let triggers = 0;
  const xpOf = async (key, doc) => computeMatchXp(await verifiedMatchDoc(db, key, doc)).xp;
  // As exports.onUserMatchWrite in index.js.
  const userWrite = async (uid, change) => {
    const key = `${uid}/match`;
    const before = docs[key] ?? null;
    const after = { ...before, ...change, players: { ...before?.players, ...change.players } };
    docs[key] = after;
    await db.doc(`users/${uid}/groups/sim/seasons/2026/matches/m1`).set(after);
    triggers += 1;
    const args = { db, uid, ...G, before, after, schedule, isMember };
    await applyPredictionDelta(args);
    await applyRatingWrite(args);
    const k = { uid, ...G };
    const [a, b] = [await xpOf(k, before), await xpOf(k, after)];
    if (b !== a) await applyXpDelta({ db, uid, groupId: "sim", season: "2026", xpDelta: b - a, nowParticipating: a === 0 && b > 0 });
  };
  const LIVE = {
    moods: ["fixtureMoods", "fans", "moodTaps"],
    live: ["livePlayerStats", "voters", "liveVotes"],
    reactions: ["eventsReactions", "fans", "reactions"],
  };
  const liveWrite = async (uid, kind, field, entry) => {
    const [collection, sub, marker] = LIVE[kind];
    const key = `${uid}/${kind}`;
    const before = docs[key] ?? null;
    const after = { [field]: { ...before?.[field], ...entry } };
    docs[key] = after;
    ops.reads += 1; // the membership check in firestore.rules
    await db.doc(`${base}/${collection}/m1/${sub}/${uid}`).set(after);
    triggers += 1;
    await applyLiveWrite({ db, kind, uid, ...G, before, after, schedule, isMember });
    const claimed = Number(docs[`${uid}/match`]?.[marker]) || 0;
    if (claimed < 5) await userWrite(uid, { [marker]: claimed + 1 });
  };

  const act = async ({ f, a }) => {
    const uid = `f${f}`;
    const n = Number(/\d+$/.exec(a)?.[0]);
    if (a === "result") return userWrite(uid, { result: "home" });
    if (a === "score") return userWrite(uid, { ScorePrediction: "2-1" });
    if (a === "watch") return userWrite(uid, { preMatchMotm: "p1" });
    if (a === "xi") return userWrite(uid, { teamSubmitted: true, formation: "4-3-3", chosenTeam: Object.fromEntries(Array.from({ length: 11 }, (_, i) => [String(i + 1), `p${i}`])) });
    if (a.startsWith("mood")) return liveWrite(uid, "moods", "taps", { [n * 3]: pick(MOODS, f + n) });
    if (a.startsWith("stance")) return liveWrite(uid, "live", "stances", { [`p${n}`]: { mood: f % 2 ? "hot" : "cold", moodMinute: n * 10 } });
    if (a.startsWith("react")) return liveWrite(uid, "reactions", "reactions", { [`${n + 1}_Goal_p${n}`]: "🔥" });
    if (a.startsWith("rate")) return userWrite(uid, { players: { [`p${n}`]: 5 + (f % 5) } });
    return userWrite(uid, { motmVote: "p1", ratingsSubmitted: true });
  };

  const started = Date.now();
  const start = t;
  // Actions in the same five seconds run together, as separate triggers would.
  for (let i = 0; i < plan.length;) {
    const slot = Math.floor(plan[i].at / 5000);
    const together = new Map();
    for (; i < plan.length && Math.floor(plan[i].at / 5000) === slot; i += 1) {
      together.set(plan[i].f, [...(together.get(plan[i].f) ?? []), plan[i]]);
    }
    t = start + slot * 5000;
    await runDue();
    await Promise.all([...together.values()].map(async (acts) => {
      for (const one of acts) await act(one);
    }));
  }
  t += 60000;
  await runDue();
  const used = { reads: ops.reads - setup.reads, writes: ops.writes - setup.writes };
  await publishMatch({ db, ...G });

  const get = async (path) => (await db.doc(`${base}/${path}`).get()).data();
  const total = (doc) => Object.values(doc).reduce((n, c) => n + Object.values(c).reduce((x, y) => x + y, 0), 0);
  const [moods, reactions, ratings, predictions, live] = await Promise.all(
    ["fixtureMoods/m1", "eventsReactions/m1", "playerRatings/m1", "predictions/m1", "livePlayerStats/m1"].map(get));
  const exact = total(moods) === FANS * 30 && total(reactions) === FANS * 3 &&
    ratings.motmTotalVotes === FANS && Object.values(ratings.players).every((p) => p.totalSubmits === FANS) &&
    predictions.result.home === FANS && live.voterCount === FANS;
  const out = {
    fans: FANS, actions: plan.length / FANS, exact, publishes,
    perFan: { reads: +(used.reads / FANS).toFixed(1), writes: +(used.writes / FANS).toFixed(1), triggers: +(triggers / FANS).toFixed(1) },
    seconds: Math.round((Date.now() - started) / 1000),
  };
  console.log(JSON.stringify(out));
  if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(out));
  process.exit(exact ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

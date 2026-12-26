/**
 * Lifecycle email and push quiet hours. The pure cases always run; the
 * Firestore cases need the emulator.
 * Run with:  npm --prefix functions run test:email
 */
const assert = require("node:assert/strict");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const c = require("../email/content");
const { inQuietHours } = require("../notifications/quietHours");

const withEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
let db = null;
if (withEmulator) {
  initializeApp({ projectId: "email-test" });
  db = getFirestore();
}

let passed = 0;
let failed = 0;
const cases = [];
const test = (name, fn, { emulator = false } = {}) => cases.push([name, fn, emulator]);
const SECRET = "test-secret";

test("unsubscribe links are signed per fan and per kind", () => {
  const t = c.unsubscribeToken("u1", "weeklyRecap", SECRET);
  assert.equal(c.verifyUnsubscribe("u1", "weeklyRecap", t, SECRET), true);
  assert.equal(c.verifyUnsubscribe("u2", "weeklyRecap", t, SECRET), false);
  assert.equal(c.verifyUnsubscribe("u1", "streak", t, SECRET), false);
  assert.equal(c.verifyUnsubscribe("u1", "weeklyRecap", t, "other"), false);
  assert.equal(c.verifyUnsubscribe("u1", "weeklyRecap", "short", SECRET), false);
  assert.equal(c.verifyUnsubscribe("u1", "marketing", t, SECRET), false);
  assert.match(c.unsubscribeUrl("https://x/u", "u 1", "streak", SECRET), /^https:\/\/x\/u\?u=u%201&k=streak&t=[\w-]+$/);
});

test("only an explicit yes gets email", () => {
  assert.equal(c.wantsEmail({ email: "a@b.c", emailPrefs: { weeklyRecap: true } }, "weeklyRecap"), true);
  assert.equal(c.wantsEmail({ email: "a@b.c" }, "weeklyRecap"), false);
  assert.equal(c.wantsEmail({ email: "a@b.c", emailPrefs: { weeklyRecap: "yes" } }, "weeklyRecap"), false);
  assert.equal(c.wantsEmail({ emailPrefs: { weeklyRecap: true } }, "weeklyRecap"), false);
  assert.equal(c.wantsEmail({ email: "a@b.c", isActive: false, emailPrefs: { streak: true } }, "streak"), false);
});

test("email content is escaped and carries the unsubscribe link", () => {
  const mail = c.weeklyRecapEmail({
    clubName: "<Arsenal>", clubSlug: "arsenal",
    row: { weekXp: 40, weekMatches: 1, xp: 300, predictionPoints: 55, currentStreak: 3 },
    next: { id: "9", timestamp: 1800000000, teams: { home: { name: "Crystal Palace" }, away: { name: "Arsenal" } } },
    unsubscribe: "https://x/u?u=1&k=weeklyRecap&t=abc",
  });
  assert.equal(mail.subject, "Your week with <Arsenal>: +40 XP");
  assert.ok(mail.html.includes("&lt;Arsenal&gt;"));
  assert.ok(!mail.html.includes("<Arsenal>"));
  assert.ok(mail.html.includes("https://x/u?u=1&amp;k=weeklyRecap&amp;t=abc"));
  assert.ok(mail.text.includes("3-match streak"));
  assert.ok(mail.text.includes("https://11votes.com/arsenal/fixture/9"));
  const quiet = c.weeklyRecapEmail({ clubName: "Arsenal", clubSlug: "arsenal", row: {}, next: null, unsubscribe: "u" });
  assert.match(quiet.text, /sat last week out/);
});

test("quiet hours cross midnight in UK time", () => {
  const at = (iso) => new Date(iso);
  const q = { start: 22, end: 8 };
  assert.equal(inQuietHours(q, at("2027-01-10T23:30:00Z")), true); // 23:30 GMT
  assert.equal(inQuietHours(q, at("2027-01-10T07:59:00Z")), true);
  assert.equal(inQuietHours(q, at("2027-01-10T08:00:00Z")), false);
  assert.equal(inQuietHours(q, at("2027-07-10T21:30:00Z")), true); // 22:30 BST
  assert.equal(inQuietHours({ start: 13, end: 15 }, at("2027-01-10T14:00:00Z")), true);
  assert.equal(inQuietHours({ start: 13, end: 15 }, at("2027-01-10T15:00:00Z")), false);
  assert.equal(inQuietHours(null), false);
  assert.equal(inQuietHours({ start: 5, end: 5 }), false);
  assert.equal(inQuietHours({ start: "22", end: 8 }), false);
});

// ── Emulator ────────────────────────────────────────────────────────────────

const SEASON = "2026";
const NOW = new Date("2027-01-11T09:30:00Z"); // Monday, 09:30 UK
const nowS = Math.floor(NOW.getTime() / 1000);
let jobs;
let notify;

const seed = async () => {
  await db.doc("groups/42").set({ name: "Arsenal", slug: "arsenal", groupClubId: "42", groupType: "club" });
  await db.doc(`fixtures/${SEASON}/fixtures/f_today`).set({
    homeTeamId: 52, awayTeamId: 42, timestamp: nowS + 3 * 3600,
    teams: { home: { name: "Crystal Palace" }, away: { name: "Arsenal" } },
  });
  const users = {
    keen: { email: "keen@example.com", leagueTeams: { "premier-league": "42" }, emailPrefs: { weeklyRecap: true, streak: true } },
    called: { email: "called@example.com", leagueTeams: { "premier-league": "42" }, emailPrefs: { streak: true } },
    fresh: { email: "fresh@example.com", leagueTeams: { "premier-league": "42" }, emailPrefs: { streak: true } },
    silent: { email: "silent@example.com", leagueTeams: { "premier-league": "42" } },
  };
  for (const [uid, data] of Object.entries(users)) {
    await db.doc(`users/${uid}`).set(data);
    await db.doc(`userSeasonProgress/${SEASON}_42_${uid}`).set({
      uid, xp: 200, predictionPoints: 30, weekXp: 25, weekMatches: 1, currentStreak: uid === "fresh" ? 1 : 4,
    });
  }
  await db.doc(`users/called/groups/42/seasons/${SEASON}/matches/f_today`).set({ result: "away" });
};

const capture = () => {
  const sent = [];
  const send = async (m) => {
    sent.push(m);
    return { id: `email_${sent.length}` };
  };
  return { sent, send };
};
const ctx = (send) => ({ send, secret: SECRET, unsubscribeBase: "https://unsub.test/u", season: SEASON, now: NOW, logger: { warn() {} } });

test("the weekly recap goes to opted-in fans once", async () => {
  await seed();
  const { sent, send } = capture();
  const first = await jobs.runWeeklyRecap(db, ctx(send));
  assert.equal(first.sent, 1);
  assert.deepEqual(sent[0].to, ["keen@example.com"]);
  assert.match(sent[0].subject, /\+25 XP/);
  assert.match(sent[0].headers["List-Unsubscribe"], /^<https:\/\/unsub\.test\/u\?u=keen&k=weeklyRecap&t=/);
  assert.equal(sent[0].headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  assert.match(sent[0].text, /Next up: Crystal Palace v Arsenal/);
  const again = await jobs.runWeeklyRecap(db, ctx(send));
  assert.equal(again.sent, 0);
  assert.equal(sent.length, 1);
}, { emulator: true });

test("streak reminders skip fans who already called it or have no streak", async () => {
  const { sent, send } = capture();
  const res = await jobs.runStreakReminders(db, ctx(send));
  assert.deepEqual(sent.map((m) => m.to[0]), ["keen@example.com"]);
  assert.equal(res.skipped, 2);
  assert.match(sent[0].subject, /Keep your 4-match streak: Crystal Palace v Arsenal/);
}, { emulator: true });

test("a failed send is released and retried next run", async () => {
  await db.doc("users/fresh").update({ "emailPrefs.weeklyRecap": true });
  const broken = async () => {
    throw new Error("resend down");
  };
  const res = await jobs.runWeeklyRecap(db, ctx(broken));
  assert.equal(res.failed, 1);
  const { sent, send } = capture();
  await jobs.runWeeklyRecap(db, ctx(send));
  assert.deepEqual(sent.map((m) => m.to[0]), ["fresh@example.com"]);
}, { emulator: true });

test("unsubscribing turns just that kind off", async () => {
  await jobs.unsubscribe(db, "keen", "weeklyRecap");
  const prefs = (await db.doc("users/keen").get()).get("emailPrefs");
  assert.equal(prefs.weeklyRecap, false);
  assert.equal(prefs.streak, true);
  assert.equal(await jobs.unsubscribe(db, "nobody", "streak"), false);
}, { emulator: true });

test("push skips fans inside their quiet hours", async () => {
  await db.doc("users/night").set({ pushEnabled: true, pushQuietHours: { start: 22, end: 8 } });
  await db.doc("users/day").set({ pushEnabled: true });
  const late = new Date("2027-01-10T23:00:00Z");
  assert.deepEqual((await notify.optedIn(db, ["night", "day"], "lineups", late)).sort(), ["day"]);
  assert.deepEqual((await notify.optedIn(db, ["night", "day"], "lineups", NOW)).sort(), ["day", "night"]);
}, { emulator: true });

(async () => {
  if (withEmulator) {
    jobs = require("../email/emailJobs");
    notify = require("../notifications/notify");
  }
  for (const [name, fn, emulator] of cases) {
    if (emulator && !withEmulator) continue;
    try {
      await fn();
      passed += 1;
      console.log(`  ok  ${name}`);
    } catch (error) {
      failed += 1;
      console.log(`  FAIL ${name}\n       ${error.message}`);
    }
  }
  console.log(`\n${passed} passed, ${failed} failed${withEmulator ? "" : " (emulator cases skipped)"}`);
  process.exit(failed ? 1 : 0);
})();

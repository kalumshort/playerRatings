// Lifecycle emails: what they say, who may get them, and the signed
// unsubscribe link. Pure (crypto only), so it is unit-tested.
//
// Opt-in only (UK PECR): a fan gets an email kind only when
// users/{uid}.emailPrefs.<kind> is exactly true. The tickbox at sign-up and
// the switches in Settings write it. A missing pref is "no".
const crypto = require("crypto");

const SITE = "https://11votes.com";
const EMAIL_KINDS = ["weeklyRecap", "streak"];
const FROM = "11Votes <matchday@11votes.com>";
const MIN_STREAK = 2;

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;",
  })[c]);

// HMAC over uid and kind, so a link can only unsubscribe its own fan from its
// own kind, and nobody can forge one without the secret.
const unsubscribeToken = (uid, kind, secret) =>
  crypto.createHmac("sha256", secret).update(`${uid}:${kind}`).digest("base64url");

const verifyUnsubscribe = (uid, kind, token, secret) => {
  if (!uid || !EMAIL_KINDS.includes(kind) || typeof token !== "string") return false;
  const expected = Buffer.from(unsubscribeToken(uid, kind, secret));
  const given = Buffer.from(token);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
};

const unsubscribeUrl = (base, uid, kind, secret) =>
  `${base}?u=${encodeURIComponent(uid)}&k=${kind}&t=${unsubscribeToken(uid, kind, secret)}`;

// Everyone who opted in to `kind` and has an address to send to.
const wantsEmail = (user, kind) =>
  Boolean(user?.email) && user?.emailPrefs?.[kind] === true && user?.isActive !== false;

// Fixture timestamps are seconds on the fixture doc; tolerate millis.
const kickoffMs = (fixture) => {
  const t = Number(fixture?.timestamp ?? fixture?.fixture?.timestamp ?? 0);
  return t > 1e12 ? t : t * 1000;
};

const londonTime = (ms) =>
  new Date(ms).toLocaleString("en-GB", {
    timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short",
    hour: "2-digit", minute: "2-digit",
  });

const londonDate = (ms) =>
  new Date(ms).toLocaleDateString("en-CA", { timeZone: "Europe/London" });

const fixtureName = (f) =>
  `${f?.teams?.home?.name || "Home"} v ${f?.teams?.away?.name || "Away"}`;

// Shared shell: plain, dark-on-light for email clients, one button.
const layout = ({ preheader, heading, paragraphs, cta, unsubscribe, why }) => {
  const html = `<!doctype html><html lang="en-GB"><body style="margin:0;background:#ECECF0;font-family:Arial,Helvetica,sans-serif;color:#18181B">
<span style="display:none;max-height:0;overflow:hidden">${esc(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#FFFFFF;border-radius:12px;border:1px solid rgba(0,0,0,0.12)">
<tr><td style="padding:28px 28px 8px;font-size:12px;font-weight:700;letter-spacing:4px;color:#4A7FB5">11VOTES</td></tr>
<tr><td style="padding:0 28px;font-size:22px;font-weight:800;line-height:1.3">${esc(heading)}</td></tr>
${paragraphs.map((p) => `<tr><td style="padding:12px 28px 0;font-size:16px;line-height:1.6;color:#3F3F46">${esc(p)}</td></tr>`).join("")}
<tr><td style="padding:24px 28px 28px"><a href="${esc(cta.href)}" style="display:inline-block;background:#93BFEC;color:#09090B;text-decoration:none;font-weight:800;padding:12px 20px;border-radius:8px">${esc(cta.label)}</a></td></tr>
</table>
<p style="max-width:520px;font-size:12px;line-height:1.6;color:#62626B;margin:16px auto 0">${esc(why)} <a href="${esc(unsubscribe)}" style="color:#62626B">Unsubscribe</a> or change your emails in Settings.</p>
</td></tr></table></body></html>`;
  const text = [heading, "", ...paragraphs, "", `${cta.label}: ${cta.href}`, "", why, `Unsubscribe: ${unsubscribe}`].join("\n");
  return { html, text };
};

// Monday's recap. `row` is the fan's userSeasonProgress row for their club hub.
const weeklyRecapEmail = ({ clubName, clubSlug, row, next, unsubscribe }) => {
  const xp = Number(row?.weekXp || 0);
  const matches = Number(row?.weekMatches || 0);
  const streak = Number(row?.currentStreak || 0);
  const points = Number(row?.predictionPoints || 0);
  const paragraphs = [];
  if (matches > 0) {
    paragraphs.push(
      `Last week you played ${matches} ${matches === 1 ? "match" : "matches"} with ${clubName} fans and earned ${xp} XP.`,
    );
  } else {
    paragraphs.push(`You sat last week out. ${clubName} fans kept voting without you.`);
  }
  paragraphs.push(
    `Season so far: ${Number(row?.xp || 0)} XP and ${points} Prediction ${points === 1 ? "Point" : "Points"}` +
      (streak >= MIN_STREAK ? `, on a ${streak}-match streak.` : "."),
  );
  if (next) paragraphs.push(`Next up: ${fixtureName(next)}, ${londonTime(kickoffMs(next))}. Predictions close at kick-off.`);
  const link = next ? `${SITE}/${clubSlug}/fixture/${next.id}` : `${SITE}/${clubSlug}`;
  return {
    subject: matches > 0 ? `Your week with ${clubName}: +${xp} XP` : `${clubName}: your week on 11Votes`,
    ...layout({
      preheader: next ? `Next up: ${fixtureName(next)}` : "Your week on 11Votes",
      heading: matches > 0 ? `+${xp} XP last week` : "Your week on 11Votes",
      paragraphs,
      cta: { label: next ? "Make your call" : "Open your club", href: link },
      unsubscribe,
      why: "You're getting this because you asked for a weekly recap.",
    }),
  };
};

// Morning-of reminder for a fan whose streak is alive and who hasn't called today's match.
const streakEmail = ({ clubSlug, streak, fixture, unsubscribe }) => {
  const name = fixtureName(fixture);
  return {
    subject: `Keep your ${streak}-match streak: ${name}`,
    ...layout({
      preheader: `Kick-off ${londonTime(kickoffMs(fixture))}`,
      heading: `Your ${streak}-match streak is on the line`,
      paragraphs: [
        `${name} kicks off ${londonTime(kickoffMs(fixture))}. Call the result, the score or the player to watch before then to keep it going.`,
      ],
      cta: { label: "Make your call", href: `${SITE}/${clubSlug}/fixture/${fixture.id}` },
      unsubscribe,
      why: "You're getting this because you asked for streak reminders.",
    }),
  };
};

module.exports = {
  EMAIL_KINDS,
  FROM,
  MIN_STREAK,
  esc,
  unsubscribeToken,
  verifyUnsubscribe,
  unsubscribeUrl,
  wantsEmail,
  kickoffMs,
  londonDate,
  fixtureName,
  weeklyRecapEmail,
  streakEmail,
};

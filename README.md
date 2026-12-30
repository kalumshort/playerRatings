# 11Votes

Fan consensus for Premier League clubs, at [11votes.com](https://11votes.com). Fans predict the result,
pick the XI they'd start, react live, then rate every player. The app turns those votes into one
matchday verdict per club and shows each fan how close they were.

## Stack

| Part | What |
| --- | --- |
| Web | Next.js 16 (App Router, Turbopack), React 19, MUI 7, Redux Toolkit, TypeScript (strict) |
| Data | Firestore. Clients write their own docs; totals are computed on the server |
| Backend | Cloud Functions v2, Node 22 (`functions/`, CommonJS) |
| Hosting | Firebase App Hosting, backend `backend-11votes`, project `player-ratings-ef06c` |
| Match data | API-Football, ingested by scheduled functions |
| Payments | Stripe Checkout, customer portal and webhook (private club plans) |
| Email | Resend (opt-in weekly recap and streak reminders) |
| Push | Firebase Cloud Messaging web push, through a PWA |

`src/` and `functions/` are separate packages and cannot import each other. Where both need the
same rules (XP, prediction points, club plans), there's a mirror in each, checked by
`npm run test:mirrors`.

## Layout

```
src/app/                 Routes. [clubSlug]/... are the club hubs; most pages render on the server
src/components/client/   Client components
src/components/seo/      Server-rendered blocks (fan verdict, season tables, profiles)
src/lib/                 Logic. Pure modules (no "@/" imports) are tested directly with Node
functions/index.js       Every Cloud Function export (callables, schedules, triggers, webhooks)
functions/gamification/  XP, prediction points, nightly reconcile, referrals
functions/notifications/ Matchday push fan-out, quiet hours
functions/clubs/         Private clubs, plans and Stripe billing
functions/email/         Lifecycle email content and jobs
functions/ops/           Live poller health alerts
firestore.rules          Security rules (catch-all deny at the end)
test/                    Web tests and the rules test suite
functions/test/          Functions tests (pure, plus Firestore emulator cases)
```

## Running locally

Needs Node 22, plus Java 21 and the Firebase CLI (`npm i -g firebase-tools`) for the emulator tests.

```bash
npm install
npm install --prefix functions
npm run dev            # http://localhost:3000
```

Create `.env.local` (git-ignored) with:

- `NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID`,
  `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET`, `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`,
  `NEXT_PUBLIC_FIREBASE_APP_ID`, `NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID`, `NEXT_PUBLIC_FIREBASE_DATABASE_URL`
- `NEXT_PUBLIC_FIREBASE_VAPID_KEY` for web push
- `ADMIN_PROJECT_ID`, `ADMIN_CLIENT_EMAIL`, `ADMIN_PRIVATE_KEY`: a service account for the Admin SDK
- `SITE_ADMIN_UIDS`: comma-separated uids allowed onto `/admin`

`functions/.env` holds non-secret function config (for example `ADMIN_UIDS`, who may call admin
callables and who gets poller alerts).

## Secrets

Function secrets live in Secret Manager, never in the repo:
`FOOTBALL_API_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `RESEND_API_KEY`,
`EMAIL_UNSUB_SECRET`, `GMAIL_APP_PASSWORD`.

```bash
npx firebase functions:secrets:set STRIPE_SECRET_KEY --project player-ratings-ef06c
```

A function binds to a secret's version when it deploys, so redeploy the functions that use a
secret after changing it. The CLI refuses to deploy any function while a declared secret is missing.

## Tests

| Command | Covers |
| --- | --- |
| `npm run test:mirrors` | `src/` and `functions/` scoring rules agree |
| `npm run test:activation` | Guest picks and ratings, referral refs, sign-in helpers |
| `npm run test:awards` | Player of the Month, badges |
| `npm run test:derby` | Both-sides match page, embed widget |
| `npm run test:seo`, `test:loops`, `test:polish`, `test:integrity`, `test:calendar`, `test:table`, `test:mates`, `test:clubhome`, `test:clubplans` | The rest of the pure web logic |
| `npm run test:rules` | Firestore security rules, in the emulator |
| `npm --prefix functions test` | Functions: pure suites, then reconcile, notifications, catalogue and standings in the emulator |
| `npm --prefix functions run test:votes`, `test:live` | Vote queue and live totals (emulator) |
| `npm --prefix functions run test:clubs`, `test:email`, `test:referrals`, `test:poller` | Billing, email, referrals, poller alerts (emulator) |

CI (`.github/workflows/ci.yml`) runs the web tests and a production build, and in a second job the
functions lint, the functions tests and the rules tests against the emulator.

## Deploying

- **Web:** a push to `master` builds and rolls out on App Hosting. To roll out a specific commit:
  `npx firebase apphosting:rollouts:create backend-11votes --git-commit <sha> --force --project player-ratings-ef06c`
- **Functions:** deploy by name, for example
  `npx firebase deploy --only functions:createUserDoc,functions:reconcileGamification --project player-ratings-ef06c`.
  If discovery times out, set `FUNCTIONS_DISCOVERY_TIMEOUT=60`.
- **Rules:** `npx firebase deploy --only firestore:rules --project player-ratings-ef06c`. A 409 is
  transient; retry.

Callables, schedules and webhooks run in `us-central1`; Firestore triggers in `europe-west1`.

## Things worth knowing

- **Totals are server-side.** Prediction splits, ratings, MOTM and live counters are rebuilt from
  fans' own docs by triggers and the nightly reconcile; clients can't write aggregates.
- **Live totals are published, not streamed.** A vote waits in `voteQueue` and `publishMatchTotals`
  adds each match's votes to its totals at most every 15 seconds; a vote in a quiet match shows at
  once. Match pages listen to one small doc, `matchPulse/{matchId}`, and only for members. The paid
  plans' prices depend on this: never listen to a doc that changes with every vote.
- **Plans.** Limits and prices are in `functions/clubs/plans.js` (mirrored in `src/lib/clubs/plans.ts`).
  Stripe prices are created on first use. Channel and Partner are sold by email: create the
  subscription in Stripe with metadata `groupId`, `plan` and, for Partner, `memberLimit`.
- **XP pays for taking part, never for being right.** Accuracy is its own ladder (prediction points).
- **Club hubs vs private clubs.** Hubs are `groups/{teamId}` with `groupType: "club"`. Private clubs
  have auto ids, `groupType: "private"` and a `plan`; only the Stripe webhook writes plan fields.
- **Minimum samples.** Splits and quotable numbers only show from 5 fans; awards need 5 raters per
  match. Below that the UI says so rather than showing a thin percentage.
- **Season rollover** is driven by the season config doc and `src/lib/config/season.ts`.
- **Live poller.** `scheduledLiveMatchUpdate` runs every minute; after 5 failed cycles in a row the
  admins in `ADMIN_UIDS` get a push (and another on recovery). State is in `ops/livePoller`.

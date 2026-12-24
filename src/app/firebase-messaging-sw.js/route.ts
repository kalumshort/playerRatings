import { SDK_VERSION } from "firebase/app";

/**
 * The service worker: receives push messages and shows them while 11Votes is
 * closed. Served from a route rather than public/ so it reads the same
 * NEXT_PUBLIC_ Firebase config as the app (all public values) instead of a
 * hand-copied duplicate that drifts.
 *
 * Deliberately does nothing else. No offline cache: a stale cached page on a
 * live matchday would be worse than a network error, and installability no
 * longer needs a fetch handler.
 *
 * Messages carry a `notification` payload with fcmOptions.link, so FCM shows
 * them and opens the fixture on tap without any code here.
 */
export const dynamic = "force-static";

export function GET() {
  const config = {
    apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
    authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
    storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
    appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
  };
  const base = `https://www.gstatic.com/firebasejs/${SDK_VERSION}`;

  const body = `importScripts("${base}/firebase-app-compat.js", "${base}/firebase-messaging-compat.js");
firebase.initializeApp(${JSON.stringify(config)});
firebase.messaging();
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
`;

  return new Response(body, {
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      // Browsers check for a new worker on each visit; never let a CDN pin
      // an old one.
      "Cache-Control": "public, max-age=0, must-revalidate",
      "Service-Worker-Allowed": "/",
    },
  });
}

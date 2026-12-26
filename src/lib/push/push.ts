"use client";

/**
 * Web push, end to end on the client: permission, the service worker, the FCM
 * token, and where it's stored.
 *
 * Tokens live at users/{uid}/pushTokens/{token} (owner-writable), and
 * users/{uid}.pushEnabled tells the server this fan wants pushes at all, so
 * the fan-out reads one field per member instead of listing every member's
 * tokens. notificationPrefs on the same doc holds the per-type switches.
 */
import { getMessaging, getToken, deleteToken, isSupported } from "firebase/messaging";
import {
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from "firebase/firestore";

import app, { clientDB } from "@/lib/firebase/client";
import { isIOS } from "@/lib/utils/inAppBrowser";

const VAPID_KEY = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY;
const SW_URL = "/firebase-messaging-sw.js";
const TOKEN_KEY = "11v:pushToken";

export type NotificationPrefKey =
  | "closingSoon"
  | "lineups"
  | "ratingsOpen"
  | "fullTime"
  | "result"
  | "wrapped"
  | "transfers";

export const NOTIFICATION_TYPES: {
  key: NotificationPrefKey;
  label: string;
  detail: string;
}[] = [
  {
    key: "closingSoon",
    label: "Predictions closing",
    detail: "Two hours before kick-off, if you haven't made your call.",
  },
  {
    key: "lineups",
    label: "Team news",
    detail: "When the line-ups are out.",
  },
  {
    key: "ratingsOpen",
    label: "Ratings open",
    detail: "At 80 minutes, when you can start rating players.",
  },
  {
    key: "fullTime",
    label: "Full time",
    detail: "The score, and a nudge to crown your Fan Man of the Match.",
  },
  {
    key: "result",
    label: "Your result",
    detail: "The next morning: the points your predictions earned.",
  },
  {
    key: "wrapped",
    label: "Season Wrapped",
    detail: "Once a season, on the final day: your season in numbers.",
  },
  {
    key: "transfers",
    label: "New signings",
    detail: "The morning after your club signs someone, so you can rate the deal.",
  },
];

/** Installed to the Home Screen (or opened as an installed app elsewhere). */
export function isStandalone() {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as any).standalone === true
  );
}

export type PushAvailability =
  | "unconfigured" // no VAPID key in this build
  | "unsupported" // browser can't do web push
  | "needs-install" // iPhone/iPad: only installed web apps get push
  | "denied" // the fan blocked notifications for the site
  | "available";

export async function pushAvailability(): Promise<PushAvailability> {
  if (!VAPID_KEY) return "unconfigured";
  if (typeof window === "undefined") return "unsupported";
  if (isIOS() && !isStandalone()) return "needs-install";
  if (!("Notification" in window) || !("serviceWorker" in navigator)) {
    return "unsupported";
  }
  if (!(await isSupported().catch(() => false))) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  return "available";
}

async function registration() {
  return navigator.serviceWorker.register(SW_URL, { scope: "/" });
}

async function currentToken() {
  const messaging = getMessaging(app);
  return getToken(messaging, {
    vapidKey: VAPID_KEY,
    serviceWorkerRegistration: await registration(),
  });
}

async function storeToken(uid: string, token: string) {
  await setDoc(
    doc(clientDB, "users", uid, "pushTokens", token),
    {
      token,
      updatedAt: serverTimestamp(),
      platform: isIOS() ? "ios" : /Android/i.test(navigator.userAgent) ? "android" : "desktop",
      standalone: isStandalone(),
    },
    { merge: true },
  );
  try {
    window.localStorage.setItem(TOKEN_KEY, token);
  } catch {
    // Only used to tidy up on disable; the server prunes dead tokens anyway.
  }
}

/**
 * Asks for permission (must run from a tap), then registers this device.
 * Resolves false if the fan said no.
 */
export async function enablePush(uid: string): Promise<boolean> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return false;

  const token = await currentToken();
  if (!token) return false;
  await storeToken(uid, token);
  await updateDoc(doc(clientDB, "users", uid), { pushEnabled: true });
  return true;
}

/**
 * Turns pushes off for this account. Removes this device's token; other
 * devices' tokens stay, but pushEnabled false stops all sends.
 */
export async function disablePush(uid: string) {
  await updateDoc(doc(clientDB, "users", uid), { pushEnabled: false });
  let token: string | null = null;
  try {
    token = window.localStorage.getItem(TOKEN_KEY);
    window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Fall through: nothing stored.
  }
  if (token) {
    await deleteDoc(doc(clientDB, "users", uid, "pushTokens", token)).catch(() => {});
  }
  if (await isSupported().catch(() => false)) {
    await deleteToken(getMessaging(app)).catch(() => {});
  }
}

/**
 * FCM rotates tokens. On each visit with permission already granted, fetch the
 * current one and store it, so a rotated token never silently stops pushes.
 */
export async function refreshPushToken(uid: string) {
  if ((await pushAvailability()) !== "available") return;
  if (Notification.permission !== "granted") return;
  const token = await currentToken();
  if (token) await storeToken(uid, token);
}

export async function setNotificationPref(
  uid: string,
  key: NotificationPrefKey,
  on: boolean,
) {
  await updateDoc(doc(clientDB, "users", uid), {
    [`notificationPrefs.${key}`]: on,
  });
}

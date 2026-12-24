"use client";

import { useEffect } from "react";
import { useSelector } from "react-redux";
import { getMessaging, isSupported, onMessage } from "firebase/messaging";
import { toast } from "sonner";

import app from "@/lib/firebase/client";
import { useAuth } from "@/context/AuthContext";
import { RootState } from "@/lib/redux/store";
import { refreshPushToken } from "@/lib/push/push";
import { trackEvent } from "@/lib/analytics";

/**
 * Site-wide push housekeeping. Renders nothing.
 *
 *  - Re-stores the FCM token on each visit (tokens rotate).
 *  - Shows pushes that arrive while 11Votes is open as a toast: the browser
 *    only displays them itself when the site is in the background.
 *  - Reports installs.
 */
export default function PushManager() {
  const { user } = useAuth();
  const pushEnabled = useSelector(
    (state: RootState) => state.userData.accountData?.pushEnabled === true,
  );
  const uid = user?.uid;

  useEffect(() => {
    const onInstalled = () => trackEvent("pwa_installed", {});
    window.addEventListener("appinstalled", onInstalled);
    return () => window.removeEventListener("appinstalled", onInstalled);
  }, []);

  useEffect(() => {
    if (!uid || !pushEnabled) return;
    refreshPushToken(uid).catch((e) =>
      console.warn("[Push] token refresh failed:", e?.message),
    );

    let unsubscribe: (() => void) | undefined;
    let cancelled = false;
    isSupported()
      .then((ok) => {
        if (!ok || cancelled) return;
        unsubscribe = onMessage(getMessaging(app), (payload) => {
          const title = payload.notification?.title ?? "11Votes";
          const link = payload.data?.link || payload.fcmOptions?.link;
          toast(title, {
            description: payload.notification?.body,
            action: link
              ? { label: "Open", onClick: () => window.location.assign(link) }
              : undefined,
          });
        });
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [uid, pushEnabled]);

  return null;
}

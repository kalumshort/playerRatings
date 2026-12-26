"use client";

import { useEffect } from "react";
import { toast } from "sonner";

/**
 * Stripe sends the owner back to the club with ?billing=success or
 * ?billing=cancelled. Say what happened, then tidy the address bar. The plan
 * itself arrives through the webhook a moment later.
 */
export default function BillingReturnToast() {
  useEffect(() => {
    const url = new URL(window.location.href);
    const state = url.searchParams.get("billing");
    if (!state) return;
    if (state === "success") toast.success("You're on Pro. Thanks for backing your club.");
    if (state === "cancelled") toast("Checkout cancelled. Your club is still on Free.");
    url.searchParams.delete("billing");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }, []);
  return null;
}

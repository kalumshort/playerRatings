"use client";

import React, { useEffect, useState } from "react";
import { Box, Button, Chip, Stack, Typography } from "@mui/material";
import { collection, doc, getCountFromServer, onSnapshot } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { toast } from "sonner";

import { clientDB as db, functions } from "@/lib/firebase/client";
import { trackEvent } from "@/lib/analytics";
import { PLANS, effectivePlan, planSummary, proPriceLabel, type PlanFields } from "@/lib/clubs/plans";

const messageOf = (error: unknown) =>
  (error as { message?: string })?.message?.replace(/^.*?:\s*/, "") || "Something went wrong. Try again.";

/**
 * The owner's plan: Free or Pro, the member count against the cap, and the way
 * to Stripe. The plan fields are written only by the stripeWebhook function,
 * so this listens to the club doc and updates itself after checkout.
 */
export default function ClubPlanCard({ groupId }: { groupId: string }) {
  const [group, setGroup] = useState<PlanFields | null>(null);
  const [members, setMembers] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    return onSnapshot(
      doc(db, "groups", groupId),
      (snap) => setGroup((snap.data() as PlanFields) ?? null),
      () => setGroup(null),
    );
  }, [groupId]);

  useEffect(() => {
    let live = true;
    Promise.all(
      ["members", "admins", "owners"].map((c) =>
        getCountFromServer(collection(db, "groupUsers", groupId, c)).then((s) => s.data().count),
      ),
    )
      .then((counts) => live && setMembers(counts.reduce((a, b) => a + b, 0)))
      .catch(() => live && setMembers(null));
    return () => {
      live = false;
    };
  }, [groupId]);

  // Clubs set up by hand before plans existed have no plan and no cap.
  if (!group?.plan) return null;

  const plan = effectivePlan(group);
  const { line } = planSummary(group, members);

  async function go(fn: "createClubCheckout" | "createClubPortal") {
    setBusy(true);
    try {
      if (fn === "createClubCheckout") trackEvent("club_checkout_started", {});
      const res = (await httpsCallable(functions, fn)({ groupId })).data as { url: string };
      window.location.assign(res.url);
    } catch (error) {
      toast.error(messageOf(error));
      setBusy(false);
    }
  }

  return (
    <Box sx={{ mb: 3 }}>
      <Typography
        variant="caption"
        sx={{ color: "text.secondary", fontWeight: 800, ml: 1, letterSpacing: 1, textTransform: "uppercase" }}
      >
        Plan
      </Typography>
      <Box
        sx={(t) => ({
          mt: 1,
          p: 2,
          borderRadius: "10px",
          border: `1px solid ${t.palette.divider}`,
          bgcolor: "background.default",
        })}
      >
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
          <Chip
            size="small"
            label={plan === "pro" ? "Pro" : "Free"}
            color={plan === "pro" ? "primary" : "default"}
            sx={{ fontWeight: 800 }}
          />
          <Typography variant="body2" color="text.secondary">
            {line}
          </Typography>
        </Stack>

        {plan === "free" ? (
          <>
            <Typography variant="body2" sx={{ mb: 1.5 }}>
              Pro raises the cap to {PLANS.pro.memberLimit} members and lets you add up to {PLANS.pro.adminLimit}{" "}
              admins, for {proPriceLabel()}. Cancel any time.
            </Typography>
            <Stack direction="row" spacing={1}>
              <Button variant="contained" disableElevation disabled={busy} onClick={() => go("createClubCheckout")}>
                Upgrade to Pro
              </Button>
              {group.planStatus && group.planStatus !== "free" && (
                <Button disabled={busy} onClick={() => go("createClubPortal")}>
                  Billing history
                </Button>
              )}
            </Stack>
          </>
        ) : (
          <Button variant="outlined" disabled={busy} onClick={() => go("createClubPortal")}>
            Manage billing
          </Button>
        )}
      </Box>
    </Box>
  );
}

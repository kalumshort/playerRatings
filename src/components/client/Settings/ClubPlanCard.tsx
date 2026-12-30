"use client";

import React, { useEffect, useState } from "react";
import { Box, Button, Chip, Link, Stack, ToggleButton, ToggleButtonGroup, Typography } from "@mui/material";
import { collection, doc, getCountFromServer, onSnapshot } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { toast } from "sonner";

import { clientDB as db, functions } from "@/lib/firebase/client";
import { trackEvent } from "@/lib/analytics";
import { CONTACT_EMAIL } from "@/lib/config/brand";
import {
  PLANS,
  count,
  effectivePlan,
  planSummary,
  priceLabel,
  type PlanFields,
  type PlanInterval,
  type PlanName,
} from "@/lib/clubs/plans";

const messageOf = (error: unknown) =>
  (error as { message?: string })?.message?.replace(/^.*?:\s*/, "") || "Something went wrong. Try again.";

const OPTIONS: PlanName[] = ["pro", "creator"];

/**
 * The owner's plan: the member count against its cap, the plans they can move
 * to, and the way to Stripe. The plan fields are written only by the stripeWebhook function,
 * so this listens to the club doc and updates itself after checkout.
 */
export default function ClubPlanCard({ groupId }: { groupId: string }) {
  const [group, setGroup] = useState<PlanFields | null>(null);
  const [members, setMembers] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [interval, setInterval] = useState<PlanInterval>("month");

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

  const current = plan === "free" ? null : (group.planInterval ?? "month");
  // What this owner could switch to. Channel and Partner are set up, and
  // changed, by email.
  const options = PLANS[plan].selfServe
    ? OPTIONS.filter((option) => !(option === plan && interval === current))
    : [];

  async function go(fn: "createClubCheckout" | "createClubPortal", to?: PlanName) {
    setBusy(true);
    try {
      if (to) trackEvent("club_checkout_started", { plan: to, interval });
      const res = (await httpsCallable(functions, fn)({ groupId, plan: to, interval })).data as {
        url: string;
      };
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
            label={PLANS[plan].name}
            color={plan === "free" ? "default" : "primary"}
            sx={{ fontWeight: 800 }}
          />
          <Typography variant="body2" color="text.secondary">
            {line}
          </Typography>
        </Stack>

        {options.length > 0 && (
          <Box sx={{ mt: 2 }}>
            <ToggleButtonGroup
              exclusive
              size="small"
              value={interval}
              onChange={(_, value) => value && setInterval(value)}
              aria-label="How to pay"
              sx={{ mb: 1 }}
            >
              <ToggleButton value="month">Monthly</ToggleButton>
              <ToggleButton value="season">Season: 12 months for 10</ToggleButton>
            </ToggleButtonGroup>
            {options.map((option) => (
              <Stack
                key={option}
                direction="row"
                spacing={2}
                alignItems="center"
                justifyContent="space-between"
                sx={{ py: 1.5, borderTop: 1, borderColor: "divider" }}
              >
                <Box>
                  <Typography sx={{ fontWeight: 800 }}>
                    {PLANS[option].name}, {priceLabel(option, interval)}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    Up to {count(PLANS[option].memberLimit!)} members and {PLANS[option].adminLimit} admins
                  </Typography>
                </Box>
                <Button
                  variant="contained"
                  disableElevation
                  disabled={busy}
                  onClick={() => go("createClubCheckout", option)}
                  sx={{ flexShrink: 0 }}
                >
                  {plan === "free" ? "Upgrade" : "Switch"}
                </Button>
              </Stack>
            ))}
          </Box>
        )}

        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {PLANS[plan].selfServe
            ? `More than ${count(PLANS.creator.memberLimit!)} members? Email `
            : "To change your plan, email "}
          <Link href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</Link>.
        </Typography>

        {(plan !== "free" || (group.planStatus && group.planStatus !== "free")) && (
          <Button variant="outlined" disabled={busy} onClick={() => go("createClubPortal")} sx={{ mt: 1.5 }}>
            {plan === "free" ? "Billing history" : "Manage billing"}
          </Button>
        )}
      </Box>
    </Box>
  );
}

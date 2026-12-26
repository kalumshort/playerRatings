"use client";

import React, { useEffect, useState } from "react";
import { Checkbox, FormControlLabel, Typography } from "@mui/material";

import { hasPendingEmailOptIn, setPendingEmailOptIn } from "@/lib/email/optIn";

/**
 * Unticked by default (UK PECR: consent has to be a positive act). Applies to
 * new accounts only; signed-up fans change it in Settings.
 */
export default function EmailOptIn() {
  const [checked, setChecked] = useState(false);
  useEffect(() => setChecked(hasPendingEmailOptIn()), []);
  return (
    <FormControlLabel
      sx={{ mt: 2, alignItems: "flex-start", mx: 0 }}
      control={
        <Checkbox
          size="small"
          checked={checked}
          onChange={(e) => {
            setChecked(e.target.checked);
            setPendingEmailOptIn(e.target.checked);
          }}
          sx={{ pt: 0.25 }}
        />
      }
      label={
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          New here? Email me a weekly recap and a reminder when my streak&apos;s at risk. Unsubscribe any time.
        </Typography>
      }
    />
  );
}

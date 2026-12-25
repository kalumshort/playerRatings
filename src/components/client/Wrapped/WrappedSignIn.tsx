"use client";

import { useState } from "react";
import { Button, Paper, Typography } from "@mui/material";
import AuthDialog from "../Auth/AuthDialog";

/** For a guest: their own Wrapped is one sign-in away. */
export default function WrappedSignIn({ groupId, groupName }: { groupId: string; groupName: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Paper sx={{ p: 3, textAlign: "center" }}>
      <Typography sx={{ mb: 2 }}>
        Sign in to see your own season: your matches, XP, the results you called
        and the player you rated highest.
      </Typography>
      <Button variant="contained" disableElevation onClick={() => setOpen(true)}>
        Sign in
      </Button>
      <AuthDialog open={open} onClose={() => setOpen(false)} group={{ id: groupId, name: groupName }} />
    </Paper>
  );
}

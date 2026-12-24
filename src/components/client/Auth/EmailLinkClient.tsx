"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Box,
  Button,
  CircularProgress,
  Paper,
  TextField,
  Typography,
} from "@mui/material";

import {
  completeEmailLinkSignIn,
  isEmailSignInLink,
  safeNextPath,
  storedEmailForSignIn,
} from "@/lib/firebase/auth-actions";
import { auth } from "@/lib/firebase/client";
import { mintSessionCookie } from "@/context/AuthContext";

type Status = "checking" | "needEmail" | "signingIn" | "invalid" | "error";

/**
 * Finishes a passwordless sign-in from the emailed link.
 *
 * The email address is normally remembered from the device that asked for the
 * link. Fans often open the email somewhere else (the in-app browser asked,
 * Mail opens Safari), so if it's missing we ask for it: Firebase needs it to
 * prove the link was meant for this person.
 */
export default function EmailLinkClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = safeNextPath(searchParams.get("next"));
  const groupId = searchParams.get("g") || undefined;

  const [status, setStatus] = useState<Status>("checking");
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const started = useRef(false);

  const finish = async (address: string) => {
    setStatus("signingIn");
    setError("");
    try {
      const user = await completeEmailLinkSignIn({
        email: address.trim(),
        href: window.location.href,
        groupId,
      });
      // The page we return to is server-rendered from the session cookie, so
      // it has to exist before we navigate.
      await mintSessionCookie(auth.currentUser ?? user);
      router.replace(next);
      router.refresh();
    } catch (err: any) {
      const code = err?.code ?? "";
      if (code === "auth/invalid-email") {
        setStatus("needEmail");
        setError("That email doesn't match the one the link was sent to.");
      } else if (
        code === "auth/invalid-action-code" ||
        code === "auth/expired-action-code"
      ) {
        setStatus("invalid");
      } else {
        setStatus("error");
      }
    }
  };

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    if (!isEmailSignInLink(window.location.href)) {
      setStatus("invalid");
      return;
    }
    const remembered = storedEmailForSignIn();
    if (remembered) finish(remembered);
    else setStatus("needEmail");
    // finish is stable enough for a run-once effect: it only reads the URL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Box
      sx={{
        minHeight: "60vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        px: 2,
      }}
    >
      <Paper sx={{ p: 4, maxWidth: 400, width: "100%", textAlign: "center" }}>
        {(status === "checking" || status === "signingIn") && (
          <>
            <CircularProgress size={28} sx={{ mb: 2 }} />
            <Typography variant="body1">Signing you in…</Typography>
          </>
        )}

        {status === "needEmail" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (email.trim()) finish(email);
            }}
          >
            <Typography variant="h6" sx={{ fontWeight: 700, mb: 1 }}>
              Confirm your email
            </Typography>
            <Typography variant="body2" sx={{ color: "text.secondary", mb: 2 }}>
              You opened the link on a different device or browser. Enter the
              email you sent it to.
            </Typography>
            <TextField
              label="Email"
              type="email"
              fullWidth
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              error={Boolean(error)}
              helperText={error || undefined}
              autoFocus
              sx={{ mb: 2 }}
            />
            <Button type="submit" variant="contained" fullWidth>
              Sign in
            </Button>
          </form>
        )}

        {status === "invalid" && (
          <>
            <Typography variant="h6" sx={{ fontWeight: 700, mb: 1 }}>
              This link has expired
            </Typography>
            <Typography variant="body2" sx={{ color: "text.secondary", mb: 2 }}>
              Sign-in links work once and expire after a while. Ask for a new
              one and it&apos;ll arrive in a minute.
            </Typography>
            <Button variant="contained" onClick={() => router.replace(next)}>
              Back to 11Votes
            </Button>
          </>
        )}

        {status === "error" && (
          <>
            <Typography variant="h6" sx={{ fontWeight: 700, mb: 1 }}>
              Couldn&apos;t sign you in
            </Typography>
            <Typography variant="body2" sx={{ color: "text.secondary", mb: 2 }}>
              Check your connection and try the link again.
            </Typography>
            <Button
              variant="contained"
              onClick={() => window.location.reload()}
            >
              Try again
            </Button>
          </>
        )}
      </Paper>
    </Box>
  );
}

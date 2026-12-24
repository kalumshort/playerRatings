"use client";

import React, { useState } from "react";
import {
  Box,
  Typography,
  TextField,
  Button,
  Tabs,
  Tab,
  Link,
  CircularProgress,
  useTheme,
} from "@mui/material";
import {
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
} from "firebase/auth";
import { auth } from "@/lib/firebase/client";
import { useRouter } from "next/navigation";
import {
  handleCreateAccount,
  sendEmailSignInLink,
} from "@/lib/firebase/auth-actions";
import { trackEvent } from "@/lib/analytics";
import {
  isPasswordStrong,
  getPasswordHelperText,
  PASSWORD_RULE_SUMMARY,
} from "@/lib/utils/password-policy";

interface AuthTabsProps {
  groupId?: string;
  mode?: "auth" | "signup"; // "auth" shows both, "signup" locks to Join
  // null keeps the user where they are, for hosts that navigate themselves —
  // the invite page redeems the code first and then routes into the group.
  redirectTo?: string | null;
  /** Runs after a successful sign-up or login, before any redirect. */
  onSuccess?: () => void | Promise<void>;
}

export default function AuthTabs({
  groupId,
  mode = "auth",
  redirectTo = "/",
  onSuccess,
}: AuthTabsProps) {
  const theme = useTheme();
  // If mode is signup, force tab to 0 (Join) and stay there
  const [tab, setTab] = useState(mode === "signup" ? 0 : 0);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState({ text: "", isError: false });
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  const isSignupOnly = mode === "signup";

  const getFriendlyError = (code: string) => {
    switch (code) {
      case "auth/invalid-email":
        return "Please enter a valid email address.";
      case "auth/email-already-in-use":
        return "An account with this email already exists.";
      case "auth/wrong-password":
      case "auth/user-not-found":
        return "Incorrect email or password.";
      case "auth/weak-password":
        return "Password is too weak. Please choose a stronger one.";
      case "auth/too-many-requests":
        return "Too many attempts. Please try again later.";
      default:
        return "Something went wrong. Please try again.";
    }
  };

  // Strength rules apply to signup only — existing accounts may predate them
  // and must still be able to log in.
  const isSignupTab = tab === 0;
  const passwordStrong = isPasswordStrong(password);
  const isFormInvalid =
    !email.trim() || !password.trim() || (isSignupTab && !passwordStrong);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) {
      setMessage({
        text: "Please enter both email and password.",
        isError: true,
      });
      return;
    }

    if (isSignupTab && !passwordStrong) {
      setMessage({ text: PASSWORD_RULE_SUMMARY, isError: true });
      return;
    }

    setLoading(true);
    setMessage({ text: "", isError: false });

    try {
      if (tab === 0) {
        // Sign Up Flow - Handles group joining via Server Action
        await handleCreateAccount({ email, password, groupId });
        await onSuccess?.();
        if (redirectTo) router.push(redirectTo);
      } else {
        // Standard Login Flow - No groupId passed here per your requirement
        await signInWithEmailAndPassword(auth, email, password);
        // Reported here rather than in auth-actions: this path calls the
        // Firebase SDK directly, so there is no shared action to hang it on.
        trackEvent("login", { method: "password" });
        await onSuccess?.();
      }
    } catch (err: any) {
      setMessage({ text: getFriendlyError(err.code), isError: true });
    } finally {
      setLoading(false);
    }
  };

  // Passwordless: works inside Instagram/TikTok browsers, where Google won't,
  // and a new fan doesn't have to invent a password before their first vote.
  const [linkSent, setLinkSent] = useState(false);
  const handleEmailLink = async () => {
    if (!email.trim()) {
      setMessage({
        text: "Enter your email and we'll send you a sign-in link.",
        isError: true,
      });
      return;
    }
    setLoading(true);
    setMessage({ text: "", isError: false });
    try {
      await sendEmailSignInLink({
        email: email.trim(),
        groupId,
        next: window.location.pathname + window.location.search,
      });
      setLinkSent(true);
      setMessage({
        text: `Check your inbox. We've sent a link to ${email.trim()} that signs you in and brings you back here.`,
        isError: false,
      });
    } catch (err: any) {
      setMessage({ text: getFriendlyError(err.code), isError: true });
    } finally {
      setLoading(false);
    }
  };

  const handleReset = async () => {
    if (!email) {
      setMessage({ text: "Enter email to reset password.", isError: true });
      return;
    }
    try {
      await sendPasswordResetEmail(auth, email);
      setMessage({
        text: "Check your email for the reset link!",
        isError: false,
      });
    } catch (err: any) {
      setMessage({ text: getFriendlyError(err.code), isError: true });
    }
  };

  return (
    <Box sx={{ width: "100%", maxWidth: 400, mx: "auto" }}>
      {/* Hide Tabs if in signup-only mode */}
      {!isSignupOnly && (
        <Tabs
          value={tab}
          onChange={(_, v) => {
            setTab(v);
            setMessage({ text: "", isError: false });
          }}
          variant="fullWidth"
          sx={{ mb: 3 }}
        >
          <Tab label="Join" />
          <Tab label="Sign in" />
        </Tabs>
      )}

      <form onSubmit={handleSubmit}>
        <TextField
          label="Email"
          type="email"
          fullWidth
          margin="dense"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          disabled={loading}
          required
          sx={{ mb: 1 }}
        />
        <TextField
          label="Password"
          type="password"
          fullWidth
          margin="dense"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={loading}
          required
          error={isSignupTab && password !== "" && !passwordStrong}
          helperText={
            isSignupTab ? getPasswordHelperText(password) : undefined
          }
          FormHelperTextProps={{
            sx: { color: passwordStrong ? "success.main" : undefined },
          }}
          sx={{ mb: 1 }}
        />

        {tab === 1 && !isSignupOnly && (
          <Box sx={{ textAlign: "right", mb: 2 }}>
            <Link
              component="button"
              variant="caption"
              onClick={handleReset}
              type="button"
              disabled={loading}
              sx={{ color: "text.secondary", textDecoration: "none" }}
            >
              Forgot password?
            </Link>
          </Box>
        )}

        {message.text && (
          <Typography
            variant="caption"
            sx={{
              mt: 1,
              mb: 2,
              display: "block",
              textAlign: "center",
              color: message.isError ? "error.main" : "success.main",
              fontWeight: 500,
            }}
          >
            {message.text}
          </Typography>
        )}

        <Button
          variant="contained"
          type="submit"
          fullWidth
          // Disable if loading OR if the form is invalid
          disabled={loading || isFormInvalid}
          sx={{
            py: 1.5,
            borderRadius: theme.spacing(1.5),
            boxShadow: theme.shadows[2],
            // Optional: Add a visual cue for the disabled state via theme alpha
            "&.Mui-disabled": {
              backgroundColor: theme.palette.action.disabledBackground,
              color: theme.palette.action.disabled,
            },
          }}
        >
          {loading ? (
            <CircularProgress size={24} color="inherit" />
          ) : tab === 0 ? (
            "Create account"
          ) : (
            "Sign in"
          )}
        </Button>
      </form>

      {!linkSent && (
        <Box sx={{ textAlign: "center", mt: 1.5 }}>
          <Link
            component="button"
            type="button"
            variant="caption"
            onClick={handleEmailLink}
            disabled={loading}
            sx={{ color: "text.secondary" }}
          >
            No password? Email me a sign-in link
          </Link>
        </Box>
      )}
    </Box>
  );
}

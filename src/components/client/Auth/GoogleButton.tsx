"use client";

import React, { useState } from "react";
import { Button, Box, CircularProgress, Typography } from "@mui/material";
import GoogleIcon from "@mui/icons-material/Google";
import { useRouter } from "next/navigation";
import { handleGoogleSignIn } from "@/lib/firebase/auth-actions";
import { toast } from "sonner";
import useMounted from "@/Hooks/useMounted";
import { isInAppBrowser, isIOS } from "@/lib/utils/inAppBrowser";

export default function GoogleButton({
  groupId,
  text = "Sign in with Google",
  redirectTo = "/",
  onSuccess,
}: {
  groupId?: string;
  text?: string;
  // null keeps the user where they are, for hosts that navigate themselves —
  // the invite page redeems the code first and then routes into the group.
  redirectTo?: string | null;
  /** Runs after a successful sign-in, before any redirect. */
  onSuccess?: () => void | Promise<void>;
}) {
  const router = useRouter();
  const mounted = useMounted();
  const [loading, setLoading] = useState(false);

  // Google blocks its sign-in inside Instagram, TikTok and other in-app
  // browsers. Showing the button there sends fans to an error page, so say
  // what does work instead. Checked after mount: the server can't see the UA
  // the same way, and a mismatch would break hydration.
  if (mounted && isInAppBrowser()) {
    return (
      <Box sx={{ mt: 1, textAlign: "center" }}>
        <Typography variant="caption" sx={{ color: "text.secondary" }}>
          Google sign-in doesn&apos;t work inside this app&apos;s browser. Use
          your email above, or open 11votes.com in{" "}
          {isIOS() ? "Safari" : "Chrome"} to use Google.
        </Typography>
      </Box>
    );
  }

  const handleSignIn = async () => {
    setLoading(true);
    try {
      await handleGoogleSignIn(groupId);
      await onSuccess?.();

      // Force Next.js to refresh server-side data now that we are logged in
      router.refresh();
      if (redirectTo) router.push(redirectTo);
      else setLoading(false);
    } catch (error: any) {
      console.error("Google Auth Error:", error.message);
      toast.error("Google sign-in failed. Please try again.");
      setLoading(false); // Reset only on error, otherwise the redirect handles it
    }
  };

  return (
    <Box sx={{ mt: 1 }}>
      <Button
        variant="outlined"
        onClick={handleSignIn}
        disabled={loading} // Prevent double-clicks
        fullWidth
        startIcon={
          loading ? (
            <CircularProgress size={20} color="inherit" />
          ) : (
            <GoogleIcon />
          )
        }
      >
        {loading ? "Connecting..." : text}
      </Button>
    </Box>
  );
}

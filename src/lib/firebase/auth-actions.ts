import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  isSignInWithEmailLink,
  sendSignInLinkToEmail,
  signInWithEmailLink,
  signInWithPopup,
  User,
} from "firebase/auth";
import { getFunctions, httpsCallable } from "firebase/functions";
import { doc, getDoc, updateDoc, Timestamp } from "firebase/firestore";
import { auth, clientDB } from "./client";
import { trackEvent } from "@/lib/analytics";
import { markJustJoined } from "@/lib/onboarding";
import { takePendingEmailOptIn } from "@/lib/email/optIn";
import { takePendingReferral } from "@/lib/share/referral";
import { safeNextPath } from "@/lib/utils/safeNextPath";

// --- Cloud Function Helpers ---
const getAuthFunctions = () => {
  const functions = getFunctions();
  return {
    addUserToGroup: httpsCallable(functions, "addUserToGroup"),
    createUserDoc: httpsCallable(functions, "createUserDoc"),
  };
};

// --- Main Actions ---

export const handleCreateAccount = async ({
  email,
  password,
  groupId,
}: any) => {
  const { createUserDoc, addUserToGroup } = getAuthFunctions();

  const userCredential = await createUserWithEmailAndPassword(
    auth,
    email,
    password,
  );
  // The cloud functions read the uid from the verified auth context, so
  // neither call needs (or accepts) a userId in the payload.
  await createUserDoc({ email, emailOptIn: takePendingEmailOptIn(), referral: takePendingReferral() });

  if (groupId) {
    await addUserToGroup({ groupId });
    markJustJoined(groupId);
  }

  // `method` is GA4's own convention for these two events, which is what makes
  // them break down by provider in the standard reports without any config.
  // No uid, email or display name goes with it — see the PII note in gtag.ts.
  trackEvent("sign_up", {
    method: "password",
    with_invite: Boolean(groupId),
  });

  return userCredential.user;
};

/**
 * The shared tail of every sign-in that can create an account on the fly
 * (Google, email link): make the user doc the first time, and join the club
 * the fan signed up from.
 *
 * A returning fan is only auto-joined if they don't follow a club yet. This
 * used to test `userData.groups`, a field nothing writes, so it was always
 * true: signing in from another club's page silently moved a fan to that club
 * (addMemberToGroup swaps the league slot), skipping the 30-day transfer wait.
 * Switching clubs belongs to the transfer flow.
 */
const finishSignIn = async ({
  user,
  method,
  groupId,
  profile = {},
}: {
  user: User;
  method: "google" | "email_link";
  groupId?: string;
  profile?: Record<string, string | null | undefined>;
}) => {
  const { createUserDoc, addUserToGroup } = getAuthFunctions();
  const userRef = doc(clientDB, "users", user.uid);
  const userSnap = await getDoc(userRef);

  if (userSnap.exists()) {
    const userData = userSnap.data();
    const followsAClub =
      Boolean(userData.activeGroup) ||
      Object.values(userData.leagueTeams ?? {}).some(Boolean);
    if (groupId && !followsAClub) {
      await addUserToGroup({ groupId });
      markJustJoined(groupId);
    }
    await updateDoc(userRef, { lastLogin: Timestamp.now() });

    trackEvent("login", { method });
  } else {
    await createUserDoc({ email: user.email, ...profile, emailOptIn: takePendingEmailOptIn(), referral: takePendingReferral() });

    if (groupId) {
      await addUserToGroup({ groupId });
      markJustJoined(groupId);
    }

    // The absence of a user doc is what distinguishes a first sign-in from a
    // returning one — Firebase Auth itself reports both identically.
    trackEvent("sign_up", { method, with_invite: Boolean(groupId) });
  }
  return user;
};

export const handleGoogleSignIn = async (groupId?: string) => {
  const provider = new GoogleAuthProvider();
  const result = await signInWithPopup(auth, provider);
  const { displayName, photoURL } = result.user;

  return finishSignIn({
    user: result.user,
    method: "google",
    groupId,
    profile: { displayName, photoURL, providerId: result.providerId },
  });
};

// --- Email link (passwordless) ---
//
// The link opens /auth/email-link, which finishes the sign-in. It works inside
// Instagram and TikTok's browsers, where Google refuses to sign anyone in, and
// spares a new fan from inventing a password before their first vote.

const EMAIL_FOR_LINK_KEY = "11v:emailForSignIn";

export { safeNextPath };

export const sendEmailSignInLink = async ({
  email,
  groupId,
  next,
}: {
  email: string;
  groupId?: string;
  next?: string;
}) => {
  const url = new URL("/auth/email-link", window.location.origin);
  url.searchParams.set("next", safeNextPath(next));
  if (groupId) url.searchParams.set("g", groupId);

  await sendSignInLinkToEmail(auth, email, {
    url: url.toString(),
    handleCodeInApp: true,
  });

  try {
    window.localStorage.setItem(EMAIL_FOR_LINK_KEY, email);
  } catch {
    // The link page asks for the email again if it can't find it.
  }
  trackEvent("email_link_sent", { with_invite: Boolean(groupId) });
};

export const isEmailSignInLink = (href: string) =>
  isSignInWithEmailLink(auth, href);

export const storedEmailForSignIn = () => {
  try {
    return window.localStorage.getItem(EMAIL_FOR_LINK_KEY);
  } catch {
    return null;
  }
};

export const completeEmailLinkSignIn = async ({
  email,
  href,
  groupId,
}: {
  email: string;
  href: string;
  groupId?: string;
}) => {
  const result = await signInWithEmailLink(auth, email, href);
  try {
    window.localStorage.removeItem(EMAIL_FOR_LINK_KEY);
  } catch {
    // Harmless: it's overwritten by the next link.
  }
  return finishSignIn({
    user: result.user,
    method: "email_link",
    groupId,
    profile: { providerId: "emailLink" },
  });
};

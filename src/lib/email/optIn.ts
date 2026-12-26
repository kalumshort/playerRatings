// The sign-up email tickbox. Kept in localStorage between the tick and the
// account being created, because Google sign-in and the email link both leave
// the page (or the tab) before createUserDoc runs.
const KEY = "11v_email_optin";

export function setPendingEmailOptIn(on: boolean) {
  try {
    if (on) localStorage.setItem(KEY, "1");
    else localStorage.removeItem(KEY);
  } catch {
    // Private mode: the tickbox just won't carry over.
  }
}

/** Reads and clears the pending choice. Only a new account uses it. */
export function takePendingEmailOptIn(): boolean {
  try {
    const on = localStorage.getItem(KEY) === "1";
    localStorage.removeItem(KEY);
    return on;
  } catch {
    return false;
  }
}

export function hasPendingEmailOptIn(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

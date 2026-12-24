/**
 * In-app browsers: the web views Instagram, TikTok, Facebook, X, Snapchat and
 * friends open links in.
 *
 * Google refuses OAuth inside them ("disallowed_useragent"), so the Google
 * button there is a dead end. Detecting them lets the sign-in UI hide it and
 * point the fan at email sign-in or their real browser instead.
 *
 * User-agent sniffing is imprecise by nature. A miss leaves the Google button
 * showing, which is what happens today, so the cost of a false negative is
 * nothing new. A false positive only hides one of several ways to sign in.
 */
const IN_APP_PATTERNS = [
  /FBAN|FBAV|FB_IAB|FBIOS/i, // Facebook, Messenger
  /Instagram/i,
  /musical_ly|TikTok|Bytedance/i,
  /Twitter/i, // X still reports itself as Twitter
  /Snapchat/i,
  /LinkedInApp/i,
  /\bLine\//i,
  /; wv\)/i, // Generic Android WebView
];

export function isInAppBrowser(userAgent?: string): boolean {
  const ua =
    userAgent ?? (typeof navigator !== "undefined" ? navigator.userAgent : "");
  if (!ua) return false;
  return IN_APP_PATTERNS.some((pattern) => pattern.test(ua));
}

export function isIOS(userAgent?: string): boolean {
  const ua =
    userAgent ?? (typeof navigator !== "undefined" ? navigator.userAgent : "");
  return /iPhone|iPad|iPod/i.test(ua);
}

// lib/auth-server.ts
import { getAuthSession } from "@/lib/firebase/getAuth";

/**
 * The signed-in fan's uid, or null, from the verified `session` cookie.
 *
 * This used to return the plain `uid` cookie. Sign-in stopped setting it when
 * the httpOnly session cookie replaced it, so signed-in fans were treated as
 * guests, and anyone could set it by hand to be treated as another account.
 * Never read an identity from an unverified cookie.
 */
export async function getUserIdFromSession(): Promise<string | null> {
  const { userId } = await getAuthSession();
  return userId;
}

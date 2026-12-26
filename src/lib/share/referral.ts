/**
 * The share ref a visitor landed with, held until they create an account.
 *
 * Analytics notes it on landing; createUserDoc receives it on sign-up and the
 * server decides whether it counts (new account, a real other fan). A ref older
 * than 30 days is from a visit too long ago to credit anyone for.
 */
import type { ShareAttribution } from "./attribution";

export const REF_KEY = "11v:ref";
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export interface PendingReferral {
  ref: string;
  medium: string | null;
  campaign: string | null;
  at: number;
}

export function rememberReferral(attribution: ShareAttribution, now = Date.now()) {
  if (!attribution.ref) return;
  try {
    const record: PendingReferral = {
      ref: attribution.ref,
      medium: attribution.medium,
      campaign: attribution.campaign,
      at: now,
    };
    window.localStorage.setItem(REF_KEY, JSON.stringify(record));
  } catch {
    // Storage blocked: no referral credit, nothing else lost.
  }
}

/** Parses a stored value; older builds stored the bare ref string. */
export function parseReferral(raw: string | null, now = Date.now()): PendingReferral | null {
  if (!raw) return null;
  let record: PendingReferral | null = null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.ref === "string") record = parsed;
  } catch {
    if (/^[A-Za-z0-9]{6,12}$/.test(raw)) record = { ref: raw, medium: null, campaign: null, at: now };
  }
  if (!record || !/^[A-Za-z0-9]{6,12}$/.test(record.ref)) return null;
  if (now - Number(record.at || 0) > MAX_AGE_MS) return null;
  return record;
}

/** Reads and clears the held ref, for createUserDoc. */
export function takePendingReferral(): PendingReferral | null {
  try {
    const record = parseReferral(window.localStorage.getItem(REF_KEY));
    window.localStorage.removeItem(REF_KEY);
    return record;
  } catch {
    return null;
  }
}

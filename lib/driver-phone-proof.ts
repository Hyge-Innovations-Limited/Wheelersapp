import { claimDriverPhone } from "@/lib/api";

/**
 * A driver proves their number before they have an account (Timi, 28 Dec 2026: "number first"). When the number
 * is not on a driver yet, the server hands back a proof; it is kept here until they sign in (Google, Apple or
 * email), then put on that account. Kept for this run of the app only: lost (the app closed in between), the
 * phone lock asks for the number again once they are in.
 */
let pending: string | null = null;

export function rememberPhoneProof(proof: string): void {
  pending = proof;
}

export function forgetPhoneProof(): void {
  pending = null;
}

/* Told when a driver's number is proved, wherever it was (sign-in, the phone lock, Your papers). */
const listeners = new Set<() => void>();

export function notePhoneVerified(): void {
  for (const listener of [...listeners]) listener();
}

export function onPhoneVerified(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Signed in: the proved number goes on the account. Never throws; a failure leaves it to the phone lock. */
export async function claimPendingPhone(accessToken: string): Promise<boolean> {
  const proof = pending;
  if (!proof) return false;
  pending = null;
  try {
    await claimDriverPhone({ accessToken, proof });
    notePhoneVerified();
    return true;
  } catch {
    return false;
  }
}

export const PHONE_LOCK_ROUTE = "/driver/verify-phone?required=1";

/** Where a driver may be while the lock is on: the phone screen itself, and a trip's own screens. */
const ALLOWED_SCREENS = new Set([
  "verify-phone",
  "incoming-request",
  "pending-bid",
  "navigation",
  "face-check",
  "arrived",
  "active-trip",
  "group-trip",
  "payout",
]);

/**
 * Where the phone lock sends a driver on this screen, or null to stay. Never during a trip: the trip comes first,
 * the number after.
 */
export function phoneLockTarget(needsPhone: boolean, onTrip: boolean, segments: string[]): string | null {
  if (!needsPhone || onTrip) return null;
  if (segments[0] === "driver" && ALLOWED_SCREENS.has(segments[1] ?? "")) return null;
  return PHONE_LOCK_ROUTE;
}

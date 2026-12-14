import AsyncStorage from "@react-native-async-storage/async-storage";

import { REFERRAL_CODE_MIN, tidyReferralCode } from "@/lib/referral-entry";

/**
 * A friend's invite link (app.wheelersng.com/join/CODE, Timi 14 Dec 2026)
 * opened the app: its code is kept on the phone until it is used, so sign-up
 * (or "Got a code from a friend?" for someone already signed in) has it typed.
 * It is kept through signing in, a restart and a change of side, for a week.
 */

const KEY = "wheelers.referral.invite";
export const INVITE_KEPT_MS = 7 * 24 * 60 * 60 * 1000;

/** The code out of the link, tidied; null when it is not one. */
export function inviteCodeOf(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let text = raw;
  try {
    text = decodeURIComponent(raw);
  } catch {
    // A broken escape: read as it is.
  }
  const code = tidyReferralCode(text);
  return code.length >= REFERRAL_CODE_MIN ? code : null;
}

export async function keepInviteCode(code: string, now = Date.now()): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify({ code, at: now }));
  } catch {
    // Not kept: they can still type it.
  }
}

/** The kept code, or null when there is none or it is older than a week. */
export async function readInviteCode(now = Date.now()): Promise<string | null> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { code?: unknown; at?: unknown };
    if (typeof saved.at !== "number" || now - saved.at > INVITE_KEPT_MS || now < saved.at) {
      await AsyncStorage.removeItem(KEY);
      return null;
    }
    return inviteCodeOf(saved.code);
  } catch {
    return null;
  }
}

/** Used (or one is on the account already): forgotten. */
export async function forgetInviteCode(): Promise<void> {
  try {
    await AsyncStorage.removeItem(KEY);
  } catch {
    // Expires on its own.
  }
}

/** The link the rider app shares: the app link, or the WhatsApp one from a server before it. */
export function inviteLinkOf(summary: { appLink?: string | null; shareLink?: string | null } | null | undefined): string {
  return summary?.appLink || summary?.shareLink || "";
}

/** What Share sends (Timi, 14 Dec 2026). */
export function inviteShareText(code: string, link: string): string {
  if (!link) return `Ride with Wheelers and name your own price. Use my code ${code}.`;
  return `Ride with Wheelers and name your own price. Use my code ${code}: ${link.replace(/^https?:\/\//, "")}`;
}

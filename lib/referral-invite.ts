import AsyncStorage from "@react-native-async-storage/async-storage";

import { REFERRAL_CODE_MIN, tidyReferralCode } from "@/lib/referral-entry";

/**
 * A friend's invite link (app.wheelersng.com/join/CODE, Timi 14 Dec 2026): its
 * code is kept on the phone until it is used, for a week, through signing in,
 * a restart and a change of side.
 *
 * Counted with nothing typed (Timi, 14 Dec 2026): a code that reached a phone
 * with no one signed in (the link opened the app, Google Play's install
 * referrer, or the server's match for a new iPhone) is `auto`: sign-up shows
 * no box for it, and it is added once the account is made. One that reached a
 * signed-in rider only waits in "Got a code from a friend?".
 */

const KEY = "wheelers.referral.invite";
/** Android reads its install referrer once per install. */
const REFERRER_READ_KEY = "wheelers.referral.referrer-read";
export const INVITE_KEPT_MS = 7 * 24 * 60 * 60 * 1000;
/** What the invite page's Google Play link carries: wheelers_ref=CODE. */
export const PLAY_REFERRER_KEY = "wheelers_ref";

export type KeptInvite = { code: string; auto: boolean };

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

/** The code in Google Play's install referrer ("wheelers_ref=TIMI&utm_source=…"), or null. */
export function codeFromReferrer(referrer: unknown): string | null {
  if (typeof referrer !== "string") return null;
  for (const part of referrer.split("&")) {
    const [key, value] = part.split("=");
    if (key === PLAY_REFERRER_KEY) return inviteCodeOf(value ?? "");
  }
  return null;
}

export async function keepInviteCode(code: string, options: { auto?: boolean } = {}, now = Date.now()): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify({ code, auto: options.auto === true, at: now }));
  } catch {
    // Not kept: they can still type it.
  }
}

/** The kept invite, or null when there is none or it is older than a week. */
export async function readInvite(now = Date.now()): Promise<KeptInvite | null> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { code?: unknown; at?: unknown; auto?: unknown };
    if (typeof saved.at !== "number" || now - saved.at > INVITE_KEPT_MS || now < saved.at) {
      await AsyncStorage.removeItem(KEY);
      return null;
    }
    const code = inviteCodeOf(saved.code);
    return code ? { code, auto: saved.auto === true } : null;
  } catch {
    return null;
  }
}

/** The kept code, or null. */
export async function readInviteCode(now = Date.now()): Promise<string | null> {
  return (await readInvite(now))?.code ?? null;
}

/** Used (or one is on the account already): forgotten. */
export async function forgetInviteCode(): Promise<void> {
  try {
    await AsyncStorage.removeItem(KEY);
  } catch {
    // Expires on its own.
  }
}

export type PickUpDeps = {
  os: string;
  signedIn: () => Promise<boolean>;
  /** Google Play's install referrer, or null where it cannot be read. */
  readReferrer: () => Promise<string | null>;
  /** The server's match for a new iPhone: the code tapped from its address in the last hour, or null. */
  askServer: () => Promise<string | null>;
};

/**
 * At launch, with no one signed in and nothing kept: the code a friend's link
 * left for this new install. Android: Google Play's install referrer, read once
 * per install. iPhone: the server's match. Kept as `auto`. Resolves to the code
 * picked up, or null.
 */
export async function pickUpInviteCode(deps: PickUpDeps, now = Date.now()): Promise<string | null> {
  if (await readInvite(now)) return null;
  if (await deps.signedIn()) return null;
  let code: string | null = null;
  if (deps.os === "android") {
    if (await AsyncStorage.getItem(REFERRER_READ_KEY).catch(() => "unknown")) return null;
    await AsyncStorage.setItem(REFERRER_READ_KEY, String(now)).catch(() => undefined);
    code = codeFromReferrer(await deps.readReferrer().catch(() => null));
  } else if (deps.os === "ios") {
    code = inviteCodeOf(await deps.askServer().catch(() => null));
  }
  if (code) await keepInviteCode(code, { auto: true }, now);
  return code;
}

/**
 * Signed in: an `auto` code goes on the account, with nothing typed. Forgotten
 * once added or refused (the server takes it only for an account made in the
 * last day); kept for next time when the network failed. True when added.
 */
export async function addInviteToNewAccount(
  apply: (code: string) => Promise<unknown>,
  isRefusal: (failure: unknown) => boolean,
  now = Date.now(),
): Promise<boolean> {
  const invite = await readInvite(now);
  if (!invite?.auto) return false;
  try {
    await apply(invite.code);
    await forgetInviteCode();
    return true;
  } catch (failure) {
    if (isRefusal(failure)) await forgetInviteCode();
    return false;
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

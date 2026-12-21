/**
 * The crypto identity check's rules on the phone (21 Dec 2026): the same
 * checks the server makes (api-gateway crypto-kyc/service.ts), so a rider
 * sees what to fix before anything is sent, and which card the Crypto tab
 * shows. No React here, so it is tested in node.
 */

import { dayToIso } from "./day-input";

export const NG_STATES = [
  "Abia", "Adamawa", "Akwa Ibom", "Anambra", "Bauchi", "Bayelsa", "Benue", "Borno", "Cross River", "Delta", "Ebonyi", "Edo",
  "Ekiti", "Enugu", "FCT", "Gombe", "Imo", "Jigawa", "Kaduna", "Kano", "Katsina", "Kebbi", "Kogi", "Kwara", "Lagos", "Nasarawa",
  "Niger", "Ogun", "Ondo", "Osun", "Oyo", "Plateau", "Rivers", "Sokoto", "Taraba", "Yobe", "Zamfara",
] as const;

export interface DetailsInput {
  legalName: string;
  /** As typed: DD/MM/YYYY. */
  dob: string;
  address: string;
  state: string;
}

export type DetailsErrors = Partial<Record<keyof DetailsInput, string>>;

const tidy = (text: string) => text.replace(/\s+/g, " ").trim();

/** A legal name: letters, spaces, ' - and . only, at least two words (as the server). */
export function nameOk(raw: string): boolean {
  const text = tidy(raw);
  if (!text || text.length > 80 || !/^[\p{L}][\p{L}\p{M}' .-]*$/u.test(text)) return false;
  return text.split(" ").filter((w) => /\p{L}/u.test(w)).length >= 2;
}

/** Whole years old on `now`, or null when the date is not a real day. */
export function ageOn(dobTyped: string, now = new Date()): number | null {
  const iso = dayToIso(dobTyped);
  if (!iso) return null;
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  let age = now.getUTCFullYear() - y;
  if (now.getUTCMonth() < m - 1 || (now.getUTCMonth() === m - 1 && now.getUTCDate() < d)) age -= 1;
  return age < 0 || age > 120 ? null : age;
}

/** What to fix on Details, field by field (empty: good to go). */
export function checkDetails(input: DetailsInput, now = new Date()): DetailsErrors {
  const errors: DetailsErrors = {};
  if (!nameOk(input.legalName)) errors.legalName = "Enter your full legal name: first and last name.";
  const age = ageOn(input.dob, now);
  if (age === null) errors.dob = "Enter your date of birth.";
  else if (age < 18) errors.dob = "You must be 18 or older.";
  const address = tidy(input.address);
  if (address.length < 5 || !/\p{L}/u.test(address)) errors.address = "Enter your home address.";
  if (!(NG_STATES as readonly string[]).includes(input.state)) errors.state = "Pick your state.";
  return errors;
}

/** Digits only, at most 11, as the rider types. */
export function maskBvn(text: string): string {
  return text.replace(/\D/g, "").slice(0, 11);
}

export const bvnOk = (bvn: string) => /^\d{11}$/.test(bvn);

/** What the server needs, from what was typed. Null until it is all good. */
export function detailsToSend(input: DetailsInput, bvn: string, consent: boolean, now = new Date()) {
  if (Object.keys(checkDetails(input, now)).length || !bvnOk(bvn) || !consent) return null;
  return { legalName: tidy(input.legalName), dob: dayToIso(input.dob)!, address: tidy(input.address), state: input.state, bvn, consent: true as const };
}

type KycLike =
  | { enabled: false }
  | { enabled: true; status: "NONE" | "PENDING" | "REVIEW" | "VERIFIED" | "FAILED" | "REJECTED"; needsEmail: boolean };

/**
 * Which card the Crypto tab shows before a wallet exists:
 *   create    the check is off, or the rider is verified: Create / Import as before
 *   verify    not started (or a session that ran out): Verify now
 *   checking  with Prembly or a person: Verifying your details
 *   failed    did not match: the reason and Try again
 *   rejected  turned down by us: the reason, no try again here
 * A rider who already has a wallet never sees any of these.
 */
export function cryptoGate(kyc: KycLike | null | undefined, hasWallet: boolean): "create" | "verify" | "checking" | "failed" | "rejected" | "loading" {
  if (hasWallet) return "create";
  if (!kyc) return "loading";
  if (!kyc.enabled) return "create";
  switch (kyc.status) {
    case "VERIFIED": return "create";
    case "PENDING":
    case "REVIEW": return "checking";
    case "FAILED": return "failed";
    case "REJECTED": return "rejected";
    default: return "verify";
  }
}

/* ── What a rider is told when something goes wrong ────────────────────────
 * Our own words for each thing the server can refuse, by its code. A server
 * sentence is never shown as it came: anything not in this list (a bug, a
 * partner's refusal, a status line) gets one plain line instead. */

export const KYC_ERROR_TEXT: Record<string, string> = {
  NAME: "Enter your full legal name: first and last name.",
  DOB: "Enter your date of birth.",
  AGE: "You must be 18 or older.",
  ADDRESS: "Enter your home address.",
  STATE: "Pick your state.",
  BVN: "Your BVN is 11 digits.",
  CONSENT: "Tick the box to agree.",
  NEED_EMAIL: "Add your email first.",
  IN_USE: "This BVN is already verified on another Wheelers account.",
  TOO_MANY: "No attempts left today. Try again tomorrow.",
  IN_REVIEW: "We're already checking your details.",
  ALREADY: "You're already verified.",
  NOT_AVAILABLE: "Crypto is not available yet.",
  REFUSED: "We couldn't start the check with this BVN. Check it and try again.",
  UNAVAILABLE: "We couldn't start the check right now. Try again in a few minutes.",
  VERIFY_FIRST: "Verify your identity to create a crypto wallet.",
  NIN: "Your NIN is 11 digits.",
  NIN_NOT_FOUND: "We couldn't find this NIN. Check the 11 digits.",
  NIN_OTHER_NAME: "This NIN isn't in your name. Check your NIN or your name.",
  NIN_NOT_YOURS: "This isn't the NIN on your Wheelers account.",
  NIN_IN_USE: "This NIN is already on another Wheelers account.",
  NIN_SUSPENDED: "We couldn't verify this NIN. Check it and try again.",
  NIN_TOO_MANY: "Too many NIN tries today. Try again tomorrow.",
  NIN_UNCHECKED: "We couldn't check your NIN right now. Try again in a few minutes.",
};

/** NIN: 11 digits, nothing else kept while typing. */
export function maskNin(text: string): string {
  return text.replace(/\D/g, "").slice(0, 11);
}

export const ninDigitsOk = (nin: string) => /^\d{11}$/.test(nin);

export const KYC_TRY_AGAIN = "We couldn't start the check right now. Try again in a few minutes.";
export const KYC_OFFLINE = "You appear to be offline. Check your data connection and try again.";
export const KYC_SIGN_IN = "Please sign in again.";

const OFFLINE = /network request failed|could not reach|failed to fetch|timed out|timeout|offline|internet/i;

/** The line to show for a failure in the verify flow: always ours, never the server's raw text. */
export function kycErrorText(error: unknown): string {
  const e = (error && typeof error === "object" ? error : {}) as { code?: unknown; status?: unknown; message?: unknown };
  const code = typeof e.code === "string" ? e.code : null;
  if (code && Object.prototype.hasOwnProperty.call(KYC_ERROR_TEXT, code)) return KYC_ERROR_TEXT[code]!;
  const status = typeof e.status === "number" ? e.status : null;
  if (status === 401) return KYC_SIGN_IN;
  if (status === 429) return "Too many tries. Try again later.";
  const message = error instanceof Error ? error.message : typeof e.message === "string" ? e.message : typeof error === "string" ? error : "";
  if (status === null && OFFLINE.test(message)) return KYC_OFFLINE;
  if (status === null && message === KYC_SIGN_IN) return KYC_SIGN_IN;
  return KYC_TRY_AGAIN;
}

/** The field a refusal is about, so the Details screen can show it under that box. */
export function kycErrorField(error: unknown): keyof DetailsInput | null {
  const code = error && typeof error === "object" ? (error as { code?: unknown }).code : null;
  switch (code) {
    case "NAME": return "legalName";
    case "DOB":
    case "AGE": return "dob";
    case "ADDRESS": return "address";
    case "STATE": return "state";
    default: return null;
  }
}

const FAIL_TEXT: Record<string, string> = {
  NO_MATCH: "Your selfie didn't match the photo on your BVN.",
  IN_USE: KYC_ERROR_TEXT.IN_USE!,
};

/**
 * Why a check did not pass. Failed: our words for the server's code. Rejected:
 * the line Timi or Ike wrote for the rider when they turned it down.
 */
export function notPassedText(kyc: { status: string; reasonCode?: string | null; reason: string | null }): string {
  if (kyc.status === "FAILED") return FAIL_TEXT[kyc.reasonCode ?? ""] ?? FAIL_TEXT.NO_MATCH!;
  const written = (kyc.reason ?? "").trim();
  return written.length >= 3 ? written : "Your details could not be confirmed.";
}

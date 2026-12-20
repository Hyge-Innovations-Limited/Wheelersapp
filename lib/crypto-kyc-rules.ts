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

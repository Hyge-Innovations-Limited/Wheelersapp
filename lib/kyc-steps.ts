/**
 * The verification steps, in the order a driver fills them in. A new driver
 * walks all six, the car papers last (that step sends it); a driver sent
 * back to fix something walks only what was rejected (fix mode), and the
 * last of those sends it.
 *
 * "details" (the name, licence number and expiry, as on the licence) is typed
 * right after the licence is photographed. A reviewer never sends it back as
 * a step: it is put right from Your papers, so it is not part of fix mode.
 *
 * "phone" is no longer walked here (Timi, 28 Dec 2026): the number is proved
 * before sign-in (app/driver-phone.tsx), and a driver without one is asked for
 * it when they open the app (lib/use-driver-phone-lock.ts). It stays a name so
 * an old draft that stopped on it still opens.
 */
export type KycStep = "licence" | "details" | "selfie" | "vehicle" | "phone" | "vehiclePhotos" | "papers";

export const KYC_STEPS: readonly KycStep[] = ["licence", "details", "selfie", "vehicle", "vehiclePhotos", "papers"];

/** What a reviewer can send back. */
export const FIXABLE_STEPS: readonly KycStep[] = ["licence", "selfie", "vehicle", "vehiclePhotos"];

export const KYC_STEP_ROUTES = {
  licence: "/driver/onboarding/licence-upload",
  details: "/driver/onboarding/your-details",
  selfie: "/driver/onboarding/face-verification",
  vehicle: "/driver/onboarding/vehicle-info",
  phone: "/driver/onboarding/verify-phone",
  vehiclePhotos: "/driver/onboarding/vehicle-photos",
  papers: "/driver/onboarding/papers",
} as const satisfies Record<KycStep, string>;

export const KYC_STEP_LABELS: Record<KycStep, string> = {
  licence: "Driver's licence",
  details: "Your licence details",
  selfie: "Face check",
  vehicle: "Vehicle details",
  phone: "Your phone number",
  vehiclePhotos: "Vehicle photos",
  papers: "Car papers",
};

export function isKycStep(value: unknown): value is KycStep {
  return typeof value === "string" && (KYC_STEPS as readonly string[]).includes(value);
}

/** What the server sent back, in step order; nothing named means everything a reviewer can send back. */
export function fixStepsFrom(rejectedFields: readonly string[] | null | undefined): KycStep[] {
  const named = new Set((rejectedFields ?? []).filter(isKycStep));
  const fixable = FIXABLE_STEPS.filter((s) => named.has(s));
  return fixable.length === 0 ? [...FIXABLE_STEPS] : fixable;
}

/** The steps this driver walks: all of them, or only those to fix. */
export function stepsToWalk(fixSteps: readonly KycStep[] | null): KycStep[] {
  return fixSteps ? KYC_STEPS.filter((s) => fixSteps.includes(s)) : [...KYC_STEPS];
}

/** The step after this one, or null when this one is the last (it sends). */
export function nextKycStep(current: KycStep, fixSteps: readonly KycStep[] | null): KycStep | null {
  const steps = stepsToWalk(fixSteps);
  const at = steps.indexOf(current);
  if (at === -1) return steps[0] ?? null;
  return steps[at + 1] ?? null;
}

/** For the header: which of how many. The welcome screen counts as step 0 of a full application. */
/** "Step 3 of 7" over the dots, in words for drivers who read better than they count dots; none when fixing a few things. */
export function kycStepLabel(current: KycStep, fixSteps: readonly KycStep[] | null): string | undefined {
  if (fixSteps) return undefined;
  const at = KYC_STEPS.indexOf(current);
  return at < 0 ? undefined : `Step ${at + 1} of ${KYC_STEPS.length}`;
}

export function kycProgress(current: KycStep, fixSteps: readonly KycStep[] | null): { count: number; active: number } {
  const steps = stepsToWalk(fixSteps);
  const at = Math.max(0, steps.indexOf(current));
  return fixSteps ? { count: steps.length, active: at } : { count: steps.length + 1, active: at + 1 };
}

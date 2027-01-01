/**
 * Precise location on iPhone (modules/precise-location). A driver who turned "Precise Location" off gives only an
 * area, so the phone's own popup asks for exact location: the driver taps Allow, no Settings. iOS keeps that answer
 * only until the app is closed, so it is asked in the Stay online popups and again on Go Online, at most once each
 * time the app runs (a "no" is not asked again until the next run).
 *
 * Android has its own popup for this (asked in the Stay online setup). Builds made before the module existed, and
 * every OTA on them, have no module: nothing is shown and nothing breaks.
 */
import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

type NativePrecise = {
  isPrecise(): Promise<boolean>;
  requestPrecise(purposeKey: string): Promise<boolean>;
};

/** The reason's key in Info.plist NSLocationTemporaryUsageDescriptionDictionary (app.json). */
export const PRECISE_PURPOSE_KEY = "ExactPickup";

let native: NativePrecise | null | undefined;
let askedThisRun = false;

function preciseModule(): NativePrecise | null {
  if (native === undefined) {
    native = Platform.OS === "ios" ? requireOptionalNativeModule<NativePrecise>("WheelersPreciseLocation") : null;
  }
  return native;
}

/**
 * Asks for precise location with the iPhone's popup when it is off. True when precise after it, false when the driver
 * said no (or has no location permission), null when there is nothing to ask with (Android, older build) or it was
 * already asked this run. Never throws, never blocks going online.
 */
export async function askPreciseLocation(): Promise<boolean | null> {
  const precise = preciseModule();
  if (!precise) return null;
  try {
    if (await precise.isPrecise()) return true;
    if (askedThisRun) return null;
    askedThisRun = true;
    return await precise.requestPrecise(PRECISE_PURPOSE_KEY);
  } catch {
    return null;
  }
}

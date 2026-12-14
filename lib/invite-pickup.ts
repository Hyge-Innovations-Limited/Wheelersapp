import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

import { ApiError, applyReferralCode, fetchInviteMatch } from "@/lib/api";
import { appVariant } from "@/lib/app-variant";
import { readStoredAuthState } from "@/lib/auth-state";
import { addInviteToNewAccount, pickUpInviteCode } from "@/lib/referral-invite";

type ApplicationModule = { getInstallReferrerAsync?: () => Promise<string> };

/** Google Play's install referrer; null where the native part is missing (an older build) or it cannot be read. */
async function readInstallReferrer(): Promise<string | null> {
  // Looked for before it is called: a build without it must not crash on an update (see lib/device-report).
  const app = requireOptionalNativeModule<ApplicationModule>("ExpoApplication");
  if (!app?.getInstallReferrerAsync) return null;
  return app.getInstallReferrerAsync();
}

/** At launch, on the rider side: the code a friend's invite link left for this install (lib/referral-invite). */
export function pickUpInviteOnLaunch(): void {
  if (appVariant !== "rider") return;
  void pickUpInviteCode({
    os: Platform.OS,
    signedIn: async () => Boolean(await readStoredAuthState().catch(() => null)),
    readReferrer: readInstallReferrer,
    askServer: async () => (await fetchInviteMatch()).code,
  }).catch(() => undefined);
}

/** Signed in: a code from an invite link goes on the new account, with nothing typed. */
export function addInviteNow(accessToken: string): Promise<boolean> {
  return addInviteToNewAccount(
    (code) => applyReferralCode({ accessToken, code, auto: true }),
    // Refused (not found, their own, an older account): forgotten. Signed out, too many tries, the server down: tried again later.
    (failure) => failure instanceof ApiError && failure.status >= 400 && failure.status < 500 && failure.status !== 401 && failure.status !== 429,
  );
}

import * as WebBrowser from "expo-web-browser";

import { getCryptoKyc, type CryptoKycStatus } from "@/lib/api";
import { patchCached, useCachedQuery } from "@/lib/cached-query";

/**
 * The crypto identity check on the phone (21 Dec 2026). Prembly's selfie page
 * opens in the in-app browser (Timi, 21 Dec: no native SDK, no store build);
 * the phone's own camera permission covers it. The server learns the result
 * from Prembly, so the app only asks the server how it stands.
 */

export const KYC_KEY = "crypto-kyc.me";

export function useCryptoKyc(staleMs = 15_000) {
  return useCachedQuery<CryptoKycStatus>({ key: KYC_KEY, fetcher: (accessToken) => getCryptoKyc({ accessToken }), staleMs });
}

/** Keeps what the server just said, so every screen shows it at once. */
export function keepKyc(status: CryptoKycStatus): void {
  patchCached(KYC_KEY, () => status);
}

/**
 * Prembly's page in the in-app browser. On iPhone this waits until the rider
 * closes it; on Android it may return at once, so the caller never takes the
 * return as "done": it asks the server.
 */
export async function openVerifyPage(sessionUrl: string): Promise<void> {
  if (!/^https:\/\//i.test(sessionUrl)) throw new Error("We couldn't start the check right now. Try again in a few minutes.");
  await WebBrowser.openBrowserAsync(sessionUrl, {
    dismissButtonStyle: "close",
    presentationStyle: WebBrowser.WebBrowserPresentationStyle.FULL_SCREEN,
    enableBarCollapsing: false,
    showTitle: true,
  });
}

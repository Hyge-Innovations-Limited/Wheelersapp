import { Alert } from "react-native";

import { getPrivacyConsent } from "@/lib/api";
import { RIDER_TERMS_KEY, afterAccepting } from "@/lib/terms-acceptance";

/**
 * No booking without the Terms and Privacy Policy (Timi, 2 Jan 2027). A rider whose account has not agreed
 * (declined, or never answered) still sees prices; Book and Schedule ask him to accept first, and accepting carries on
 * with the booking. The server refuses too (CONSENT_REQUIRED), so this is the friendly half.
 *
 * The account's answer is asked once per app run; AGREED is kept (an agreed account never goes back). Signing out
 * forgets it (forgetBookingConsent).
 */
let agreedKnown = false;

export function noteBookingConsentAgreed(): void {
  agreedKnown = true;
}

export function forgetBookingConsent(): void {
  agreedKnown = false;
}

/** The account agreed. No token or no answer from the server: true, the server decides. */
export async function accountAgreedToBook(getToken: () => Promise<string | null | undefined>): Promise<boolean> {
  if (agreedKnown) return true;
  try {
    const token = await getToken();
    if (!token) return true;
    const { privacyConsent } = await getPrivacyConsent(token);
    if (privacyConsent === "AGREED") {
      agreedKnown = true;
      return true;
    }
    return privacyConsent !== "PENDING" && privacyConsent !== "DECLINED";
  } catch {
    return true;
  }
}

/** "Accept to book": Read and accept opens the terms; accepting there carries on with `retry`. */
export function askToAcceptBeforeBooking(openTerms: (who: string) => void, retry: () => void): void {
  Alert.alert("Accept to book", "Accept the Terms and Privacy Policy to book a ride.", [
    { text: "Not now", style: "cancel" },
    {
      text: "Read and accept",
      onPress: () => {
        afterAccepting(retry);
        openTerms(RIDER_TERMS_KEY);
      },
    },
  ]);
}

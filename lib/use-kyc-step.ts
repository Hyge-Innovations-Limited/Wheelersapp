import { useRouter, type Href } from "expo-router";
import { useRef, useState } from "react";
import { Alert } from "react-native";

import { ApiError } from "@/lib/api";
import { PhotoGoneError, type KycPhotoPart } from "@/lib/kyc-photos";
import { toUserMessage } from "@/lib/error-messages";
import { useAuth } from "@/lib/auth";
import { getAccessTokenWithRetry } from "@/lib/access-token";
import { fetchAutoOnline, gateBlocks, gateShown } from "@/lib/always-online";
import { useStayOnlineSetup } from "@/lib/use-stay-online-setup";
import { useDriverOnboarding, type OnboardingData } from "@/lib/driver-onboarding";
import { KYC_STEP_ROUTES, kycProgress, kycStepLabel, nextKycStep, type KycStep } from "@/lib/kyc-steps";

/** What Submit says when a photo's file is gone from the phone, and the step that takes it again. */
export const PHOTO_GONE: Record<KycPhotoPart, { title: string; message: string; button: string; step: KycStep }> = {
  licence: { title: "Licence needed again", message: "Your licence is no longer on this phone. Add it again.", button: "Add it", step: "licence" },
  selfie: { title: "Selfie needed again", message: "Your selfie is no longer on this phone. Take it again.", button: "Take it", step: "selfie" },
  vehicle: { title: "Car photo needed again", message: "A car photo is no longer on this phone. Take it again.", button: "Take it", step: "vehiclePhotos" },
};

/**
 * Where a verification step's button goes: the next step to walk, or, on the
 * last one, sending (the whole application, or only the fixes). In fix mode
 * a driver sent back for their licence sees one step and "Send for review".
 */
export function useKycStep(step: KycStep) {
  const router = useRouter();
  const { getAccessToken } = useAuth();
  const { data, submit, submitting } = useDriverOnboarding();
  const fixing = data.fixSteps !== null;
  const next = nextKycStep(step, data.fixSteps);
  // The Always online check before sending can take a few seconds: one at a time, with the button busy.
  const [checking, setChecking] = useState(false);
  const checkingRef = useRef(false);
  const stayOnlineSetup = useStayOnlineSetup();

  async function go(latest?: Partial<OnboardingData>) {
    if (next) {
      router.push(KYC_STEP_ROUTES[next] as Href);
      return;
    }
    // Always online (plan 2027-01-01, step 7): a new application passes the Stay online popups before it is sent,
    // while the server has the feature on (shadow or on). With it on, the application waits until they are done; in
    // shadow "Not now" still sends it. Fixes sent back by a reviewer go straight through.
    if (!fixing) {
      if (checkingRef.current || submitting) return;
      checkingRef.current = true;
      setChecking(true);
      try {
        const token = await getAccessTokenWithRetry(getAccessToken).catch(() => null);
        const state = token ? await fetchAutoOnline(token) : null;
        if (state && gateShown(state)) {
          const done = await stayOnlineSetup(state.enabled);
          if (!done && gateBlocks(state)) return;
        }
      } finally {
        checkingRef.current = false;
        setChecking(false);
      }
    }
    try {
      await submit(getAccessToken, latest);
      router.replace("/driver/onboarding/pending" as Href);
    } catch (error) {
      // Approved, or already under review, meanwhile: that screen says which.
      if (error instanceof ApiError && (error.code === "ALREADY_APPROVED" || error.code === "NOT_REJECTED")) {
        router.replace("/driver/onboarding/pending" as Href);
        return;
      }
      // The name was refused: say so, and offer the way back to that step.
      const code = error instanceof ApiError ? error.code : undefined;
      if (code === "BAD_NAME" || code === "BAD_LICENCE_NUMBER" || code === "BAD_DATE" || code === "EXPIRED") {
        Alert.alert("Check your details", toUserMessage(error, "Check your name, then send again."), [
          { text: "Not now", style: "cancel" },
          { text: "Fix them", onPress: () => router.push(KYC_STEP_ROUTES.details as Href) },
        ]);
        return;
      }
      // A photo no longer on the phone (Timi, 29 Dec 2026): say which, and open its step to take it again.
      if (error instanceof PhotoGoneError) {
        const gone = PHOTO_GONE[error.part];
        Alert.alert(gone.title, gone.message, [
          { text: "Not now", style: "cancel" },
          { text: gone.button, onPress: () => router.push(KYC_STEP_ROUTES[gone.step] as Href) },
        ]);
        return;
      }
      Alert.alert("Not sent", toUserMessage(error, "Your application was not sent. Please try again."));
    }
  }

  return {
    go,
    fixing,
    submitting: submitting || checking,
    isLast: next === null,
    progress: { ...kycProgress(step, data.fixSteps), label: kycStepLabel(step, data.fixSteps) },
    buttonTitle: next ? "Continue" : fixing ? "Send for review" : "Submit for review",
  };
}

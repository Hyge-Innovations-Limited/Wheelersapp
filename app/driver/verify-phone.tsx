import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { BackHandler, StyleSheet } from "react-native";

import { AppScreen } from "@/components/app-screen";
import { FlowHeader } from "@/components/flow-header";
import { PhoneVerify } from "@/components/phone-verify";
import { getAccessTokenWithRetry } from "@/lib/access-token";
import { useAuth } from "@/lib/auth";
import { checkDriverKyc, routeForKyc } from "@/lib/driver-kyc";
import { notePhoneVerified } from "@/lib/driver-phone-proof";
import { theme } from "@/theme";

/**
 * For a driver already signed up: prove (or change) their phone number, from Your papers.
 *
 * With ?required=1 the phone lock sent them (Timi, 28 Dec 2026: a driver who never proved a number adds one before
 * going on): no way back, and once the code is in they go where their verification says.
 */
export default function VerifyPhoneScreen() {
  const router = useRouter();
  const { getAccessToken } = useAuth();
  const { required } = useLocalSearchParams<{ required?: string }>();
  const locked = required === "1";
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (!locked) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => true);
    return () => sub.remove();
  }, [locked]);

  async function done() {
    if (!locked) {
      router.back();
      return;
    }
    setLeaving(true);
    try {
      const token = await getAccessTokenWithRetry(getAccessToken);
      const { status } = token ? await checkDriverKyc(token) : { status: null };
      router.replace(routeForKyc(status) as never);
    } finally {
      setLeaving(false);
    }
  }

  return (
    <AppScreen scroll contentStyle={styles.container} keyboardOffset={theme.spacing.lg}>
      <FlowHeader
        title="Your phone number"
        subtitle={
          locked
            ? "Add your number to keep driving. We send a code to make sure it is yours."
            : "Riders reach you on this number. We send a code to make sure it is yours."
        }
        showBack={!locked}
        backHref="/driver/docs"
      />
      <PhoneVerify onVerified={notePhoneVerified} doneTitle={locked ? "Continue" : "Done"} onDone={() => void done()} doneLoading={leaving} />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  container: { paddingTop: theme.spacing.xxxl, gap: theme.spacing.xl, flexGrow: 1 },
});

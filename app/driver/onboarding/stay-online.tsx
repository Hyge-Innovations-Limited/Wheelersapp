import { useEffect, useState } from "react";
import { StyleSheet } from "react-native";

import { AppScreen } from "@/components/app-screen";
import { FlowHeader } from "@/components/flow-header";
import { StayOnlineStep } from "@/components/stay-online-step";
import { getAccessTokenWithRetry } from "@/lib/access-token";
import { fetchAutoOnline, gateBlocks, type AutoOnlineState } from "@/lib/always-online";
import { useAuth } from "@/lib/auth";
import { useKycStep } from "@/lib/use-kyc-step";
import { theme } from "@/theme";

/**
 * The last sign-up step while Always online is on at the server (plan 2027-01-01, step 7): Yes, location all the
 * time, notifications, battery. Every row green, then the application is sent.
 */
export default function StayOnlineScreen() {
  const { getAccessToken } = useAuth();
  const step = useKycStep("papers");
  const [state, setState] = useState<AutoOnlineState | null>(null);

  useEffect(() => {
    void getAccessTokenWithRetry(getAccessToken)
      .then((token) => (token ? fetchAutoOnline(token) : null))
      .then((read) => setState(read ?? { mode: "on", enabled: false, offByDriverAt: null, pausedUntil: null, previouslyOnline: false, wakeNow: false }))
      .catch(() => undefined);
  }, [getAccessToken]);
  const send = () => step.go(undefined, { stayOnlineDone: true });

  return (
    <AppScreen scroll contentStyle={styles.container}>
      <FlowHeader title="Stay online" subtitle="Set up your phone" showBack />
      {state ? (
        <StayOnlineStep
          saidYes={state.enabled}
          doneTitle={step.buttonTitle}
          busy={step.submitting}
          onDone={send}
          // The shadow trial (or the feature switched off meanwhile): the application can go without every row.
          onSkip={gateBlocks(state) ? undefined : () => void send()}
        />
      ) : null}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  container: { paddingTop: theme.spacing.xxxl, gap: theme.spacing.md },
});

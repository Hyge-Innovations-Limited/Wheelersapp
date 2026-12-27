import { type Href, Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from "react-native";
import Animated, { FadeInDown } from "react-native-reanimated";

import { AppScreen } from "@/components/app-screen";
import { AppText } from "@/components/app-text";
import { driverSignInStyles } from "@/components/driver-sign-in-style";
import { FlowHeader } from "@/components/flow-header";
import { brand } from "@/constants/brand";
import { sendDriverStartCode, verifyDriverStartCode, WaitError } from "@/lib/api";
import { storeLocalAccessToken } from "@/lib/access-token";
import { persistAuthenticatedRole } from "@/lib/auth-state";
import { useAuth } from "@/lib/auth";
import { secondsUntil } from "@/lib/countdown";
import { rememberPhoneProof } from "@/lib/driver-phone-proof";
import { toUserMessage } from "@/lib/error-messages";
import { replaceClearingHistory } from "@/lib/leave-sign-in";
import { resolvePostAuthRoute } from "@/lib/post-auth";
import { CODE_LENGTH, RESEND_WAIT_SECONDS, resendLabel, riderPhoneFrom, spacedPhone } from "@/lib/rider-sign-in";
import { theme } from "@/theme";

/**
 * A driver's way in, step 2 of 3: the 6-digit code sent to their number. Six boxes, as on the rider side, in the
 * driver sign-in look.
 *
 * The right code: a driver who already proved this number is signed in to that account; anyone else goes on to
 * pick their account (Google, Apple or email), and the number is put on it once they are in.
 */
export default function DriverCodeScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ phone?: string; sentAt?: string }>();
  const raw = typeof params.phone === "string" ? params.phone : "";
  const phone = riderPhoneFrom(raw) ?? raw;
  const sentAt = Number(params.sentAt) > 0 ? Number(params.sentAt) : Date.now();
  const { refreshAuthState } = useAuth();
  const inputRef = useRef<TextInput>(null);
  const checkingRef = useRef(false);
  const [code, setCode] = useState("");
  const [checking, setChecking] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendAt, setResendAt] = useState(() => sentAt + RESEND_WAIT_SECONDS * 1000);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  if (!riderPhoneFrom(raw)) return <Redirect href={"/driver-phone" as Href} />;

  const waitLeft = secondsUntil(resendAt, now);
  const full = code.length === CODE_LENGTH;

  async function onContinue(entered = code) {
    // A ref, not the state: SMS autofill can deliver the digits twice in one tick.
    if (checkingRef.current || entered.length !== CODE_LENGTH) return;
    checkingRef.current = true;
    setChecking(true);
    setError(null);
    try {
      const result = await verifyDriverStartCode({ phone, code: entered });
      if (result.signedIn) {
        await storeLocalAccessToken(result.accessToken);
        const nextState = await persistAuthenticatedRole("DRIVER");
        await refreshAuthState();
        replaceClearingHistory(router, await resolvePostAuthRoute(nextState, result.accessToken));
        return;
      }
      rememberPhoneProof(result.proof);
      router.replace({ pathname: "/driver-email", params: { phone } } as unknown as Href);
    } catch (failure) {
      setError(toUserMessage(failure, "The code was not checked. Please try again."));
      setCode("");
      inputRef.current?.focus();
    } finally {
      checkingRef.current = false;
      setChecking(false);
    }
  }

  async function resend() {
    if (resending || waitLeft > 0) return;
    setResending(true);
    setError(null);
    try {
      await sendDriverStartCode({ phone });
      setCode("");
      setResendAt(Date.now() + RESEND_WAIT_SECONDS * 1000);
      inputRef.current?.focus();
    } catch (failure) {
      if (failure instanceof WaitError) setResendAt(Date.now() + failure.retryAfterSeconds * 1000);
      setError(toUserMessage(failure, "The code was not sent. Please try again."));
    } finally {
      setResending(false);
    }
  }

  return (
    <AppScreen backgroundColor={brand.cream} contentStyle={styles.container}>
      <FlowHeader showBack title="Enter the code" subtitle={phone ? `Sent to ${spacedPhone(phone)}` : "Sent to your number"} />

      <Animated.View entering={FadeInDown.delay(80).duration(400)} style={styles.middle}>
        <Pressable
          accessibilityLabel={`Code, ${code.length} of ${CODE_LENGTH} digits entered`}
          onPress={() => inputRef.current?.focus()}
          style={styles.boxes}
        >
          {Array.from({ length: CODE_LENGTH }, (_, index) => (
            <View key={index} style={[styles.box, index === code.length ? styles.boxCurrent : null, code[index] ? styles.boxFilled : null]}>
              <AppText variant="h2" color={brand.ink} maxFontSizeMultiplier={1}>
                {code[index] ?? ""}
              </AppText>
            </View>
          ))}
          <TextInput
            accessibilityLabel="Verification code"
            autoComplete="sms-otp"
            autoFocus
            caretHidden
            keyboardType="number-pad"
            maxLength={CODE_LENGTH}
            onChangeText={(value) => {
              const digits = value.replace(/\D/g, "").slice(0, CODE_LENGTH);
              setCode(digits);
              setError(null);
              if (digits.length === CODE_LENGTH) void onContinue(digits);
            }}
            ref={inputRef}
            style={styles.hiddenInput}
            textContentType="oneTimeCode"
            value={code}
          />
        </Pressable>

        {error ? (
          <AppText accessibilityLiveRegion="polite" variant="bodySmall" color={theme.colors.danger}>
            {error}
          </AppText>
        ) : null}

        <View style={styles.links}>
          <Pressable accessibilityRole="button" disabled={waitLeft > 0 || resending} hitSlop={8} onPress={() => void resend()}>
            <AppText variant="label" color={waitLeft > 0 ? brand.muted : theme.colors.orange}>
              {resending ? "Sending" : resendLabel(waitLeft)}
            </AppText>
          </Pressable>
          <Pressable accessibilityRole="button" hitSlop={8} onPress={() => router.replace("/driver-phone" as Href)}>
            <AppText variant="label" color={brand.ink} style={styles.underline}>
              Change number
            </AppText>
          </Pressable>
        </View>
      </Animated.View>

      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: !full || checking, busy: checking }}
        disabled={!full || checking}
        onPress={() => void onContinue()}
        style={({ pressed }) => [styles.button, pressed && styles.pressed, (!full || checking) && styles.disabled]}
      >
        {checking ? <ActivityIndicator color={theme.colors.white} /> : null}
        <AppText variant="label" color={theme.colors.white}>
          {checking ? "Checking" : "Continue"}
        </AppText>
      </Pressable>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  ...driverSignInStyles,
  container: { gap: theme.spacing.xl, paddingTop: theme.spacing.lg, flexGrow: 1 },
  middle: { gap: theme.spacing.lg, flexGrow: 1 },
  boxes: { flexDirection: "row", gap: theme.spacing.sm },
  box: {
    flex: 1,
    height: 60,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: theme.borders.thick,
    borderColor: brand.hairline,
    borderRadius: theme.radius.sm,
    backgroundColor: theme.colors.white,
  },
  boxFilled: { borderColor: brand.ink },
  boxCurrent: { borderColor: theme.colors.orange },
  hiddenInput: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, opacity: 0.01, color: "transparent" },
  links: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  underline: { textDecorationLine: "underline" },
});

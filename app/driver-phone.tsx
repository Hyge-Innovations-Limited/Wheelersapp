import { Ionicons } from "@expo/vector-icons";
import { type Href, useRouter } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from "react-native";
import Animated, { FadeInDown, ZoomIn } from "react-native-reanimated";

import { AppScreen } from "@/components/app-screen";
import { AppText } from "@/components/app-text";
import { WheelersWordmark } from "@/components/wheelers-wordmark";
import { driverSignInStyles } from "@/components/driver-sign-in-style";
import { brand } from "@/constants/brand";
import { useDriverSignIn } from "@/hooks/use-driver-sign-in";
import { useSignedInRescue } from "@/hooks/use-signed-in-rescue";
import { WaitError, sendDriverStartCode } from "@/lib/api";
import { offersBothSides, switchAppSide } from "@/lib/app-variant";
import { toUserMessage } from "@/lib/error-messages";
import { openPrivacy, openTerms } from "@/lib/legal-links";
import { RESEND_WAIT_SECONDS, groupNationalDigits, riderPhoneFrom } from "@/lib/rider-sign-in";
import { theme } from "@/theme";

/**
 * A driver's way in, step 1 of 3 (Timi, 26 Dec 2026: "ask number, then we see Code, then Email/Google and Apple"):
 * their phone number. Same look as the driver sign-in page: cream, the orange wordmark, DRIVER, thick ink edges.
 *
 * Where the driver side opens when signed out (Timi, 28 Dec 2026: "number first ... then they enter code"). The terms
 * come first, once on this phone, then the code goes out.
 */
export default function DriverPhoneScreen() {
  const router = useRouter();
  const [typed, setTyped] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const phone = riderPhoneFrom(typed);
  const { afterTerms } = useDriverSignIn();
  useSignedInRescue(!sending);

  const toCode = (sentAt: number) =>
    router.push({ pathname: "/driver-code", params: { phone, sentAt: String(sentAt) } } as unknown as Href);

  async function send() {
    if (!phone || sending) return;
    setSending(true);
    setError(null);
    try {
      await sendDriverStartCode({ phone });
      toCode(Date.now());
    } catch (failure) {
      // A code went out a moment ago: go and type that one.
      if (failure instanceof WaitError && failure.code === "WAIT_TO_RESEND") {
        toCode(Date.now() - Math.max(0, RESEND_WAIT_SECONDS - failure.retryAfterSeconds) * 1000);
        return;
      }
      setError(toUserMessage(failure, "The code was not sent. Please try again."));
    } finally {
      setSending(false);
    }
  }

  function onContinue() {
    if (!phone || sending) return;
    afterTerms(() => void send());
  }

  function rideInstead() {
    void switchAppSide("rider", "/rider-phone").then((switched) => {
      if (!switched) router.replace("/rider-phone");
    });
  }

  return (
    <AppScreen backgroundColor={brand.cream} contentStyle={styles.container}>
      <View style={styles.top}>
        <Animated.View entering={ZoomIn.duration(400)}>
          <WheelersWordmark ink="black" style={styles.orangeMark} width={184} />
        </Animated.View>
        <AppText variant="label" color={brand.muted} style={styles.label}>
          DRIVER
        </AppText>
      </View>

      <Animated.View entering={FadeInDown.delay(100).duration(400)} style={styles.form}>
        <View style={styles.words}>
          <AppText variant="h2" color={brand.ink}>
            Your phone number
          </AppText>
          <AppText variant="body" color={brand.muted}>
            We send a 6-digit code to it.
          </AppText>
        </View>

        <View style={styles.phoneRow}>
          <View style={styles.country}>
            <View accessibilityLabel="Nigeria" style={styles.flag}>
              <View style={styles.flagGreen} />
              <View style={styles.flagWhite} />
              <View style={styles.flagGreen} />
            </View>
            <AppText variant="label" color={brand.ink}>
              +234
            </AppText>
          </View>
          <TextInput
            accessibilityLabel="Phone number"
            autoComplete="tel"
            autoFocus
            keyboardType="number-pad"
            maxLength={14}
            onChangeText={(value) => {
              setTyped(groupNationalDigits(value));
              setError(null);
            }}
            onSubmitEditing={onContinue}
            placeholder="803 123 4567"
            placeholderTextColor={theme.colors.mutedLight}
            returnKeyType="done"
            selectionColor={theme.colors.orange}
            style={styles.input}
            textContentType="telephoneNumber"
            value={typed}
          />
        </View>

        {error ? (
          <AppText accessibilityLiveRegion="polite" variant="bodySmall" color={theme.colors.danger} style={styles.error}>
            {error}
          </AppText>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !phone || sending, busy: sending }}
          disabled={!phone || sending}
          onPress={onContinue}
          style={({ pressed }) => [styles.button, pressed && styles.pressed, (!phone || sending) && styles.disabled]}
        >
          {sending ? <ActivityIndicator color={theme.colors.white} /> : null}
          <AppText variant="label" color={theme.colors.white}>
            {sending ? "Sending code" : "Continue"}
          </AppText>
        </Pressable>
      </Animated.View>

      <Animated.View entering={FadeInDown.delay(250).duration(400)} style={styles.footer}>
        {offersBothSides ? (
          <Pressable accessibilityRole="button" hitSlop={10} onPress={rideInstead} style={({ pressed }) => [styles.rideRow, pressed && styles.pressed]}>
            <AppText variant="h3" color={brand.ink} style={styles.rideText}>
              I want to ride instead
            </AppText>
            <Ionicons name="arrow-forward" size={20} color={brand.ink} />
          </Pressable>
        ) : null}

        <AppText variant="bodySmall" color={brand.muted} style={styles.terms}>
          By continuing you agree to our{" "}
          <AppText accessibilityRole="link" color={brand.ink} onPress={openTerms} style={styles.legalLink} variant="bodySmall">
            Terms of Service
          </AppText>{" "}
          and{" "}
          <AppText accessibilityRole="link" color={brand.ink} onPress={openPrivacy} style={styles.legalLink} variant="bodySmall">
            Privacy Policy
          </AppText>
        </AppText>
      </Animated.View>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  ...driverSignInStyles,
  container: { justifyContent: "space-between", paddingTop: 64 },
  top: { alignItems: "center", gap: theme.spacing.sm },
  orangeMark: { tintColor: theme.colors.orange },
  label: { textAlign: "center", letterSpacing: 3 },
  form: { gap: theme.spacing.lg, width: "100%" },
  words: { gap: theme.spacing.xs },
  phoneRow: { flexDirection: "row", gap: theme.spacing.sm },
  country: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing.sm,
    minHeight: 56,
    paddingHorizontal: theme.spacing.md,
    borderWidth: theme.borders.thick,
    borderColor: brand.ink,
    borderRadius: theme.radius.sm,
    backgroundColor: theme.colors.white,
  },
  flag: { flexDirection: "row", width: 24, height: 16, borderRadius: 2, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth, borderColor: brand.hairline },
  flagGreen: { flex: 1, backgroundColor: "#008751" },
  flagWhite: { flex: 1, backgroundColor: "#FFFFFF" },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: 56,
    paddingHorizontal: theme.spacing.md,
    borderWidth: theme.borders.thick,
    borderColor: brand.ink,
    borderRadius: theme.radius.sm,
    backgroundColor: theme.colors.white,
    color: brand.ink,
    ...theme.typography.h3,
    fontVariant: ["tabular-nums"],
  },
  footer: { alignItems: "center", gap: theme.spacing.lg, paddingBottom: theme.spacing.lg },
  rideRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing.xs, minHeight: 44 },
  rideText: { textDecorationLine: "underline" },
  terms: { textAlign: "center", maxWidth: 260 },
  legalLink: { textDecorationLine: "underline" },
  error: { marginTop: -theme.spacing.sm },
});

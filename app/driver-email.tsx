import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams } from "expo-router";
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from "react-native";
import Animated, { FadeInDown, ZoomIn } from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";

import { AppScreen } from "@/components/app-screen";
import { AppText, OnLight } from "@/components/app-text";
import { FlowHeader } from "@/components/flow-header";
import { brand } from "@/constants/brand";
import { useDriverSignIn } from "@/hooks/use-driver-sign-in";
import { useSignedInRescue } from "@/hooks/use-signed-in-rescue";
import { riderPhoneFrom, spacedPhone } from "@/lib/rider-sign-in";
import { theme } from "@/theme";

function GoogleIcon({ size = 20 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" fill="#4285F4" />
      <Path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
      <Path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18A11.96 11.96 0 0 0 0 12c0 1.94.46 3.77 1.28 5.4l3.56-2.77.01-.54z" fill="#FBBC05" />
      <Path d="M12 4.75c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 1.09 14.97 0 12 0 7.7 0 3.99 2.47 2.18 6.07l3.66 2.84c.87-2.6 3.3-4.16 6.16-4.16z" fill="#EA4335" />
    </Svg>
  );
}

/**
 * A driver's way in, step 3 of 3: the number is proved, now the email for the account, by Google, Apple or typed.
 * The same three buttons as the driver sign-in page.
 *
 * New drivers sign up here; a driver whose number was not on their account signs in to it here, and the number is
 * put on it (lib/driver-phone-proof.ts).
 */
export default function DriverEmailScreen() {
  const params = useLocalSearchParams<{ phone?: string }>();
  const raw = typeof params.phone === "string" ? params.phone : "";
  const phone = riderPhoneFrom(raw) ?? raw;
  const { loadingProvider, apple, google, emailSignUp } = useDriverSignIn();
  useSignedInRescue(loadingProvider === null);
  const busy = loadingProvider !== null;

  return (
    <AppScreen backgroundColor={brand.cream} contentStyle={styles.container}>
      <FlowHeader showBack title="Add your email" subtitle="For your account and receipts." />

      {phone ? (
        <Animated.View entering={ZoomIn.duration(300)} style={styles.verified}>
          <Ionicons name="checkmark-circle" size={18} color={theme.colors.green} />
          <AppText variant="label" color={brand.ink}>
            {spacedPhone(phone)} verified
          </AppText>
        </Animated.View>
      ) : null}

      <View style={styles.spacer} />

      <Animated.View entering={FadeInDown.delay(120).duration(400)} style={styles.buttons}>
        {Platform.OS === "ios" ? (
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy, busy: loadingProvider === "apple" }} disabled={busy} onPress={apple} style={({ pressed }) => [styles.button, styles.appleButton, pressed && styles.pressed]}>
            {loadingProvider === "apple" ? <ActivityIndicator color={theme.colors.white} /> : <Ionicons name="logo-apple" size={22} color={theme.colors.white} />}
            <AppText variant="label" color={theme.colors.white}>
              Continue with Apple
            </AppText>
          </Pressable>
        ) : null}

        <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy, busy: loadingProvider === "google" }} disabled={busy} onPress={google} style={({ pressed }) => [styles.button, styles.googleButton, pressed && styles.pressed]}>
          <OnLight>
            {loadingProvider === "google" ? <ActivityIndicator color={brand.ink} /> : <GoogleIcon size={20} />}
            <AppText variant="label" color={brand.ink}>
              Continue with Google
            </AppText>
          </OnLight>
        </Pressable>

        <View style={styles.dividerRow}>
          <View style={styles.dividerLine} />
          <AppText variant="monoSmall" color={brand.muted}>
            OR
          </AppText>
          <View style={styles.dividerLine} />
        </View>

        <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} onPress={emailSignUp} style={({ pressed }) => [styles.button, styles.emailButton, pressed && styles.pressed]}>
          <Ionicons name="mail-outline" size={20} color={brand.ink} />
          <AppText variant="label" color={brand.ink}>
            Continue with email
          </AppText>
        </Pressable>
      </Animated.View>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  container: { gap: theme.spacing.lg, paddingTop: theme.spacing.lg, flexGrow: 1, paddingBottom: theme.spacing.lg },
  verified: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: theme.spacing.xs,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.xs,
    borderRadius: 999,
    borderWidth: theme.borders.regular,
    borderColor: brand.hairline,
    backgroundColor: theme.colors.white,
  },
  spacer: { flexGrow: 1 },
  buttons: { gap: theme.spacing.md, width: "100%" },
  button: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: theme.spacing.sm,
    minHeight: 52,
    borderWidth: theme.borders.thick,
    borderRadius: theme.radius.sm,
    width: "100%",
    ...theme.shadows.card,
  },
  appleButton: { backgroundColor: brand.ink, borderColor: brand.ink },
  googleButton: { backgroundColor: theme.colors.white, borderColor: brand.ink },
  emailButton: { backgroundColor: brand.cream, borderColor: brand.ink },
  dividerRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing.md, paddingVertical: theme.spacing.xs },
  dividerLine: { flex: 1, height: theme.borders.regular, backgroundColor: brand.hairline },
  pressed: { opacity: 0.72 },
});

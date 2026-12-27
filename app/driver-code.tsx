import { type Href, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import Animated, { FadeInDown } from "react-native-reanimated";

import { AppScreen } from "@/components/app-screen";
import { AppText } from "@/components/app-text";
import { driverSignInStyles } from "@/components/driver-sign-in-style";
import { FlowHeader } from "@/components/flow-header";
import { brand } from "@/constants/brand";
import { secondsUntil } from "@/lib/countdown";
import { CODE_LENGTH, RESEND_WAIT_SECONDS, resendLabel, riderPhoneFrom, spacedPhone } from "@/lib/rider-sign-in";
import { theme } from "@/theme";

/**
 * A driver's way in, step 2 of 3: the 6-digit code sent to their number. Six boxes, as on the rider side, in the
 * driver sign-in look.
 *
 * DESIGN ONLY for now: any 6 digits go on to step 3. Nothing is checked yet.
 */
export default function DriverCodeScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ phone?: string; sentAt?: string }>();
  const raw = typeof params.phone === "string" ? params.phone : "";
  const phone = riderPhoneFrom(raw) ?? raw;
  const sentAt = Number(params.sentAt) > 0 ? Number(params.sentAt) : Date.now();
  const inputRef = useRef<TextInput>(null);
  const [code, setCode] = useState("");
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const waitLeft = secondsUntil(sentAt + RESEND_WAIT_SECONDS * 1000, now);
  const full = code.length === CODE_LENGTH;

  function onContinue(entered = code) {
    if (entered.length !== CODE_LENGTH) return;
    router.push({ pathname: "/driver-email", params: { phone } } as unknown as Href);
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
              if (digits.length === CODE_LENGTH) onContinue(digits);
            }}
            ref={inputRef}
            style={styles.hiddenInput}
            textContentType="oneTimeCode"
            value={code}
          />
        </Pressable>

        <View style={styles.links}>
          <AppText variant="label" color={waitLeft > 0 ? brand.muted : theme.colors.orange}>
            {resendLabel(waitLeft)}
          </AppText>
          <Pressable accessibilityRole="button" hitSlop={8} onPress={() => router.back()}>
            <AppText variant="label" color={brand.ink} style={styles.underline}>
              Change number
            </AppText>
          </Pressable>
        </View>
      </Animated.View>

      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: !full }}
        disabled={!full}
        onPress={() => onContinue()}
        style={({ pressed }) => [styles.button, pressed && styles.pressed, !full && styles.disabled]}
      >
        <AppText variant="label" color={theme.colors.white}>
          Continue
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

import { ActivityIndicator, Platform, StyleSheet, Text, View } from "react-native";

import { SplashArt } from "@/components/launch-splash";
import { appVariant } from "@/lib/app-variant";
import { useOtaPhase } from "@/lib/ota-updates";

const ORANGE = "#FF7700";
const CREAM = "#FFF8EC";

/**
 * "Updating Wheelers…" over the whole app while an update installs (lib/ota-updates.ts). It is the launch splash, the
 * same W in the same place, with the words under it, so opening the app stays on the splash until the update is in
 * (Timi, 26 Dec 2026: it flashed white and went, it did not stay on the splash). Takes every touch.
 */
export function OtaUpdatingOverlay() {
  const phase = useOtaPhase();
  if (phase !== "updating") return null;
  return (
    <View accessibilityLabel="Updating Wheelers" accessibilityViewIsModal accessible style={[StyleSheet.absoluteFill, styles.cover]}>
      {/* The splash as this phone shows it: the W and its line on iPhone, the W on Android. */}
      <SplashArt lineOpacity={Platform.OS === "ios" ? 1 : 0} />
      <View style={[StyleSheet.absoluteFill, styles.center]} pointerEvents="none">
        <View style={styles.below}>
          <ActivityIndicator color={CREAM} size="small" />
          <Text maxFontSizeMultiplier={1.3} style={styles.title}>
            Updating Wheelers…
          </Text>
        </View>
      </View>
      {appVariant === "driver" ? <Text style={styles.driver}>DRIVER</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  cover: { backgroundColor: ORANGE, zIndex: 1000, elevation: 1000 },
  center: { alignItems: "center", justifyContent: "center" },
  // Under the splash's line, which sits 100 pt below the middle.
  below: { alignItems: "center", gap: 10, transform: [{ translateY: 170 }] },
  title: { color: CREAM, fontFamily: "HankenGrotesk_700Bold", fontSize: 15, lineHeight: 20 },
  driver: {
    position: "absolute", bottom: 48, left: 0, right: 0, textAlign: "center",
    color: CREAM, fontFamily: "ClashDisplay_500Medium", fontSize: 13, letterSpacing: 6,
  },
});

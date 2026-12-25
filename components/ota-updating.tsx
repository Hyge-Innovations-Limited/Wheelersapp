import { ActivityIndicator, StyleSheet, Text, View } from "react-native";

import { rider } from "@/constants/rider-theme";
import { isDriverApp } from "@/lib/app-variant";
import { useOtaPhase } from "@/lib/ota-updates";

/** "Updating Wheelers…" over the whole app while an update installs (lib/ota-updates.ts). Takes every touch. */
export function OtaUpdatingOverlay() {
  const phase = useOtaPhase();
  if (phase !== "updating") return null;
  const ground = isDriverApp ? "#0D0D0D" : rider.colors.cream;
  const ink = isDriverApp ? "#FEFAEF" : rider.colors.ink;
  return (
    <View accessibilityLabel="Updating Wheelers" accessibilityViewIsModal accessible style={[styles.cover, { backgroundColor: ground }]}>
      <ActivityIndicator color={rider.colors.orange} size="large" />
      <Text maxFontSizeMultiplier={1.3} style={[styles.title, { color: ink }]}>
        Updating Wheelers…
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  cover: { ...StyleSheet.absoluteFillObject, zIndex: 1000, elevation: 1000, alignItems: "center", justifyContent: "center", gap: 16 },
  title: { fontFamily: rider.fonts.bold, fontSize: 17, lineHeight: 22 },
});

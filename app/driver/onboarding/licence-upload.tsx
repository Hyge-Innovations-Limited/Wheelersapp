import { useState } from "react";
import { Image, Linking, Pressable, StyleSheet, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { Ionicons } from "@expo/vector-icons";

import { AppButton } from "@/components/app-button";
import { AppScreen } from "@/components/app-screen";
import { AppText, OnLight } from "@/components/app-text";
import { FlowHeader } from "@/components/flow-header";
import { useResponsive } from "@/lib/responsive";
import { theme } from "@/theme";
import { useDriverOnboarding } from "@/lib/driver-onboarding";
import { useKycStep } from "@/lib/use-kyc-step";

/**
 * The licence, by the camera only (Timi, 31 Dec 2026: "let licence be with camera alone, no uploads"): no gallery,
 * no PDF. A PDF kept in a saved sign-up from before is dropped when it is restored (driver-onboarding), so this asks again.
 */
export default function LicenceUploadScreen() {
  const step = useKycStep("licence");
  const responsive = useResponsive();
  const { setLicenceUri, data } = useDriverOnboarding();
  const [imageUri, setImageUri] = useState<string | null>(data.licenceUri);
  // Said no to the camera: without it there is no way on, so say so and offer the phone's settings.
  const [cameraRefused, setCameraRefused] = useState(false);

  const previewHeight = responsive.vh(28, 150, 320);

  async function takePhoto() {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      setCameraRefused(true);
      return;
    }
    setCameraRefused(false);

    const result = await ImagePicker.launchCameraAsync({
      quality: 0.5,
      allowsEditing: true,
    });

    if (!result.canceled && result.assets[0]) {
      setImageUri(result.assets[0].uri);
      setLicenceUri(result.assets[0].uri, "image");
    }
  }

  return (
    <AppScreen scroll contentStyle={styles.container}>
      <FlowHeader
        title="Driver's Licence"
        subtitle="Take a photo of your driver's licence. You will type its details next."
        showBack
        progress={step.progress}
      />

      <View
        style={[
          styles.uploadArea,
          { marginTop: responsive.isShort ? theme.spacing.lg : theme.spacing.xxl },
        ]}>
        {imageUri ? (
          <Pressable onPress={() => void takePhoto()} style={styles.previewWrap}>
            {/* Preview scales with the viewport so the Continue button stays
                reachable on a short phone and the card fills a tablet. */}
            <Image
              source={{ uri: imageUri }}
              style={[styles.preview, { height: previewHeight }]}
              resizeMode="cover"
            />
            <View style={styles.changeOverlay}>
              <AppText variant="label" color={theme.colors.white} numberOfLines={1}>
                Tap to take again
              </AppText>
            </View>
          </Pressable>
        ) : (
          <View
            style={[
              styles.placeholderArea,
              { paddingVertical: responsive.vh(6, 28, 48) },
            ]}>
            <OnLight>
            <Pressable
              onPress={() => void takePhoto()}
              style={[styles.captureButton, { minHeight: responsive.scale(44) }]}
              hitSlop={8}>
              <Ionicons name="camera" size={responsive.scale(28)} color={theme.colors.orange} />
              <AppText variant="label" color={theme.colors.orange} numberOfLines={1}>
                Take Photo
              </AppText>
            </Pressable>

            {cameraRefused ? (
              <>
                <AppText variant="bodySmall" color={theme.colors.muted} style={styles.center}>
                  Allow the camera to take your licence photo.
                </AppText>
                <Pressable onPress={() => void Linking.openSettings()} style={styles.settingsButton} hitSlop={8}>
                  <AppText variant="bodySmall" color={theme.colors.orange}>
                    Open settings
                  </AppText>
                </Pressable>
              </>
            ) : null}
            </OnLight>
          </View>
        )}
      </View>

      <View style={styles.spacer} />

      <AppButton
        title={step.buttonTitle}
        onPress={() => void step.go()}
        disabled={!imageUri}
        loading={step.submitting}
      />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingTop: theme.spacing.xxxl,
  },
  uploadArea: {
    width: "100%",
  },
  placeholderArea: {
    borderWidth: theme.borders.thick,
    borderStyle: "dashed",
    borderColor: theme.colors.orange,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.orangeLight,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: theme.spacing.md,
    gap: theme.spacing.md,
  },
  captureButton: {
    alignItems: "center",
    justifyContent: "center",
    gap: theme.spacing.sm,
  },
  center: {
    textAlign: "center",
  },
  settingsButton: {
    minHeight: 40,
    justifyContent: "center",
  },
  previewWrap: {
    borderRadius: theme.radius.md,
    borderWidth: theme.borders.thick,
    borderColor: theme.colors.borderLight,
    overflow: "hidden",
    ...theme.shadows.card,
  },
  preview: {
    width: "100%",
  },
  changeOverlay: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: "rgba(0,0,0,0.55)",
    paddingVertical: theme.spacing.sm,
    alignItems: "center",
  },
  spacer: {
    // flexGrow, not flex: inside a ScrollView's content container `flex: 1`
    // collapses the spacer instead of pushing the button to the bottom.
    flexGrow: 1,
    minHeight: theme.spacing.xxl,
  },
});

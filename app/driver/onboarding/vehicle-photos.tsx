import { Alert, Image, Pressable, StyleSheet, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { Ionicons } from "@expo/vector-icons";

import { AppButton } from "@/components/app-button";
import { AppScreen } from "@/components/app-screen";
import { AppText, OnLight } from "@/components/app-text";
import { FlowHeader } from "@/components/flow-header";
import { theme } from "@/theme";
import { CAR_PHOTO_ORDER, CAR_PHOTO_SLOTS, carPhotosReady } from "@/lib/car-photos";
import { useDriverOnboarding } from "@/lib/driver-onboarding";
import { useKycStep } from "@/lib/use-kyc-step";

const DONE_GREEN = "#0B7A55";

/**
 * Car photos (Timi, 14 Dec 2026; was 7 to 10 loose photos): big places for the
 * front, the back, the open boot (21 Dec 2026) and a side view. Front, back and
 * boot are needed; the side is optional. Taken with the camera only, never from
 * the gallery (Timi, 21 Dec 2026: "drivers should snap"). A tap opens the camera.
 * Big text and big places to tap: many drivers are older.
 */
export default function VehiclePhotosScreen() {
  const { data, setCarPhoto } = useDriverOnboarding();
  const step = useKycStep("vehiclePhotos");
  const photos = data.vehiclePhotos;
  const ready = carPhotosReady(photos);

  async function fromCamera(index: number) {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      Alert.alert("Camera access needed", "Please allow camera access to take vehicle photos.");
      return;
    }
    const result = await ImagePicker.launchCameraAsync({ quality: 0.5, allowsEditing: false });
    if (!result.canceled && result.assets[0]) setCarPhoto(index, result.assets[0].uri);
  }

  /** Straight to the camera; only a taken optional photo asks first, so it can be removed. */
  function choose(index: number) {
    const slot = CAR_PHOTO_SLOTS[index]!;
    if (!(photos[index] && slot.optional)) {
      void fromCamera(index);
      return;
    }
    Alert.alert(`${slot.label} of the car`, undefined, [
      { text: "Take it again", onPress: () => void fromCamera(index) },
      { text: "Remove", style: "destructive" as const, onPress: () => setCarPhoto(index, null) },
      { text: "Cancel", style: "cancel" as const },
    ]);
  }

  return (
    <AppScreen scroll contentStyle={styles.container}>
      <FlowHeader title="Car photos" subtitle="Front, back and the open boot. Side if you can." showBack progress={step.progress} />

      <View style={styles.list}>
        {CAR_PHOTO_ORDER.map((index) => {
          const slot = CAR_PHOTO_SLOTS[index]!;
          const uri = photos[index];
          return (
            <Pressable
              key={slot.key}
              onPress={() => choose(index)}
              accessibilityRole="button"
              accessibilityLabel={`${slot.label} of the car${slot.optional ? ", optional" : ""}${uri ? ", done. Tap to take it again" : `. ${slot.hint ? `${slot.hint}, take photo` : "Take photo"}`}`}
              style={({ pressed }) => [styles.tile, uri ? styles.tileDone : styles.tileEmpty, pressed ? styles.pressed : null]}>
              <OnLight>
                {uri ? (
                  <Image source={{ uri }} style={styles.thumb} resizeMode="cover" />
                ) : (
                  <View style={[styles.thumb, styles.thumbEmpty]}>
                    <View style={styles.cameraDot}>
                      <Ionicons name="camera-outline" size={28} color={theme.colors.black} />
                    </View>
                  </View>
                )}
                <View style={styles.words}>
                  <View style={styles.nameRow}>
                    <AppText variant="h2" color={theme.colors.black} style={styles.name} numberOfLines={1}>{slot.label}</AppText>
                    {slot.optional ? (
                      <View style={styles.optional}>
                        <AppText variant="label" color={theme.colors.muted} numberOfLines={1}>Optional</AppText>
                      </View>
                    ) : null}
                  </View>
                  {uri ? (
                    <>
                      <View style={styles.doneRow}>
                        <Ionicons name="checkmark" size={20} color={DONE_GREEN} />
                        <AppText variant="bodyMedium" color={DONE_GREEN} style={styles.state}>Done</AppText>
                      </View>
                      <AppText variant="bodySmall" color={theme.colors.muted} style={styles.again} numberOfLines={1}>Tap to take again</AppText>
                    </>
                  ) : (
                    <AppText variant="bodyMedium" color={theme.colors.black} style={styles.state}>{slot.hint ? `${slot.hint}, take photo` : "Take photo"}</AppText>
                  )}
                </View>
              </OnLight>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.spacer} />

      <AppButton title={step.buttonTitle} onPress={() => void step.go()} disabled={!ready} loading={step.submitting} />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  container: { paddingTop: theme.spacing.xxxl, gap: theme.spacing.md },
  list: { gap: 14, marginTop: theme.spacing.lg },
  tile: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
    minHeight: 112,
    padding: 10,
    borderRadius: 20,
    backgroundColor: theme.colors.white,
  },
  tileDone: { borderWidth: 2, borderColor: DONE_GREEN },
  tileEmpty: { borderWidth: 3, borderStyle: "dashed", borderColor: theme.colors.mutedLight },
  pressed: { opacity: 0.75 },
  thumb: { width: 120, height: 90, borderRadius: 14 },
  thumbEmpty: { backgroundColor: theme.colors.orangeLight, alignItems: "center", justifyContent: "center" },
  cameraDot: { width: 56, height: 56, borderRadius: 28, backgroundColor: theme.colors.orange, alignItems: "center", justifyContent: "center" },
  words: { flex: 1, minWidth: 0, gap: 4 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  name: { fontSize: 22 },
  optional: { backgroundColor: "#F0EBE2", borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  doneRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  state: { fontSize: 17 },
  again: { fontSize: 15 },
  spacer: { flexGrow: 1, minHeight: theme.spacing.xxl },
});

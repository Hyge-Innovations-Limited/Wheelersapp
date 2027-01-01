import { useCallback, useEffect, useState } from "react";
import { Alert, AppState, Linking, StyleSheet, View } from "react-native";

import { AppButton } from "@/components/app-button";
import { AppText } from "@/components/app-text";
import { getAccessTokenWithRetry } from "@/lib/access-token";
import {
  BACKGROUND_REFRESH_STEPS,
  WHY_ALWAYS_ONLINE,
  batterySteps,
  confirmBackgroundRefresh,
  confirmBattery,
  gateOpen,
  gateRows,
  locationSettingsPath,
  markSetupDone,
  openBatterySettings,
  postReadiness,
  readPhone,
  saveAutoOnline,
  type GateRowKey,
  type PhoneReadiness,
} from "@/lib/always-online";
import { useAuth } from "@/lib/auth";
import { toUserMessage } from "@/lib/error-messages";
import { useAppLocation } from "@/lib/location";
import { useAppNotifications } from "@/lib/notifications";
import { theme } from "@/theme";

const TITLES: Record<GateRowKey, string> = {
  yes: "Always online",
  location: "Location: all the time",
  notifications: "Notifications",
  battery: "Battery: unrestricted",
  backgroundRefresh: "Background App Refresh",
};

/**
 * The "Stay online" rows (plan 2027-01-01-always-online-drivers, step 7): Always online Yes, location all the
 * time and precise, notifications, and the battery (Android) or Background App Refresh (iPhone) card. Every row
 * green unlocks the button. Used as the last sign-up step and as the sheet for approved drivers.
 */
export function StayOnlineStep({ saidYes: saidYesAtStart, doneTitle, onDone, busy, onSkip }: {
  saidYes: boolean;
  doneTitle: string;
  onDone: () => void | Promise<void>;
  busy?: boolean;
  /** "Not now": given when the rows do not block (the shadow trial, or a sheet that can be closed). */
  onSkip?: () => void;
}) {
  const { getAccessToken } = useAuth();
  const { requestBackgroundLocationAccess } = useAppLocation();
  const { requestNotificationAccess } = useAppNotifications();
  const [phone, setPhone] = useState<PhoneReadiness | null>(null);
  const [saidYes, setSaidYes] = useState(saidYesAtStart);
  const [saving, setSaving] = useState(false);

  const reread = useCallback(async () => {
    const read = await readPhone();
    setPhone(read);
    return read;
  }, []);

  // Back from Settings: read the phone again, so a row just allowed turns green.
  useEffect(() => {
    void reread();
    const sub = AppState.addEventListener("change", (next) => { if (next === "active") void reread(); });
    return () => sub.remove();
  }, [reread]);

  const token = () => getAccessTokenWithRetry(getAccessToken);

  const sayYes = async () => {
    setSaving(true);
    try {
      const t = await token();
      if (!t) throw new Error("Please sign in again.");
      await saveAutoOnline(t, true);
      setSaidYes(true);
    } catch (error) {
      Alert.alert("Not saved", toUserMessage(error, "Could not save. Please try again."));
    } finally {
      setSaving(false);
    }
  };

  const sayNo = () => {
    Alert.alert("Always online", WHY_ALWAYS_ONLINE, [
      { text: "Not now", style: "cancel" },
      { text: "Yes", onPress: () => void sayYes() },
    ]);
  };

  const toSettings = (title: string, message: string) => {
    Alert.alert(title, message, [
      { text: "Not now", style: "cancel" },
      { text: "Open settings", onPress: () => void Linking.openSettings().catch(() => undefined) },
    ]);
  };

  const allowLocation = async () => {
    await requestBackgroundLocationAccess({ force: true });
    const read = await reread();
    if (!(read.locationAlways && read.locationPrecise)) toSettings(TITLES.location, locationSettingsPath(read.platform));
  };

  const allowNotifications = async () => {
    await requestNotificationAccess();
    const read = await reread();
    if (!read.notifications) toSettings(TITLES.notifications, "Settings → Notifications → Wheelers → Allow.");
  };

  if (!phone) return null;
  const rows = gateRows(phone, saidYes);
  const open = gateOpen(rows);

  const finish = async () => {
    const t = await token();
    if (t) await postReadiness(t, phone);
    await markSetupDone();
    await onDone();
  };

  return (
    <View style={styles.wrap}>
      {rows.map((row) => (
        <View key={row.key} style={styles.row}>
          <View style={styles.rowHead}>
            <AppText variant="label" color={theme.colors.black} style={styles.rowTitle}>{TITLES[row.key]}</AppText>
            <AppText variant="bodySmall" color={row.ok ? theme.colors.green : theme.colors.muted}>{row.ok ? "✓ Done" : "Needed"}</AppText>
          </View>

          {row.key === "yes" && !row.ok ? (
            <>
              <AppText variant="bodySmall" color={theme.colors.muted}>We put you online when riders near you are searching.</AppText>
              <View style={styles.pair}>
                <AppButton title="No" variant="ghost" onPress={sayNo} style={styles.half} disabled={saving} />
                <AppButton title="Yes" onPress={() => void sayYes()} style={styles.half} loading={saving} />
              </View>
            </>
          ) : null}

          {row.key === "location" && !row.ok ? (
            <AppButton title="Allow" variant="ghost" onPress={() => void allowLocation()} />
          ) : null}

          {row.key === "notifications" && !row.ok ? (
            <AppButton title="Allow" variant="ghost" onPress={() => void allowNotifications()} />
          ) : null}

          {row.key === "battery" && !row.ok ? (
            <>
              <AppText variant="bodySmall" color={theme.colors.muted}>{batterySteps(phone.brand)}</AppText>
              <View style={styles.pair}>
                <AppButton title="Open settings" variant="ghost" onPress={() => void openBatterySettings()} style={styles.half} />
                <AppButton title="Done" variant="ghost" onPress={() => void confirmBattery().then(reread)} style={styles.half} />
              </View>
            </>
          ) : null}

          {row.key === "backgroundRefresh" && !row.ok ? (
            <>
              <AppText variant="bodySmall" color={theme.colors.muted}>{BACKGROUND_REFRESH_STEPS}</AppText>
              <View style={styles.pair}>
                <AppButton title="Open settings" variant="ghost" onPress={() => void Linking.openSettings().catch(() => undefined)} style={styles.half} />
                <AppButton title="Done" variant="ghost" onPress={() => void confirmBackgroundRefresh().then(reread)} style={styles.half} />
              </View>
            </>
          ) : null}
        </View>
      ))}

      <AppButton title={doneTitle} onPress={() => void finish()} disabled={!open} loading={busy} />
      {onSkip && !open ? <AppButton title="Not now" variant="ghost" onPress={onSkip} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: theme.spacing.md },
  row: {
    gap: theme.spacing.sm,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: theme.colors.borderLight,
    backgroundColor: theme.colors.white,
  },
  rowHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: theme.spacing.sm },
  rowTitle: { flexShrink: 1 },
  pair: { flexDirection: "row", gap: theme.spacing.sm },
  half: { flex: 1 },
});

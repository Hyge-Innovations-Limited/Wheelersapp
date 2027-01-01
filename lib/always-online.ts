/**
 * Always online (plan 2027-01-01-always-online-drivers, steps 7-10): the server calls and what this phone can
 * say about itself. Phase 1 used only modules every build has (expo-location, expo-notifications, RN's Platform);
 * the Phase 2 store build adds expo-battery (the real battery state) and the background wake (background-wake.ts).
 * Older builds read exactly as before. The rules are in always-online-rules.ts.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Location from "expo-location";
import * as Notifications from "expo-notifications";
import { Linking, Platform } from "react-native";

import { apiRequest } from "@/lib/api";
import { phase2Build, wakeCapable } from "@/lib/background-wake";
import { appDeviceReport } from "@/lib/device-report";
import { OFF_STATE, parseAutoOnline, readinessReport, type AutoOnlineState, type PhoneReadiness } from "@/lib/always-online-rules";

export * from "@/lib/always-online-rules";

const BATTERY_KEY = "wheelers.alwaysOnline.batteryDone";
const REFRESH_KEY = "wheelers.alwaysOnline.backgroundRefreshDone";
/** The Stay online sheet was finished once on this phone: it never blocks Go Online again (plan: "never shows again"). */
const SETUP_KEY = "wheelers.alwaysOnline.setupDone";
/** An iPhone's "approximate" location is kilometres wide; a precise fix is tens of metres. */
const PRECISE_METRES = 500;

/** The server's Always online state. An older server (404) or no network: off, so nothing blocks. */
export async function fetchAutoOnline(accessToken: string, waitMs = 5_000): Promise<AutoOnlineState> {
  try {
    const answer = apiRequest<unknown>("GET", "/drivers/me/auto-online", { accessToken, fallbackError: "Could not load Always online." });
    // Never holds a screen or the launch restore on a slow network: no answer in time reads as off.
    const late = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("late")), waitMs));
    return parseAutoOnline(await Promise.race([answer, late]));
  } catch {
    return OFF_STATE;
  }
}

/** The Yes tap (or turning it off in Settings). Throws with the server's words when it fails. */
export async function saveAutoOnline(accessToken: string, enabled: boolean): Promise<void> {
  await apiRequest("PUT", "/drivers/me/auto-online", { accessToken, body: { enabled }, fallbackError: "Could not save Always online." });
}

/** Go Offline tapped with no open socket: the server still has to know it was their own tap. */
export async function postManualOffline(accessToken: string): Promise<void> {
  await apiRequest("POST", "/drivers/me/offline", { accessToken, body: { reason: "manual" }, fallbackError: "Could not go offline." }).catch(() => undefined);
}

export async function postReadiness(accessToken: string, phone: PhoneReadiness): Promise<void> {
  await apiRequest("POST", "/drivers/me/readiness", { accessToken, body: readinessReport(phone), fallbackError: "Could not save readiness." }).catch(() => undefined);
}

export async function confirmBattery(): Promise<void> {
  await AsyncStorage.setItem(BATTERY_KEY, "1").catch(() => undefined);
}

export async function confirmBackgroundRefresh(): Promise<void> {
  await AsyncStorage.setItem(REFRESH_KEY, "1").catch(() => undefined);
}

type BatteryModule = {
  isBatteryOptimizationEnabledAsync(): Promise<boolean>;
  isLowPowerModeEnabledAsync(): Promise<boolean>;
};

/** expo-battery throws at import on a build without its native module: only the Phase 2 build loads it. */
function batteryModule(): BatteryModule | null {
  if (!phase2Build()) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("expo-battery") as BatteryModule;
  } catch {
    return null;
  }
}

/** Android: is Wheelers off the battery optimisation list? iPhone: is Low Power Mode on? null = cannot read. */
async function readBattery(ios: boolean): Promise<{ unrestricted: boolean | null; lowPower: boolean | null }> {
  const battery = batteryModule();
  if (!battery) return { unrestricted: null, lowPower: null };
  if (ios) return { unrestricted: null, lowPower: await battery.isLowPowerModeEnabledAsync().catch(() => null) };
  const optimised = await battery.isBatteryOptimizationEnabledAsync().catch(() => null);
  return { unrestricted: optimised === null ? null : !optimised, lowPower: null };
}

async function iosPrecise(): Promise<boolean> {
  // expo-location 19 does not say "Precise Location" on iOS: an approximate fix is kilometres wide, so read it.
  const last = await Location.getLastKnownPositionAsync({ maxAge: 10 * 60_000 }).catch(() => null);
  const accuracy = last?.coords.accuracy;
  return typeof accuracy !== "number" || accuracy <= PRECISE_METRES;
}

/** What this phone allows right now. Never throws: anything unreadable reads as not allowed. */
export async function readPhone(): Promise<PhoneReadiness> {
  const device = appDeviceReport();
  const ios = Platform.OS === "ios";
  const [fg, bg, notes, battery, refresh, power, capable] = await Promise.all([
    Location.getForegroundPermissionsAsync().catch(() => null),
    Location.getBackgroundPermissionsAsync().catch(() => null),
    Notifications.getPermissionsAsync().catch(() => null),
    AsyncStorage.getItem(BATTERY_KEY).catch(() => null),
    AsyncStorage.getItem(REFRESH_KEY).catch(() => null),
    readBattery(ios),
    wakeCapable().catch(() => false),
  ]);
  const locationAlways = Boolean(bg?.granted) || (ios && fg?.ios?.scope === "always");
  const locationPrecise = Boolean(fg?.granted) && (ios ? await iosPrecise() : fg?.android?.accuracy === "fine");
  return {
    platform: ios ? "ios" : "android",
    osVersion: device.osVersion ?? "unknown",
    brand: device.maker ?? (ios ? "Apple" : "unknown"),
    appVersion: device.appVersion ?? "unknown",
    locationAlways,
    locationPrecise,
    notifications: Boolean(notes?.granted),
    batteryUnrestricted: power.unrestricted,
    lowPowerMode: power.lowPower,
    backgroundCapable: capable,
    batteryConfirmed: battery === "1",
    backgroundRefreshConfirmed: refresh === "1",
  };
}

/** Android's battery optimisation list; any phone that lacks it gets the app's own settings page. */
export async function openBatterySettings(): Promise<void> {
  if (Platform.OS === "android") {
    try {
      await Linking.sendIntent("android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS");
      return;
    } catch {
      /* not on this phone */
    }
  }
  await Linking.openSettings().catch(() => undefined);
}

export async function markSetupDone(): Promise<void> {
  await AsyncStorage.setItem(SETUP_KEY, "1").catch(() => undefined);
}

export async function setupDone(): Promise<boolean> {
  return (await AsyncStorage.getItem(SETUP_KEY).catch(() => null)) === "1";
}

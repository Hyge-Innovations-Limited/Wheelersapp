import { useCallback, useRef } from "react";
import * as Location from "expo-location";
import { Alert, Linking, Platform } from "react-native";

import { getAccessTokenWithRetry } from "@/lib/access-token";
import {
  WHY_ALWAYS_ONLINE,
  confirmBattery,
  locationSettingsPath,
  markSetupDone,
  openBatterySettings,
  postReadiness,
  readPhone,
  saveAutoOnline,
} from "@/lib/always-online";
import { useAuth } from "@/lib/auth";
import { armWake } from "@/lib/background-wake";
import { toUserMessage } from "@/lib/error-messages";
import { useAppLocation } from "@/lib/location";
import { useAppNotifications } from "@/lib/notifications";
import { askPreciseLocation } from "@/lib/precise-location";
import { showPopup } from "@/lib/stay-online-popup";

/**
 * Words the location popup must carry: it stands in for the Play "prominent disclosure" before the OS prompt, so it
 * says location, what for, and that it works with the app closed. Said as what the driver gets, not as being
 * watched (Timi, 1 Jan 2027: "don't make it look like Wheelers is tracking them").
 */
export const LOCATION_POPUP_TITLE = "Get requests anytime";
export const LOCATION_POPUP_BODY = "Allow location all the time so ride requests near you reach you, even when the app is closed.";

/**
 * Stay online setup as small popups, one at a time (Timi, 1 Jan 2027; design "Stay online popups"). In order, only
 * the ones still needed: Yes to Always online; location all the time (the phone's own prompt follows Continue);
 * notifications (same); on Android, battery Unrestricted. Settings is offered only when the phone will not ask again.
 * "You're all set" closes it when any popup was shown. Returns true when every step is done (then it never blocks
 * again on this phone).
 */
export function useStayOnlineSetup(): (saidYes: boolean) => Promise<boolean> {
  const { getAccessToken } = useAuth();
  const { requestBackgroundLocationAccess } = useAppLocation();
  const { requestNotificationAccess } = useAppNotifications();
  const running = useRef<Promise<boolean> | null>(null);

  const steps = useCallback(async (saidYes: boolean): Promise<boolean> => {
    const token = await getAccessTokenWithRetry(getAccessToken).catch(() => null);
    if (!token) return false;
    const ios = Platform.OS === "ios";
    // The dots: Yes, location, notifications, and the battery on Android.
    const of = ios ? 3 : 4;
    // Apple (App Review 5.1.1): the screen before its permission prompt must lead to it, so no "Not now" there.
    const beforePrompt = ios ? undefined : "Not now";
    let shown = false;

    if (!saidYes) {
      shown = true;
      const yes = await showPopup({ icon: "online", title: "Stay online?", body: WHY_ALWAYS_ONLINE, primary: "Yes", secondary: "Not now", step: { at: 1, of } });
      if (!yes) return false;
      try {
        await saveAutoOnline(token, true);
        void armWake(token);
      } catch (error) {
        Alert.alert("Not saved", toUserMessage(error, "Could not save. Please try again."));
        return false;
      }
    }

    let phone = await readPhone();
    if (!phone.locationAlways) {
      shown = true;
      const go = await showPopup({ icon: "location", title: LOCATION_POPUP_TITLE, body: LOCATION_POPUP_BODY, primary: "Continue", secondary: beforePrompt, step: { at: 2, of } });
      if (!go) return false;
      await requestBackgroundLocationAccess({ force: true, disclosed: true });
      // Android: approximate was picked, so its own "Use precise location" popup, once, right after this step's
      // words. Either answer goes on: precise is never required (iPhone gets its own popup below).
      const fg = await Location.getForegroundPermissionsAsync().catch(() => null);
      if (!ios && fg?.granted && fg.android?.accuracy !== "fine" && fg.canAskAgain) {
        await Location.requestForegroundPermissionsAsync().catch(() => null);
      }
      phone = await readPhone();
      if (!phone.locationAlways) {
        // The phone will not ask again (or Android 11+ wants it picked there): Settings is the only way.
        if (await showPopup({ icon: "locationOff", title: "Location is off for Wheelers", body: locationSettingsPath(phone.platform), primary: "Open settings", secondary: "Not now" })) {
          await Linking.openSettings().catch(() => undefined);
        }
        return false;
      }
    }

    // iPhone with Precise Location off: the phone's own popup, straight after location (store build only; iOS keeps
    // it until the app closes, so Go Online asks again). Either answer goes on.
    if (ios) await askPreciseLocation();

    if (!phone.notifications) {
      shown = true;
      const go = await showPopup({ icon: "bell", title: "Turn on notifications", body: "So ride requests reach you, even with the screen off.", primary: "Continue", secondary: beforePrompt, step: { at: 3, of } });
      if (!go) return false;
      await requestNotificationAccess({ force: true, disclosed: true });
      phone = await readPhone();
      if (!phone.notifications) {
        if (await showPopup({ icon: "bell", title: "Notifications are off", body: "Settings → Wheelers → Notifications → Allow.", primary: "Open settings", secondary: "Not now" })) {
          await Linking.openSettings().catch(() => undefined);
        }
        return false;
      }
    }

    if (!ios && !(phone.batteryUnrestricted === true || phone.batteryConfirmed)) {
      shown = true;
      const allow = await showPopup({ icon: "battery", title: "Keep Wheelers running", body: "Set battery to Unrestricted so requests still come when the screen is off.", primary: "Allow", secondary: "Not now", step: { at: 4, of } });
      if (!allow) return false;
      await confirmBattery();
      await openBatterySettings();
      phone = await readPhone();
    }

    await postReadiness(token, phone);
    await markSetupDone();
    if (shown) await showPopup({ icon: "check", title: "You’re all set", body: "We’ll put you online when riders near you are searching.", primary: "Done", done: true });
    return true;
  }, [getAccessToken, requestBackgroundLocationAccess, requestNotificationAccess]);

  // One set of popups at a time: a second tap waits for the first.
  return useCallback((saidYes: boolean) => {
    if (!running.current) running.current = steps(saidYes).finally(() => { running.current = null; });
    return running.current;
  }, [steps]);
}

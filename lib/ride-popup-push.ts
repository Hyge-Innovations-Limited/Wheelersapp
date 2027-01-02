/**
 * The ride popup with the app closed (Timi, 2 Jan 2027: drivers got a plain notification, not the card). The server
 * sends Android phones that can run the background task a silent "ride_popup" push next to the visible one; the
 * task (lib/background-wake.ts) hands it here and the card goes up over whatever is on the screen. It never puts
 * the driver online. Shown and Ignore are reported with the token kept for Always online, when there is one.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { AppState } from "react-native";

import { reportRequestSeen } from "@/lib/request-seen";
import { popupPushCard } from "@/lib/ride-overlay-card";
import { onRideOverlayAction, showPushRideOverlay } from "@/lib/ride-overlay";

const WAKE_TOKEN_KEY = "wheelers.driver.wake.token";
const storedToken = () => AsyncStorage.getItem(WAKE_TOKEN_KEY).catch(() => null);

let listening = false;

/** True when the push was a popup push (handled here, whatever came of it). */
export function handlePopupPush(payload: unknown): boolean {
  const card = popupPushCard(payload);
  if (!card) return false;
  // The open app shows its own screens; a closed or background one gets the card.
  if (AppState.currentState === "active") return true;
  if (!listening) {
    listening = true;
    onRideOverlayAction((event) => {
      if (event.action === "ignore" && event.rideId) reportRequestSeen(storedToken, event.rideId, "popup_ignored");
    });
  }
  if (showPushRideOverlay(card, Date.now())) reportRequestSeen(storedToken, card.rideId, "popup_shown");
  return true;
}

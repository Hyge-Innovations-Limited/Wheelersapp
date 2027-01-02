/**
 * Ride requests over other apps (Android): a driver who is online with
 * WhatsApp or Maps in front still sees a new request, as a card at the top of
 * the screen with Accept and Ignore (modules/ride-overlay).
 *
 * The driver allows "Display over other apps" once in Android's settings;
 * without it, and on iPhones and builds made before the card existed,
 * everything here does nothing.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { cardLines, pushCardMs, type PushCard } from "@/lib/ride-overlay-card";
import { scheduledLabel } from "@/lib/scheduled-label";
import { requireOptionalNativeModule } from "expo";
import { useEffect, useState } from "react";
import { Alert, AppState, Platform } from "react-native";

import type { RideOffer } from "@/lib/driver-session-reducer";

export type OverlayAction = { action: "open" | "accept"; rideId: string };

type RideRequestCard = {
  rideId: string;
  heading: string;
  fare: string;
  detail: string;
  pickup: string;
  dropoff: string;
  acceptLabel: string;
  showForMs: number;
};

type NativeOverlay = {
  canShow(): boolean;
  openSettings(): void;
  show(card: RideRequestCard): boolean;
  hide(rideId: string | null): void;
  takePendingAction(): { action?: string; rideId?: string } | null;
  /** The Wheelers bubble (builds made before it have none of these). */
  showBubble?(onTrip: boolean): boolean;
  hideBubble?(): void;
  pulseBubble?(): void;
  resetBubble?(): void;
  addListener(event: "onAction", listener: (event: { action?: string; rideId?: string }) => void): { remove(): void };
};

let native: NativeOverlay | null | undefined;

function overlay(): NativeOverlay | null {
  if (native === undefined) {
    try {
      native = Platform.OS === "android" ? requireOptionalNativeModule<NativeOverlay>("WheelersRideOverlay") : null;
    } catch {
      native = null;
    }
  }
  return native ?? null;
}

/** This phone and build can show the card (whether or not it is allowed yet). */
export function rideOverlaySupported(): boolean {
  return overlay() !== null;
}

/** The driver has allowed Wheelers to display over other apps. */
export function rideOverlayAllowed(): boolean {
  try {
    return overlay()?.canShow() ?? false;
  } catch {
    return false;
  }
}

/** Android's own page for "Display over other apps", on Wheelers. */
export function openRideOverlaySettings(): void {
  try {
    overlay()?.openSettings();
  } catch {
    // Nothing to open on this phone.
  }
}

/**
 * The card for one request (Timi, 2 Jan 2027): price and pickup km big, the minutes only when the pickup is under
 * 10 minutes away, the trip small (lib/ride-overlay-card.ts). Accept carries the rider's price, as on the request
 * screen. True when the card went up.
 */
export function showRideOverlay(offer: RideOffer, showForMs: number): boolean {
  const lines = cardLines({
    fareNgn: offer.riderOfferNgn ?? offer.fareEstimateNgn,
    pickupKm: offer.pickupDistanceKm,
    pickupEtaSec: offer.pickupEtaSeconds,
    tripKm: offer.plannedDistanceKm,
  });
  return showCard({
    rideId: offer.rideId,
    heading: offer.isGroupRide ? "New group ride request" : scheduledLabel(offer) ? (scheduledLabel(offer) as string) : offer.afterCurrentTrip ? "Next ride, near your drop-off" : "New ride request",
    fare: lines.fare,
    detail: lines.detail,
    pickup: offer.pickup.address,
    dropoff: offer.destination.address,
    acceptLabel: `Accept ${lines.price}`,
    showForMs,
  });
}

/**
 * The card from a silent push, with the app closed or in the background (lib/background-wake.ts). An offline
 * alert or a nudge is for a driver who is not online: its button says Go online and opens Home.
 */
export function showPushRideOverlay(card: PushCard, now: number): boolean {
  const lines = cardLines({ fareNgn: card.fareNgn, pickupKm: card.pickupKm, pickupEtaSec: card.pickupEtaSec, tripKm: card.tripKm });
  return showCard({
    rideId: card.rideId,
    heading: card.heading,
    fare: lines.fare,
    detail: lines.detail,
    pickup: card.pickup || "Pickup",
    dropoff: card.dropoff || "Drop-off",
    acceptLabel: card.kind === "request" ? `Accept ${lines.price}` : "Go online",
    showForMs: pushCardMs(card, now),
  });
}

/** One card per request: the push and the app's own offer for the same ride do not ring twice. */
const recent = new Map<string, number>();
const AGAIN_AFTER_MS = 3 * 60_000;

function showCard(card: RideRequestCard): boolean {
  const native = overlay();
  if (!native || !card.rideId || card.showForMs <= 0) return false;
  const now = Date.now();
  const last = recent.get(card.rideId);
  if (last != null && now - last < AGAIN_AFTER_MS) return false;
  try {
    if (!native.canShow()) return false;
    const shown = native.show(card) !== false;
    if (shown) {
      if (recent.size > 200) recent.clear();
      recent.set(card.rideId, now);
    }
    return shown;
  } catch {
    // The request is still in the app.
    return false;
  }
}

/** Takes the card down: this request's (gone, taken or answered), or any. */
export function hideRideOverlay(rideId?: string): void {
  try {
    overlay()?.hide(rideId ?? null);
  } catch {
    // Nothing showing.
  }
}

function asAction(value: { action?: string; rideId?: string } | null | undefined): OverlayAction | null {
  if (!value?.rideId || (value.action !== "open" && value.action !== "accept")) return null;
  return { action: value.action, rideId: value.rideId };
}

/** What the driver pressed on the card, once: null when nothing is waiting. */
export function takeRideOverlayAction(): OverlayAction | null {
  try {
    return asAction(overlay()?.takePendingAction());
  } catch {
    return null;
  }
}

/** Called when a button on the card is pressed while the app is running: open, accept, or ignore (Ignore or ✕). */
export function onRideOverlayAction(listener: (event: { action: string; rideId: string }) => void): () => void {
  const card = overlay();
  if (!card) return () => undefined;
  try {
    const subscription = card.addListener("onAction", (event) => listener({ action: String(event?.action ?? ""), rideId: String(event?.rideId ?? "") }));
    return () => subscription.remove();
  } catch {
    return () => undefined;
  }
}

/* ── the Wheelers bubble ────────────────────────────────────────────── */

/**
 * The Wheelers bubble (Android): a round Wheelers logo on the side of the
 * screen while an online driver is in another app, one tap back to Wheelers.
 * It can be dragged anywhere and slides back to the nearest side; dragged to
 * the ✕ it hides until the driver next goes online (they stay online). It uses
 * the same "Display over other apps" permission as the request card, and the
 * driver can switch it off in Settings.
 */
const BUBBLE_KEY = "wheelers.driver.bubble.off";

/** This build has the bubble (whether or not it is allowed yet). */
export function rideBubbleSupported(): boolean {
  return typeof overlay()?.showBubble === "function";
}

/** Shown, with the orange ring while a trip is on. Does nothing without the permission or after the ✕. */
export function showRideBubble(onTrip: boolean): void {
  try {
    overlay()?.showBubble?.(onTrip);
  } catch {
    // No bubble on this phone.
  }
}

export function hideRideBubble(): void {
  try {
    overlay()?.hideBubble?.();
  } catch {
    // Nothing showing.
  }
}

/** A request came in while the driver is elsewhere. */
export function pulseRideBubble(): void {
  try {
    overlay()?.pulseBubble?.();
  } catch {
    // Nothing showing.
  }
}

/** A new online session: a bubble dragged to the ✕ may come back. */
export function resetRideBubble(): void {
  try {
    overlay()?.resetBubble?.();
  } catch {
    // Nothing to reset.
  }
}

export async function rideBubbleWanted(): Promise<boolean> {
  return (await AsyncStorage.getItem(BUBBLE_KEY).catch(() => null)) !== "1";
}

/** The Settings row: on unless the driver switched it off (it still needs "Display over other apps"). */
export function useRideBubbleSetting(): { supported: boolean; on: boolean; set: (on: boolean) => void } {
  const [on, setOn] = useState(true);
  useEffect(() => {
    void rideBubbleWanted().then(setOn);
  }, []);
  const set = (next: boolean) => {
    setOn(next);
    void AsyncStorage.setItem(BUBBLE_KEY, next ? "0" : "1").catch(() => undefined);
    if (!next) hideRideBubble();
  };
  return { supported: rideBubbleSupported(), on, set };
}

const ASKED_KEY = "wheelers.driver.overlay.asked";
/** Still off: asked again every 3 days (it used to be once ever, and most drivers never allowed it). */
const ASK_AGAIN_MS = 3 * 86_400_000;

/**
 * Asked when a driver goes online on a phone that could show the card but has
 * not been allowed to: what it is for, then Android's settings page.
 */
export async function offerRideOverlayOnce(): Promise<void> {
  if (!rideOverlaySupported() || rideOverlayAllowed()) return;
  const asked = await AsyncStorage.getItem(ASKED_KEY).catch(() => String(Date.now()));
  // Older apps stored "1": that reads as long ago, so it is asked once more.
  const at = asked ? Number(asked) : 0;
  if (asked && at > 1e12 && Date.now() - at < ASK_AGAIN_MS) return;
  await AsyncStorage.setItem(ASKED_KEY, String(Date.now())).catch(() => undefined);
  Alert.alert(
    "See requests over other apps",
    "When you are in WhatsApp or Maps, Wheelers can show a new ride request on top, with Accept. On the next screen, find Wheelers and switch on \"Allow display over other apps\".",
    [
      { text: "Not now", style: "cancel" },
      { text: "Open settings", onPress: openRideOverlaySettings },
    ],
  );
}

/**
 * The Settings row: whether it is allowed, read again whenever the driver
 * comes back from Android's settings. Android owns the switch, so changing it
 * either way opens that page.
 */
export function useRideOverlaySetting(): { supported: boolean; allowed: boolean; change: () => void } {
  const [allowed, setAllowed] = useState(rideOverlayAllowed);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") setAllowed(rideOverlayAllowed());
    });
    return () => subscription.remove();
  }, []);
  return { supported: rideOverlaySupported(), allowed, change: openRideOverlaySettings };
}

const TRIES_KEY = "wheelers.driver.overlay.tries";
/** Sent to Android's settings this many times and still off: the phone likely has no such switch (Android Go). */
const TRIES_BEFORE_WAY_THROUGH = 2;

/**
 * Go Online needs "Display over other apps" (Timi, 2 Jan 2027: block Go Online until it is allowed), so requests
 * pop up over other apps. True: go on. iPhones and builds without the card are never held. A phone that still
 * reads off after two trips to its settings (some cheap phones have no such switch) gets "Go online without it".
 */
export async function overlayAllowsGoOnline(): Promise<boolean> {
  if (!rideOverlaySupported() || rideOverlayAllowed()) return true;
  const tries = Number((await AsyncStorage.getItem(TRIES_KEY).catch(() => null)) ?? "0") || 0;
  return new Promise((done) => {
    const buttons: { text: string; style?: "cancel"; onPress: () => void }[] = [
      { text: "Not now", style: "cancel", onPress: () => done(false) },
      {
        text: "Open settings",
        onPress: () => {
          void AsyncStorage.setItem(TRIES_KEY, String(tries + 1)).catch(() => undefined);
          openRideOverlaySettings();
          done(false);
        },
      },
    ];
    if (tries >= TRIES_BEFORE_WAY_THROUGH) buttons.push({ text: "Go online without it", onPress: () => done(true) });
    Alert.alert(
      "Allow requests over other apps",
      "To go online, let Wheelers show ride requests on top of other apps. On the next screen, find Wheelers and switch on \"Allow display over other apps\", then tap Go Online again.",
      buttons,
      { cancelable: true, onDismiss: () => done(false) },
    );
  });
}

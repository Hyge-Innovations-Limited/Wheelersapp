import { AppState } from "react-native";

import { apiRequest } from "@/lib/api";

/**
 * Did the request reach the driver? (Timi, 2 Jan 2027: "I wanna see people that viewed it, if it actually reached
 * those drivers".) The app tells the server once per ride and kind:
 *  - shown:       the request card was on the screen with the app open (Home feed, online or offline cards);
 *  - push_opened: the driver tapped the request push (or the "riders near you" alert for it);
 *  - popup_shown: the popup card went up over another app (or over the home screen, app closed);
 *  - popup_ignored: the driver pressed Ignore or ✕ on it (Timi, 2 Jan 2027: "cancel in popup, to know who did that").
 * The admin Activity page lists them under the rider's search. Fire and forget: never blocks or retries (an older
 * server answers 404, which is fine).
 */
export type RequestSeenHow = "shown" | "push_opened" | "popup_shown" | "popup_ignored";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const told = new Set<string>();

export function reportRequestSeen(getToken: () => Promise<string | null | undefined>, rideId: string, how: RequestSeenHow): void {
  if (!UUID.test(rideId)) return;
  const key = `${rideId}:${how}`;
  if (told.has(key)) return;
  if (told.size > 500) told.clear();
  told.add(key);
  void getToken()
    .then((accessToken) =>
      accessToken
        ? apiRequest("POST", "/drivers/me/request-seen", { accessToken, body: { rideId, how }, fallbackError: "Could not record that." })
        : undefined,
    )
    .catch(() => undefined);
}

/** Cards on the screen count only with the app in front. */
export function reportShown(getToken: () => Promise<string | null | undefined>, rideIds: readonly string[]): void {
  if (AppState.currentState !== "active") return;
  for (const rideId of rideIds) reportRequestSeen(getToken, rideId, "shown");
}

const REQUEST_PUSH_TYPES = new Set(["ride:request", "auto_online"]);

/** The ride of a tapped request push, in any of the shapes Expo hands over; null for any other push. */
export function requestPushRideId(data: unknown): string | null {
  const read = (value: unknown): Record<string, unknown> | null => {
    if (typeof value === "string") {
      try { return read(JSON.parse(value)); } catch { return null; }
    }
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  };
  const top = read(data);
  for (const candidate of [top, read(top?.dataString), read(top?.body), read(top?.data)]) {
    if (candidate && typeof candidate.type === "string" && REQUEST_PUSH_TYPES.has(candidate.type) && typeof candidate.rideId === "string") {
      return candidate.rideId;
    }
  }
  return null;
}

/** Tests only. */
export function forgetRequestSeen(): void {
  told.clear();
}

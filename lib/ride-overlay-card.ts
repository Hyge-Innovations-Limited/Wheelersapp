/**
 * What the ride popup card says (Timi, 2 Jan 2027): the price and how far the pickup is, both big; the minutes to
 * the pickup only when it is under 10 minutes away; the trip length small. Pure, so it is tested on its own.
 */
export type CardNumbers = { fareNgn: number; pickupKm?: number | null; pickupEtaSec?: number | null; tripKm?: number | null };

const naira = (amount: number) => `₦${Math.round(amount).toLocaleString("en-NG")}`;

export function kmText(km: number | null | undefined): string | null {
  if (km == null || !Number.isFinite(km) || km < 0) return null;
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
}

/** Under 10 minutes to the pickup the minutes are shown; further than that only the km. */
export const NEAR_SECONDS = 600;

export function cardLines(n: CardNumbers): { price: string; fare: string; detail: string } {
  const price = naira(n.fareNgn);
  const away = kmText(n.pickupKm);
  const eta = n.pickupEtaSec;
  const minutes = eta != null && Number.isFinite(eta) && eta >= 0 && eta < NEAR_SECONDS ? `${Math.max(1, Math.round(eta / 60))} min away` : null;
  const trip = kmText(n.tripKm);
  return {
    price,
    fare: away ? `${price} · ${away}` : price,
    detail: [minutes, trip ? `${trip} trip` : null].filter(Boolean).join(" · "),
  };
}

/** The card a silent "ride_popup" push carries (notification-worker's popupData); null for any other push. */
export type PushCard = {
  rideId: string;
  kind: "request" | "offline" | "nudge";
  heading: string;
  fareNgn: number;
  pickupKm: number | null;
  pickupEtaSec: number | null;
  tripKm: number | null;
  pickup: string;
  dropoff: string;
  expiresAt: number | null;
};

function readObject(value: unknown): Record<string, unknown> | null {
  if (typeof value === "string") {
    try {
      return readObject(JSON.parse(value));
    } catch {
      return null;
    }
  }
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

const num = (value: unknown): number | null => {
  const n = typeof value === "string" && value.trim() ? Number(value) : typeof value === "number" ? value : NaN;
  return Number.isFinite(n) ? n : null;
};
const text = (value: unknown): string => (typeof value === "string" ? value : "");

export function popupPushCard(payload: unknown): PushCard | null {
  const top = readObject(payload);
  if (!top || "actionIdentifier" in top) return null;
  const inner = readObject(top.data);
  for (const c of [readObject(inner?.dataString), readObject(inner?.body), inner, readObject(top.body), top]) {
    if (!c || c.type !== "ride_popup" || typeof c.rideId !== "string" || !c.rideId) continue;
    const kind = c.popup === "offline" || c.popup === "nudge" ? c.popup : "request";
    const fareNgn = num(c.riderOfferNgn);
    if (fareNgn == null) return null;
    const expires = typeof c.expiresAt === "string" ? Date.parse(c.expiresAt) : NaN;
    return {
      rideId: c.rideId,
      kind,
      heading: text(c.heading) || (kind === "request" ? "New ride request" : "New ride near you"),
      fareNgn,
      pickupKm: num(c.pickupKm),
      pickupEtaSec: num(c.pickupEtaSec),
      tripKm: num(c.tripKm),
      pickup: text(c.pickupAddress),
      dropoff: text(c.destinationAddress),
      expiresAt: Number.isFinite(expires) ? expires : null,
    };
  }
  return null;
}

/** How long a pushed card stays: until the request closes, or a minute for the offline alert and the nudge. */
export function pushCardMs(card: PushCard, now: number): number {
  if (card.expiresAt != null) return card.expiresAt - now;
  return 60_000;
}

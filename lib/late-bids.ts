/**
 * Bid again (Timi, 30 Nov 2026): a search that ended stays open to a driver's bid until it is taken, the rider cancels
 * it, or the rider searches again. The server decides (Wheelers-Backend rides/late-bids.ts); this is the shapes, read
 * safely (an older server has none of it), and the words. No phone APIs here.
 */
import type { RideOffer } from '@/lib/driver-session-reducer';
import { pricingVersionOf } from '@/lib/ride-fees';
import { parseTripDetails, type TripDetails } from '@/lib/trip-details';

export type EndedState = 'open' | 'searching' | 'taken' | 'cancelled';
type Place = { lat: number; lng: number; address: string };
export type EndedRequest = {
  rideId: string;
  state: EndedState;
  pickupArea: string;
  destArea: string;
  riderOfferNgn: number | null;
  yourBidNgn: number | null;
  sent: boolean;
  endedAt: string | null;
  distanceKm: number | null;
  offer: { riderId: string; pickup: Place; destination: Place; fareEstimateNgn: number; plannedDistanceKm: number | null; plannedDurationSeconds: number | null; pricingVersion?: number; tripDetails?: TripDetails } | null;
};

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const STATES: readonly string[] = ['open', 'searching', 'taken', 'cancelled'];

function place(v: unknown): Place | null {
  const p = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const lat = num(p.lat);
  const lng = num(p.lng);
  return lat !== null && lng !== null ? { lat, lng, address: str(p.address) } : null;
}

export function parseEnded(body: unknown): { enabled: boolean; items: EndedRequest[] } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const items: EndedRequest[] = [];
  for (const raw of Array.isArray(b.items) ? b.items : []) {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    if (!str(r.rideId) || !STATES.includes(str(r.state))) continue;
    const o = (r.offer && typeof r.offer === 'object' ? r.offer : null) as Record<string, unknown> | null;
    const pickup = o ? place(o.pickup) : null;
    const destination = o ? place(o.destination) : null;
    const fare = o ? num(o.fareEstimateNgn) : null;
    items.push({
      rideId: str(r.rideId),
      state: str(r.state) as EndedState,
      pickupArea: str(r.pickupArea) || 'nearby',
      destArea: str(r.destArea) || 'nearby',
      riderOfferNgn: num(r.riderOfferNgn),
      yourBidNgn: num(r.yourBidNgn),
      sent: r.sent === true,
      endedAt: str(r.endedAt) || null,
      distanceKm: num(r.distanceKm),
      offer: o && pickup && destination && fare !== null && str(o.riderId)
        ? { riderId: str(o.riderId), pickup, destination, fareEstimateNgn: fare, plannedDistanceKm: num(o.plannedDistanceKm), plannedDurationSeconds: num(o.plannedDurationSeconds), pricingVersion: num(o.pricingVersion) ?? undefined, tripDetails: parseTripDetails(o.tripDetails) }
        : null,
    });
  }
  return { enabled: b.enabled === true, items };
}

/** What can be bid on first, then the stories; newest first in each. `live`: rides already on the Live side. */
export function endedInOrder(items: EndedRequest[], live: ReadonlySet<string>, dismissed: ReadonlySet<string>): EndedRequest[] {
  const open = (r: EndedRequest) => (r.state === 'open' || r.state === 'searching') && r.offer !== null;
  return items
    .filter((r) => !live.has(r.rideId) && !dismissed.has(r.rideId))
    .sort((a, b) => Number(open(b)) - Number(open(a)) || Date.parse(b.endedAt ?? '') - Date.parse(a.endedAt ?? '') || 0);
}

const naira = (n: number) => `₦${Math.round(n).toLocaleString('en-NG')}`;

export function endedTitle(r: EndedRequest): string {
  if (r.state === 'taken') return 'Taken by another driver';
  if (r.state === 'cancelled') return 'Rider cancelled';
  if (r.state === 'searching') return 'Rider is searching again';
  return r.sent ? 'Sent to the rider' : r.yourBidNgn !== null ? 'No answer' : 'Ended';
}

export function endedPrices(r: EndedRequest): string {
  const rider = r.riderOfferNgn !== null ? `Rider ${naira(r.riderOfferNgn)}` : '';
  const you = r.yourBidNgn !== null ? `You ${naira(r.yourBidNgn)}` : '';
  return [rider, you].filter(Boolean).join(' · ');
}

/** "2 min ago", "3 hr ago", "2 days ago". */
export function endedAgo(endedAt: string | null, now: number): string {
  const ms = endedAt ? now - Date.parse(endedAt) : NaN;
  if (!Number.isFinite(ms)) return '';
  const min = Math.max(0, Math.floor(ms / 60_000));
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} hr ago`;
  const days = Math.floor(hr / 24);
  return days === 1 ? '1 day ago' : `${days} days ago`;
}

/** The one button: bid, or why not now. Null: nothing to bid on. */
export function bidAgainButton(r: EndedRequest, driver: { onTrip: boolean; online: boolean }): { title: string; disabled: boolean } | null {
  if ((r.state !== 'open' && r.state !== 'searching') || !r.offer) return null;
  if (driver.onTrip) return { title: 'Finish your trip first', disabled: true };
  if (!driver.online) return { title: 'Go online to bid', disabled: true };
  return { title: r.yourBidNgn !== null ? (r.sent ? 'Change bid' : 'Bid again') : 'Bid', disabled: false };
}

/** The bidding screen's request: marked late (the server takes a bid on an ended search only then), no clock of its own. */
export function lateRequest(r: EndedRequest, now: number): RideOffer | null {
  if (!r.offer || (r.state !== 'open' && r.state !== 'searching')) return null;
  return {
    rideId: r.rideId,
    riderId: r.offer.riderId,
    pickup: r.offer.pickup,
    destination: r.offer.destination,
    stops: [],
    fareEstimateNgn: r.offer.fareEstimateNgn,
    riderOfferNgn: r.riderOfferNgn ?? undefined,
    pricingVersion: pricingVersionOf(r.offer.pricingVersion),
    plannedDistanceKm: r.offer.plannedDistanceKm ?? undefined,
    plannedDurationSeconds: r.offer.plannedDurationSeconds ?? undefined,
    tripDetails: r.offer.tripDetails,
    expiresAt: new Date(now).toISOString(),
    receivedAtMs: now,
    late: true,
    yourLastBidNgn: r.yourBidNgn ?? undefined,
  };
}

/**
 * Late bids this phone still shows as waiting that the server does not have (refused, taken, closed): their cards go.
 * One sent in the last 15 s may not have reached it yet.
 */
export function refusedLateBids(
  items: EndedRequest[],
  bids: Record<string, { offer: { late?: boolean }; outcome?: string; acceptedAt?: string; payingAt?: string; sentAt: string }>,
  now: number,
): string[] {
  return items
    .filter((r) => {
      const bid = bids[r.rideId];
      return bid?.offer.late === true && !bid.outcome && !bid.acceptedAt && !bid.payingAt && now - Date.parse(bid.sentAt) > 15_000
        && (r.state === 'taken' || r.state === 'cancelled' || (r.state === 'open' && !r.sent));
    })
    .map((r) => r.rideId);
}

/* ── the rider ── */

export type LateOffer = {
  bidId: string; driverId: string; driverName: string; driverRating: number; vehicle: string; priceNgn: number; etaMin: number;
  driverPhotoUrl: string | null; driverPhotoKey: string | null;
};
export type LateView = { rideId: string; pickupAddress: string; destAddress: string; searchedAt: string; offers: LateOffer[] };

export function parseLate(body: unknown): LateView | null {
  const late = (body && typeof body === 'object' ? (body as Record<string, unknown>).late : null) as Record<string, unknown> | null;
  if (!late || typeof late !== 'object' || !str(late.rideId)) return null;
  const offers: LateOffer[] = [];
  for (const raw of Array.isArray(late.offers) ? late.offers : []) {
    const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const priceNgn = num(o.priceNgn);
    if (!str(o.bidId) || priceNgn === null) continue;
    offers.push({
      bidId: str(o.bidId), driverId: str(o.driverId), driverName: str(o.driverName) || 'Driver', driverRating: num(o.driverRating) ?? 5,
      vehicle: str(o.vehicle), priceNgn, etaMin: num(o.etaMin) ?? 1, driverPhotoUrl: str(o.driverPhotoUrl) || null, driverPhotoKey: str(o.driverPhotoKey) || null,
    });
  }
  return offers.length ? { rideId: str(late.rideId), pickupAddress: str(late.pickupAddress), destAddress: str(late.destAddress), searchedAt: str(late.searchedAt), offers } : null;
}

/** "searched 2 hr ago" */
export const searchedLine = (late: LateView, now: number) => {
  const ago = endedAgo(late.searchedAt, now);
  return ago ? `You searched ${ago}` : '';
};

/* A driver bid on this rider's ended search (the socket): whoever shows it reads it again. */
const listeners = new Set<() => void>();
export function lateOfferArrived(): void {
  for (const listener of [...listeners]) listener();
}
export function onLateOffer(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

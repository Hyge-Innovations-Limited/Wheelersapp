/**
 * The driver session's state machine, as pure functions.
 *
 * Everything the gateway can tell a driver — a new request, a bid answered, a
 * trip starting, ending or being cancelled — is a transition on
 * `DriverSessionState`. Keeping those transitions out of the React hook means
 * the whole bid → paid → matched flow can be exercised in a plain node test,
 * which is how the "bid card never updates after the rider pays" bug should
 * have been caught.
 */
import { parseFaceCheck, type DriverFaceCheck } from './driver-face-check';
import type { DriverActiveRide, RideEstimateWaypoint, RideRouteGeometry } from '@/lib/api';
import { outcomeFromServerStatus } from '@/lib/bid-card-state';
import { pricingVersionOf, type PricingVersion } from '@/lib/ride-fees';
import { parseTripDetails, type TripDetails } from '@/lib/trip-details';
import { DEFAULT_WAITING, parseWaiting, parseWaitingResult, type WaitingInfo, type WaitingResult } from '@/lib/waiting';
import { mergeGroup, parseDriverGroup, seatOf, updateSeat, type DriverGroupTrip } from '@/lib/driver-group';

export type DriverStatus =
  | 'offline'
  | 'online'
  | 'offered'
  | 'navigating'
  | 'arrived'
  | 'active'
  | 'completed';

export type RideOffer = {
  rideId: string;
  riderId: string;
  pickup: RideEstimateWaypoint;
  destination: RideEstimateWaypoint;
  stops: RideEstimateWaypoint[];
  fareEstimateNgn: number;
  /**
   * What the rider is actually offering right now. A rider counter-offer only
   * moves this field — fareEstimateNgn stays at the original estimate — so a
   * screen that reads fareEstimateNgn shows a stale price forever.
   */
  riderOfferNgn?: number;
  /**
   * The lowest bid the server will accept on this trip. Without it the app
   * could only guess, and a bid under the floor was typed, sent and bounced —
   * by which time the search had often closed.
   */
  minOfferNgn?: number;
  /** The base rate per km this fare was built on — shown on the card as sent, never typed into the app. */
  ratePerKmNgn?: number;
  /** Wheelers' booking fee, as an older server sent it. */
  bookingFeeNgn?: number;
  /**
   * Which rules this trip is priced under. 2 (since 10 Oct 2026): the driver
   * prices per km and the rider's fare carries VAT and the booking fee on top.
   */
  pricingVersion: PricingVersion;
  /** The highest fare a bid may come to on this trip, and the rates per km a bid may sit between. */
  maxOfferNgn?: number;
  minRatePerKmNgn?: number;
  maxRatePerKmNgn?: number;
  /**
   * This driver is still carrying a passenger: they were matched because the
   * pickup is near their drop-off. The card says so, and the distances above
   * are measured from that drop-off, not from where the car is now.
   */
  afterCurrentTrip?: boolean;
  /** A ride for later: the card says "Scheduled ride · 9:30 AM". */
  scheduled?: boolean;
  scheduledFor?: string;
  plannedDistanceKm?: number;
  plannedDurationSeconds?: number;
  /**
   * Driver→pickup at match time, from the backend. A seed for the live
   * "to pickup" card — screens recompute from the phone's own GPS when a fix
   * is available.
   */
  pickupDistanceKm?: number;
  pickupEtaSeconds?: number;
  expiresAt: string;
  /** When THIS device first saw the request — the ring window counts from here. */
  receivedAtMs?: number;
  /** The one auction clock — same instant as expiresAt, named for intent. */
  bidsCloseAt?: string;
  /** How this rider pays — a driver decides differently for cash. */
  paymentMethod?: string;
  /** The person asking: name + track record, not just coordinates. */
  riderName?: string;
  riderRating?: number;
  riderTripCount?: number;
  route?: RideRouteGeometry;
  /** Shared ride: several riders picked up and dropped along one route. */
  isGroupRide?: boolean;
  riderCount?: number;
  /** Parallel to `stops` — which waypoints are pickups vs drop-offs. */
  stopKinds?: ('pickup' | 'dropoff')[];
  /**
   * Group rides: each rider's own leg and seat offer. The driver negotiates
   * per seat — accept one rider's price, bid another — not on a lump sum.
   */
  groupMembers?: GroupSeat[];
  /** People, luggage, pet and the rider's note. Absent: booked without them. */
  tripDetails?: TripDetails;
  /** A ride for later from the feed's list (25 Dec 2026), not a live broadcast: quiet, replaced by each fetch. */
  listed?: boolean;
  /** Bid again on a search that ended (lib/late-bids.ts): its bid says so to the server; no clock, places are areas. */
  late?: boolean;
  yourLastBidNgn?: number;
};

export type GroupSeat = {
  rideId: string;
  riderId: string;
  pickup: RideEstimateWaypoint;
  dropoff: RideEstimateWaypoint;
  offerNgn: number;
};

export type DriverRide = {
  rideId: string;
  /** The short trip ID people use, e.g. WH-01234. */
  tripId?: string;
  riderId: string;
  pickup: RideEstimateWaypoint;
  destination: RideEstimateWaypoint;
  stops: RideEstimateWaypoint[];
  fareNgn: number;
  /** Which rules the fare was agreed under: what the driver is paid is worked from it. */
  pricingVersion: PricingVersion;
  plannedDistanceKm?: number;
  plannedDurationSeconds?: number;
  route?: RideRouteGeometry;
  startedAt?: string;
  completedAt?: string;
  completedFareNgn?: number;
  distanceKm?: number;
  durationSeconds?: number;
  riderPaid?: boolean;
  /** WALLET or CASH — a cash fare is collected in the car, not credited. */
  paymentMethod?: string;
  /** Paid from the rider's own Stellar wallet (15 Dec 2026): USDC or NGNC, to the driver's Stellar wallet. */
  stellarCoin?: string;
  riderPhone?: string;
  /** The rider's first name, for "Chat with Ada". Older servers leave it out. */
  riderName?: string;
  /** The face scan still to pass before Arrived (lib/driver-face-check.ts). Absent: none due. */
  faceCheck?: DriverFaceCheck;
  /** Start trip asks for the rider's 4-digit trip code. The code itself never comes to the driver. */
  tripCodeRequired?: boolean;
  liveDistanceKm?: number;
  /** The rider's last change to the route (final for the driver). Absent on older servers. */
  routeChange?: { change?: string; fareNgn?: number; key: string; at?: number };
  /** People, luggage, pet and the rider's note, for the pickup. Absent: booked without them. */
  tripDetails?: TripDetails;
  /** Waiting at the pickup: the server's terms and clock (from the snapshot), or this phone's Arrived until then. */
  waiting?: WaitingInfo;
  /** What the waiting came to, from the trip's completion: a line on the driver's sheet. */
  waitingResult?: WaitingResult | null;
  /** A group ride (lib/driver-group.ts): each rider's seat and every stop in order. Absent: a ride of one rider. */
  group?: DriverGroupTrip;
  /** A finished group ride: what the driver earned in all (the server's sum of every seat's payout). */
  groupEarnedNgn?: number;
};

/**
 * A bid the driver has sent, waiting on the rider. Snapshotted from the offer
 * at bid time because the offer card expires after 30s while the rider has
 * minutes to decide — by the time ride:matched arrives, the offer is usually
 * gone from the queue, and the match used to be silently dropped.
 */
export type PendingBid = {
  offer: RideOffer;
  amountNgn: number;
  sentAt: string;
  /**
   * The rider picked this bid and (on wallet rides) paid for it. Set from
   * `ride:offer_accepted`, which the gateway sends the moment the rider pays —
   * a beat before ride-service turns it into the `ride:matched` that starts
   * the trip. Without it the card kept saying "waiting for rider" over money
   * that had already moved.
   */
  acceptedAt?: string;
  agreedFareNgn?: number;
  riderPaid?: boolean;
  /** The rider pays this one in cash, in the car (18 Nov 2026). */
  paysCash?: boolean;
  /** The rider came back with a different price after this bid was sent. */
  counteredAt?: string;
  /**
   * How the bid ended without winning. Terminal cards stay on screen —
   * greyed, dismissible — instead of vanishing: work should end with an
   * outcome, never with disappearance.
   */
  outcome?: 'expired' | 'lost' | 'withdrawn';
  /** Why the search ended, when the server says (newer servers): "Rider cancelled", "Search ended", "Not chosen". */
  endReason?: SearchEndReason;
  resolvedAt?: string;
  /** The rider chose this bid and is adding money to pay for it. */
  payingAt?: string;
  /**
   * Newer servers: when the server says the payment started, and how long it
   * may last. `payingAt` is when THIS PHONE heard it; the card lapses at
   * payingAt + payingForMs. The phone's clock is never compared to the
   * server's end time, except the hydrate fallback when the server sends no
   * payingRemainingMs. Missing = an older server: nothing to expire on.
   */
  payingSince?: string;
  payingForMs?: number;
  /**
   * The rider declined every offer on the table, this one included. Not an
   * end: the search goes on, the card stays (red), the rider's next price
   * still lands on it, and a new bid from the driver makes it live again.
   */
  declinedAt?: string;
};

export type DriverSessionState = {
  status: DriverStatus;
  /**
   * Every live request, newest first. Offers used to be a single slot, so a
   * second request silently overwrote the first and the driver never knew it
   * existed — they only ever saw whichever one arrived last.
   */
  offers: RideOffer[];
  /** The offer currently open on screen. */
  currentOffer: RideOffer | null;
  currentRide: DriverRide | null;
  /** Bids sent and not yet answered, keyed by rideId. */
  pendingBids: Record<string, PendingBid>;
  /**
   * Requests that closed without the driver ever answering — expired, or
   * taken by another driver. They linger as grey cards instead of vanishing:
   * a timer running out is a UI event, not the silent death of the request.
   */
  missedOffers: MissedOffer[];
};

/** The `reason` newer servers put on ride:bid_timeout / ride:bid_lost. */
export type SearchEndReason = 'rider_cancelled' | 'timed_out' | 'booked_other';
export function searchEndReasonOf(value: unknown): SearchEndReason | undefined {
  return value === 'rider_cancelled' || value === 'timed_out' || value === 'booked_other' ? value : undefined;
}

/** The longest a "paying now" card may last on this phone, whatever the server sends. */
const PAYING_MAX_MS = 15 * 60_000;

/** How long the payment may last, from the server's own two timestamps (never against this phone's clock). */
export function payingDurationMs(since: unknown, until: unknown): number | undefined {
  if (typeof since !== 'string' || typeof until !== 'string') return undefined;
  const ms = Date.parse(until) - Date.parse(since);
  if (!Number.isFinite(ms) || ms <= 0) return undefined;
  return Math.min(ms, PAYING_MAX_MS);
}

type PayingInfo = { payingSince?: unknown; payingUntil?: unknown; payingRemainingMs?: unknown };

/**
 * How long the card may stay blue from receipt time `now`.
 * null = do not show blue; undefined = an older server gave no window (no local expiry, as before).
 * Newer servers send `payingRemainingMs`, counted on the server's clock when sent; 0 = already over.
 * Without it: since/until give the length; hydrate paths (a list read some time after the event)
 * also take until - now, whichever is shorter, and skip blue when nothing is left.
 */
function payingWindow(info: PayingInfo, now: number, hydrate: boolean): number | null | undefined {
  const rem = info.payingRemainingMs;
  if (typeof rem === 'number' && Number.isFinite(rem)) return rem <= 0 ? null : Math.min(rem, PAYING_MAX_MS);
  const dur = payingDurationMs(info.payingSince, info.payingUntil);
  if (!hydrate) return dur;
  if (!dur) return null;
  const left = Date.parse(info.payingUntil as string) - now;
  const w = Math.min(dur, left);
  return Number.isFinite(w) && w > 0 ? w : null;
}

/** A bid's paying fields after hearing the rider is paying, at receipt time `now`. */
function withPaying(bid: PendingBid, info: PayingInfo, now: number, hydrate = false): PendingBid {
  const win = payingWindow(info, now, hydrate);
  if (win === null) return withoutPaying(bid);
  const hasRemaining = typeof info.payingRemainingMs === 'number';
  const since = typeof info.payingSince === 'string' ? info.payingSince : undefined;
  // Without remainingMs: re-sent with a moved end, the spell began when we first heard it.
  const sameSpell = !hasRemaining && bid.payingAt && since && bid.payingSince === since;
  return {
    ...bid,
    payingAt: sameSpell ? bid.payingAt : new Date(now).toISOString(),
    payingSince: win && since ? since : undefined,
    payingForMs: win,
  };
}

/** The card stops saying "paying" (back to waiting). */
function withoutPaying(bid: PendingBid): PendingBid {
  return { ...bid, payingAt: undefined, payingSince: undefined, payingForMs: undefined };
}

/** The server's reason a payment ended, as how the card ends (undefined = back to waiting). */
function payingEndOutcome(reason: unknown): { outcome: 'lost' | 'expired'; endReason: SearchEndReason } | undefined {
  if (reason === 'other_chosen') return { outcome: 'lost', endReason: 'booked_other' };
  if (reason === 'cancelled') return { outcome: 'expired', endReason: 'rider_cancelled' };
  if (reason === 'search_ended') return { outcome: 'expired', endReason: 'timed_out' };
  return undefined;
}

export type MissedOfferReason = 'expired' | 'taken' | 'cancelled';
export type MissedOffer = { offer: RideOffer; missedAt: number; reason: MissedOfferReason };
/** Missed cards are a rear-view mirror, not a backlog — keep the last few. */
export const MISSED_OFFER_CAP = 5;

export const defaultDriverSession: DriverSessionState = {
  status: 'offline',
  offers: [],
  currentOffer: null,
  currentRide: null,
  pendingBids: {},
  missedOffers: [],
};

// ── Payload parsing ────────────────────────────────────────────────────────

export function getString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

export function getNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function getRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function parseWaypoint(value: unknown): RideEstimateWaypoint | null {
  const record = getRecord(value);
  if (!record) return null;
  const lat = getNumber(record.lat);
  const lng = getNumber(record.lng);
  const address = getString(record.address);
  if (lat === undefined || lng === undefined || !address) return null;
  return { lat, lng, address };
}

export function parseWaypointList(value: unknown): RideEstimateWaypoint[] {
  if (!Array.isArray(value)) return [];
  return value.map(parseWaypoint).filter((w): w is RideEstimateWaypoint => w !== null);
}

/** Drops requests whose bid window has already closed. */
export function pruneExpiredOffers(offers: RideOffer[], now: number = Date.now()): RideOffer[] {
  return offers.filter((offer) => {
    const expiresMs = new Date(offer.expiresAt).getTime();
    return !Number.isFinite(expiresMs) || expiresMs > now;
  });
}

/**
 * The siren is a doorbell, not a fire alarm: a request rings for this long,
 * then goes quiet — while the request itself stays biddable for its full
 * backend TTL (90s). Two different clocks on purpose.
 */
export const RING_WINDOW_MS = 30_000;

/**
 * How long a run-out request stays BIDDABLE after its clock ends. The
 * countdown ending is a UI event, not the death of the request: until the
 * backend says taken/closed (bid_lost / bid_timeout / cancelled), the card
 * stays in Active — greyed, but with working buttons. Only after this grace
 * does it become a tombstone.
 */
export const STALE_OFFER_LINGER_MS = 10 * 60_000;

/** Past its advertised window but not yet gone — greyed, still actionable. */
export function isOfferStale(offer: RideOffer, now: number = Date.now()): boolean {
  const expiresMs = new Date(offer.expiresAt).getTime();
  return Number.isFinite(expiresMs) && expiresMs <= now;
}

/** When the audible alert for this request must stop (never past its expiry). */
export function ringDeadlineMs(offer: RideOffer): number {
  const ringEnd = (offer.receivedAtMs ?? 0) + RING_WINDOW_MS;
  const expiresMs = new Date(offer.expiresAt).getTime();
  return Number.isFinite(expiresMs) ? Math.min(ringEnd, expiresMs) : ringEnd;
}

/**
 * Splits the queue into what's still live and what quietly ran out. An
 * expired request the driver never answered becomes a missed card — answered
 * ones already live on as bid cards, so they are simply dropped here.
 * Lingered-out missed cards leave at the same time. Identity-stable when
 * nothing changed.
 */
export function harvestOffers(
  prev: DriverSessionState,
  now: number,
): { offers: RideOffer[]; missedOffers: MissedOffer[] } {
  const live: RideOffer[] = [];
  const newlyMissed: MissedOffer[] = [];
  for (const offer of prev.offers) {
    const expiresMs = new Date(offer.expiresAt).getTime();
    // A stale offer stays in the queue (biddable from Active) for its whole
    // linger — only a request that outlived even that becomes a tombstone.
    if (!Number.isFinite(expiresMs) || expiresMs + STALE_OFFER_LINGER_MS > now) {
      live.push(offer);
    } else if (!prev.pendingBids[offer.rideId]) {
      newlyMissed.push({ offer, missedAt: now, reason: 'expired' });
    }
  }
  const kept = prev.missedOffers.filter((m) => now - m.missedAt < RESOLVED_BID_LINGER_MS);
  const missedOffers =
    newlyMissed.length === 0 && kept.length === prev.missedOffers.length
      ? prev.missedOffers
      : [...newlyMissed, ...kept].slice(0, MISSED_OFFER_CAP);
  return {
    offers: live.length === prev.offers.length ? prev.offers : live,
    missedOffers,
  };
}

/**
 * The driver tapped a request card — fresh, stale, or even a missed
 * tombstone. Tapping must never delete: a missed card revives into the
 * queue (still biddable) instead of being pruned out from under the tap.
 */
export function selectOfferState(prev: DriverSessionState, rideId: string): DriverSessionState {
  const queued = prev.offers.find((offer) => offer.rideId === rideId);
  const revived = queued ?? prev.missedOffers.find((m) => m.offer.rideId === rideId)?.offer;
  if (!revived) return prev;
  return {
    ...prev,
    offers: queued ? prev.offers : [...prev.offers, revived],
    missedOffers: queued
      ? prev.missedOffers
      : prev.missedOffers.filter((m) => m.offer.rideId !== rideId),
    status: prev.currentRide ? prev.status : 'offered',
    currentOffer: revived,
  };
}

/**
 * Bring a persisted market snapshot back after a reload. The session used to
 * live only in memory, so a JS reload emptied the Active tab mid-auction.
 * Live state (anything that arrived over the socket since) wins over the
 * snapshot; the normal sweep then applies every linger rule.
 */
export function rehydrateMarket(
  prev: DriverSessionState,
  snapshot: unknown,
  now: number = Date.now(),
): DriverSessionState {
  const record = snapshot && typeof snapshot === 'object' ? (snapshot as Record<string, unknown>) : null;
  if (!record) return prev;

  const knownRides = new Set([
    ...prev.offers.map((offer) => offer.rideId),
    ...Object.keys(prev.pendingBids),
    ...prev.missedOffers.map((m) => m.offer.rideId),
    ...(prev.currentRide ? [prev.currentRide.rideId] : []),
  ]);

  const offers = Array.isArray(record.offers)
    ? (record.offers as RideOffer[]).filter(
        (offer) => offer?.rideId && !knownRides.has(offer.rideId),
      )
    : [];
  const missedOffers = Array.isArray(record.missedOffers)
    ? (record.missedOffers as MissedOffer[]).filter(
        (m) => m?.offer?.rideId && !knownRides.has(m.offer.rideId),
      )
    : [];
  const pendingBids: Record<string, PendingBid> = {};
  if (record.pendingBids && typeof record.pendingBids === 'object') {
    for (const [rideId, bid] of Object.entries(record.pendingBids as Record<string, PendingBid>)) {
      if (!knownRides.has(rideId) && bid?.offer) pendingBids[rideId] = bid;
    }
  }
  if (offers.length === 0 && missedOffers.length === 0 && Object.keys(pendingBids).length === 0) {
    return prev;
  }

  const merged: DriverSessionState = {
    ...prev,
    offers: [...prev.offers, ...offers],
    missedOffers: [...prev.missedOffers, ...missedOffers].slice(0, MISSED_OFFER_CAP),
    pendingBids: { ...pendingBids, ...prev.pendingBids },
  };
  return pruneExpiredBids(merged, now);
}

/** Matches BID_LIFETIME_MS: a bid still open on the server comes back as an
 *  open card after a reload for as long as it would have lived locally. */
const BID_BACKFILL_WINDOW_MS = 30 * 60_000;

/**
 * Rebuild bid cards from GET /drivers/me/bids — the server's memory of what
 * this driver had on the table, for when the local one was wiped (reinstall,
 * reload, new phone). Socket truth wins; records only fill gaps.
 */
export function hydrateBidRecords(
  prev: DriverSessionState,
  records: Array<{
    rideId: string;
    riderId?: string;
    amountNgn: number;
    status: string;
    createdAt: string;
    resolvedAt: string | null;
    /** Newer servers: the rider is paying for this bid right now. */
    payingSince?: string;
    payingUntil?: string;
    /** Newer servers: paying time left by the server's clock when sent (0 = over). */
    payingRemainingMs?: number;
    ride: {
      /** The ride's own status: a finished trip leaves nothing on the Active tab. */
      status?: string;
      pickupAddress: string;
      destAddress: string;
      riderOfferNgn: number | null;
      agreedFareNgn: number | null;
      fareEstimateNgn: number | null;
      pricingVersion?: number;
      /** A ride for later (newer servers, 25 Dec 2026): its bid stays until go-live, 15 min before pickup. */
      scheduledFor?: string | null;
    };
  }>,
  now: number = Date.now(),
): DriverSessionState {
  let pendingBids = prev.pendingBids;
  const TERMINAL = new Set(['EXPIRED', 'LOST', 'WITHDRAWN']);
  for (const rec of records) {
    if (!rec?.rideId) continue;
    const local = pendingBids[rec.rideId];
    // The trip was cancelled (by the rider, by this driver, by the system):
    // nothing to show. An ACCEPTED row used to come back here as a green
    // "Starting your trip…" for a trip that no longer existed.
    // A cancelled bid, or a trip that is over (completed or cancelled): nothing
    // to show. An ACCEPTED row of a finished trip used to come back as a green
    // "Starting your trip…" on the Active tab.
    if (rec.status === 'CANCELLED' || rec.ride?.status === 'COMPLETED' || rec.ride?.status === 'CANCELLED') {
      // A card that already says how it ended ("Rider cancelled", "Not chosen")
      // stays until it expires like any ended card; a reconnect made it vanish.
      // A bid sent on a search that had ended is still with the rider.
      const lateWaiting = local?.offer.late === true && rec.status === 'PENDING' && rec.ride?.status === 'CANCELLED';
      if (local && !local.outcome && !lateWaiting) {
        if (pendingBids === prev.pendingBids) pendingBids = { ...pendingBids };
        delete pendingBids[rec.rideId];
      }
      continue;
    }
    if (local) {
      // The server knows this bid ended; a local card still "waiting on
      // rider" is stale. Anything else about a known card stays as is.
      if (!local.outcome && TERMINAL.has(rec.status)) {
        if (pendingBids === prev.pendingBids) pendingBids = { ...pendingBids };
        pendingBids[rec.rideId] = {
          ...local,
          outcome: outcomeFromServerStatus(rec.status),
          resolvedAt: rec.resolvedAt ?? new Date(now).toISOString(),
        };
      } else if (!local.outcome && !local.declinedAt && !local.acceptedAt && rec.status === 'DECLINED') {
        // Missed the socket's "declined": the card still turns red.
        if (pendingBids === prev.pendingBids) pendingBids = { ...pendingBids };
        pendingBids[rec.rideId] = { ...withoutPaying(local), declinedAt: rec.resolvedAt ?? new Date(now).toISOString() };
      } else if (
        !local.outcome && !local.declinedAt && !local.acceptedAt && local.payingAt && local.payingForMs &&
        rec.status === 'PENDING' && !payingWindow(rec, now, true) &&
        now - Date.parse(local.payingAt) > 10_000
      ) {
        // The server has no payment open any more (the ended event was missed): drop the blue.
        if (pendingBids === prev.pendingBids) pendingBids = { ...pendingBids };
        pendingBids[rec.rideId] = withoutPaying(local);
      } else if (
        !local.outcome && !local.declinedAt && !local.acceptedAt && !local.payingAt &&
        rec.status === 'PENDING' && payingWindow(rec, now, true)
      ) {
        // Missed the socket's "paying": the card still turns blue.
        if (pendingBids === prev.pendingBids) pendingBids = { ...pendingBids };
        pendingBids[rec.rideId] = withPaying(local, rec, now, true);
      }
      continue;
    }
    if (prev.currentRide?.rideId === rec.rideId) continue;
    const createdMs = Date.parse(rec.createdAt);
    // A ride for later: open until go-live (15 min before pickup), however long ago the bid was sent.
    const pickupMs = rec.ride.scheduledFor ? Date.parse(rec.ride.scheduledFor) : NaN;
    const goLiveMs = Number.isFinite(pickupMs) ? pickupMs - 15 * 60_000 : NaN;
    const forLater = Number.isFinite(goLiveMs) && goLiveMs > now;
    if (!Number.isFinite(createdMs) || (!forLater && now - createdMs > BID_BACKFILL_WINDOW_MS)) continue;

    const offer: RideOffer = {
      rideId: rec.rideId,
      riderId: rec.riderId ?? '',
      pickup: { lat: 0, lng: 0, address: rec.ride.pickupAddress },
      destination: { lat: 0, lng: 0, address: rec.ride.destAddress },
      stops: [],
      fareEstimateNgn: rec.ride.fareEstimateNgn ?? rec.amountNgn,
      riderOfferNgn: rec.ride.riderOfferNgn ?? undefined,
      pricingVersion: pricingVersionOf(rec.ride.pricingVersion),
      expiresAt: new Date(forLater ? goLiveMs : createdMs + 90_000).toISOString(),
      receivedAtMs: createdMs,
      ...(forLater
        ? { scheduled: true, scheduledFor: rec.ride.scheduledFor ?? undefined, bidsCloseAt: new Date(goLiveMs).toISOString() }
        : {}),
    };
    let bid: PendingBid | null = null;
    if (rec.status === 'PENDING') {
      bid = { offer, amountNgn: rec.amountNgn, sentAt: rec.createdAt };
      if (payingWindow(rec, now, true)) bid = withPaying(bid, rec, now, true);
    } else if (rec.status === 'DECLINED') {
      bid = { offer, amountNgn: rec.amountNgn, sentAt: rec.createdAt, declinedAt: rec.resolvedAt ?? rec.createdAt };
    } else if (rec.status === 'ACCEPTED') {
      bid = {
        offer,
        amountNgn: rec.amountNgn,
        sentAt: rec.createdAt,
        acceptedAt: rec.resolvedAt ?? rec.createdAt,
        agreedFareNgn: rec.ride.agreedFareNgn ?? rec.amountNgn,
      };
    } else if (TERMINAL.has(rec.status)) {
      // The request is live again (re-sent): its old ended bid is not brought back over it.
      if (prev.offers.some((offer) => offer.rideId === rec.rideId)) continue;
      const resolvedMs = rec.resolvedAt ? Date.parse(rec.resolvedAt) : createdMs;
      if (now - resolvedMs > RESOLVED_BID_LINGER_MS) continue;
      bid = {
        offer,
        amountNgn: rec.amountNgn,
        sentAt: rec.createdAt,
        outcome: outcomeFromServerStatus(rec.status),
        resolvedAt: rec.resolvedAt ?? rec.createdAt,
      };
    }
    if (!bid) continue;
    if (pendingBids === prev.pendingBids) pendingBids = { ...pendingBids };
    pendingBids[rec.rideId] = bid;
  }
  if (pendingBids === prev.pendingBids) return prev;
  return pruneExpiredBids({ ...prev, pendingBids }, now);
}

/** The driver read the missed card and swiped it away. */
export function dismissMissedOffer(prev: DriverSessionState, rideId: string): DriverSessionState {
  const missedOffers = prev.missedOffers.filter((m) => m.offer.rideId !== rideId);
  if (missedOffers.length === prev.missedOffers.length) return prev;
  return { ...prev, missedOffers };
}

/**
 * Where a backend ride status puts the driver in this session. Anything
 * before assignment isn't a trip yet; anything after completion is over.
 */
export function statusFromRideStatus(rideStatus: string | undefined): DriverStatus | null {
  switch (rideStatus) {
    case 'DRIVER_ASSIGNED':
    case 'DRIVER_EN_ROUTE':
      return 'navigating';
    case 'ARRIVED':
      return 'arrived';
    case 'IN_PROGRESS':
      return 'active';
    default:
      return null;
  }
}

/** Trip progress order — a sync must never move the driver backwards. */
const TRIP_STATUS_RANK: Record<DriverStatus, number> = {
  offline: 0,
  online: 1,
  offered: 2,
  navigating: 3,
  arrived: 4,
  active: 5,
  completed: 6,
};

function rideFromSnapshot(ride: DriverActiveRide): DriverRide {
  return {
    rideId: ride.rideId,
    tripId: ride.tripId ?? undefined,
    riderId: ride.riderId,
    pickup: ride.pickup,
    destination: ride.destination,
    stops: ride.stops ?? [],
    fareNgn: ride.agreedFareNgn,
    pricingVersion: pricingVersionOf(ride.pricingVersion),
    startedAt: ride.startedAt ?? undefined,
    riderPaid: ride.riderPaid,
    riderPhone: ride.riderPhone ?? undefined,
    riderName: ride.riderName ?? undefined,
    tripCodeRequired: ride.tripCodeRequired === true,
    faceCheck: parseFaceCheck(ride.faceCheck),
    tripDetails: parseTripDetails(ride.tripDetails),
    waiting: parseWaiting(ride.waiting),
    group: parseDriverGroup(ride.group),
  };
}

/**
 * A message about one rider's seat of the driver's group trip (its id, not the trip's): that seat moves, and the trip
 * only ever forward (the first Arrived and the first code move it on the server too). Null: not a seat message.
 */
function reduceGroupSeat(
  prev: DriverSessionState,
  type: string,
  payload: Record<string, unknown>,
  now: number,
): DriverSessionState | null {
  const ride = prev.currentRide;
  const group = ride?.group;
  const rideId = getString(payload.rideId);
  if (!ride || !group || !rideId || rideId === ride.rideId || !seatOf(group, rideId)) return null;
  const forward = (status: DriverStatus): DriverStatus =>
    TRIP_STATUS_RANK[prev.status] >= TRIP_STATUS_RANK[status] ? prev.status : status;
  const withSeat = (patch: Parameters<typeof updateSeat>[2], status?: DriverStatus, extra?: Partial<DriverRide>): DriverSessionState => ({
    ...prev,
    status: status ? forward(status) : prev.status,
    currentRide: { ...ride, ...extra, group: updateSeat(group, rideId, patch) },
  });

  switch (type) {
    case 'ride:arrived:ack': {
      const seat = seatOf(group, rideId);
      return withSeat({
        status: 'ARRIVED',
        waiting: seat?.waiting ?? { ...DEFAULT_WAITING, arrivedAtMs: now, stoppedAtMs: null, skewMs: 0 },
      }, 'arrived');
    }
    case 'ride:start:accepted':
    case 'ride:started':
      return withSeat({ status: 'IN_PROGRESS' }, 'active', { startedAt: ride.startedAt ?? new Date(now).toISOString() });
    case 'ride:end:accepted':
    case 'ride:completed':
      return withSeat({ status: 'COMPLETED' });
    case 'ride:cancelled':
      return withSeat({ status: 'CANCELLED' });
    case 'ride:group_update': {
      const seat = getString(payload.seat);
      if (seat === 'started') return withSeat({ status: 'IN_PROGRESS' }, 'active');
      if (seat === 'cancelled') return withSeat({ status: 'CANCELLED' });
      if (seat === 'dropped') {
        const earned = getNumber(payload.driverEarningsNgn);
        return withSeat({ status: 'COMPLETED', ...(earned != null ? { earnedNgn: earned } : {}) });
      }
      return prev;
    }
    default:
      return null;
  }
}

// ── Transitions ────────────────────────────────────────────────────────────

/**
 * A bid the driver just sent, remembered past the offer card's short life.
 * The ride also leaves the requests queue: one ride, one card — a request
 * you've answered lives on your bid card, never beside it as a duplicate.
 */
export function recordBid(
  prev: DriverSessionState,
  offer: RideOffer,
  amountNgn: number,
  sentAt: string = new Date().toISOString(),
): DriverSessionState {
  return {
    ...prev,
    offers: prev.offers.filter((queued) => queued.rideId !== offer.rideId),
    pendingBids: {
      ...prev.pendingBids,
      [offer.rideId]: { offer, amountNgn, sentAt },
    },
  };
}

/** Fallback bid lifetime when the offer carried no clock: 90s auction + grace. */
/**
 * How long an unresolved bid stays a live "waiting" card with no word from
 * the backend. A bid is money on the table until the RIDER acts — accepted,
 * chose someone else, cancelled — so this is deliberately long: it is a
 * backstop for dropped frames, not a clock the driver races.
 */
export const BID_LIFETIME_MS = 30 * 60_000;
/** An accepted-but-never-matched bid holds on longer — the resync will
 *  usually turn it into a trip; after this, it's genuinely dead. */
const ACCEPTED_BID_LIFETIME_MS = 10 * 60_000;
/** How long a resolved (expired/lost) card lingers, greyed, before leaving. */
export const RESOLVED_BID_LINGER_MS = 10 * 60_000;

/** When this bid's auction actually closes — the offer's own clock. */
export function bidDeadlineMs(bid: PendingBid): number {
  const base = new Date(bid.counteredAt ?? bid.sentAt).getTime();
  const ownLife = (Number.isFinite(base) ? base : 0) + BID_LIFETIME_MS;
  const clock = bid.offer.bidsCloseAt ?? bid.offer.expiresAt;
  const closes = new Date(clock).getTime();
  // Every bid gets AT LEAST its own lifetime from the moment it was sent.
  // A late bid on a stale request used to be born already past the offer's
  // clock — the next sweep flipped it straight to "Request ended" while the
  // rider had never even seen it. Backend truth (bid_lost / offer_accepted)
  // still resolves it earlier either way.
  if (Number.isFinite(closes)) return Math.max(closes + 15_000, ownLife);
  return ownLife;
}

/**
 * Client-side backstop for bids the backend never resolved — a dropped
 * ride:bid_timeout frame must not leave "waiting for rider" on screen
 * forever. An unresolved bid past its auction becomes a greyed 'expired'
 * card (never a silent disappearance); resolved cards leave after their
 * linger. Returns `prev` untouched when nothing changed.
 */
export function pruneExpiredBids(prev: DriverSessionState, now: number = Date.now()): DriverSessionState {
  const entries = Object.entries(prev.pendingBids);

  let changed = false;
  const next: Record<string, PendingBid> = {};
  for (const [rideId, bid] of entries) {
    if (bid.outcome) {
      const resolved = new Date(bid.resolvedAt ?? bid.sentAt).getTime();
      if (now - resolved >= RESOLVED_BID_LINGER_MS) { changed = true; continue; }
      next[rideId] = bid;
      continue;
    }
    if (bid.acceptedAt) {
      const base = new Date(bid.acceptedAt).getTime();
      if (now - base >= ACCEPTED_BID_LIFETIME_MS) { changed = true; continue; }
      next[rideId] = bid;
      continue;
    }
    if (bid.payingAt && bid.payingForMs) {
      // Newer servers: the card lapses on its own clock, receipt time + the length the server gave.
      // Until then the payment, not the auction clock, decides how long it stays.
      if (now - Date.parse(bid.payingAt) >= bid.payingForMs) {
        changed = true;
        next[rideId] = withoutPaying(bid);
        if (now >= bidDeadlineMs(bid)) next[rideId] = { ...next[rideId], outcome: 'expired', resolvedAt: new Date(now).toISOString() };
        continue;
      }
      next[rideId] = bid;
      continue;
    }
    if (now >= bidDeadlineMs(bid)) {
      changed = true;
      next[rideId] = { ...withoutPaying(bid), outcome: 'expired', resolvedAt: new Date(now).toISOString() };
      continue;
    }
    next[rideId] = bid;
  }
  const base = changed ? { ...prev, pendingBids: next } : prev;

  // Same sweep also retires run-out requests into missed cards, and clears a
  // current offer that no longer exists (the request screen watches this).
  const harvested = harvestOffers(base, now);
  if (harvested.offers === base.offers && harvested.missedOffers === base.missedOffers) {
    return base;
  }
  return {
    ...base,
    offers: harvested.offers,
    missedOffers: harvested.missedOffers,
    currentOffer:
      base.currentOffer && !base.currentOffer.late && !harvested.offers.some((o) => o.rideId === base.currentOffer?.rideId)
        ? null
        : base.currentOffer,
  };
}

/** The driver read the outcome and swiped it away. */
export function dismissBid(prev: DriverSessionState, rideId: string): DriverSessionState {
  if (!(rideId in prev.pendingBids)) return prev;
  const pendingBids = { ...prev.pendingBids };
  delete pendingBids[rideId];
  return { ...prev, pendingBids };
}

/**
 * Adopt the ride the backend says this driver is on (from
 * GET /drivers/me/rides/active). Returns `prev` untouched when the snapshot
 * describes nothing that is a live trip.
 */
export function applyActiveRideSnapshot(
  prev: DriverSessionState,
  ride: DriverActiveRide | null,
): DriverSessionState {
  if (!ride) return prev;
  const status = statusFromRideStatus(ride.rideStatus);
  if (!status) return prev;

  const sameRide = prev.currentRide?.rideId === ride.rideId;
  const nextStatus =
    sameRide && TRIP_STATUS_RANK[prev.status] > TRIP_STATUS_RANK[status] ? prev.status : status;
  const snapshot = rideFromSnapshot(ride);
  return {
    ...prev,
    status: nextStatus,
    offers: [],
    currentOffer: null,
    pendingBids: {},
    currentRide:
      sameRide && prev.currentRide
        ? {
            ...prev.currentRide,
            fareNgn: snapshot.fareNgn || prev.currentRide.fareNgn,
            riderPaid: prev.currentRide.riderPaid || snapshot.riderPaid,
            riderPhone: prev.currentRide.riderPhone ?? snapshot.riderPhone,
            riderName: prev.currentRide.riderName ?? snapshot.riderName,
            tripCodeRequired: snapshot.tripCodeRequired,
            faceCheck: snapshot.faceCheck,
            startedAt: prev.currentRide.startedAt ?? snapshot.startedAt,
            tripDetails: snapshot.tripDetails ?? prev.currentRide.tripDetails,
            // The server's clock wins over the one this phone started at Arrived.
            waiting: snapshot.waiting ?? prev.currentRide.waiting,
            group: mergeGroup(prev.currentRide.group, snapshot.group),
          }
        : snapshot,
  };
}

/** A request card from a `ride:offer` payload (the socket's, or a listed ride's from the feed). Null without a route. */
export function parseRideOfferPayload(payload: Record<string, unknown>, now: number): RideOffer | null {
  const pickup = parseWaypoint(payload.pickup);
  const destination = parseWaypoint(payload.destination);
  if (!pickup || !destination) return null;
  return {
    rideId: getString(payload.rideId) ?? '',
    riderId: getString(payload.riderId) ?? '',
    pickup,
    destination,
    stops: parseWaypointList(payload.stops),
    fareEstimateNgn: getNumber(payload.fareEstimateNgn) ?? 0,
    riderOfferNgn: getNumber(payload.riderOfferNgn),
    minOfferNgn: getNumber(payload.minOfferNgn),
    ratePerKmNgn: getNumber(payload.ratePerKmNgn),
    bookingFeeNgn: getNumber(payload.bookingFeeNgn),
    pricingVersion: pricingVersionOf(payload.pricingVersion),
    maxOfferNgn: getNumber(payload.maxOfferNgn),
    minRatePerKmNgn: getNumber(payload.minRatePerKmNgn),
    maxRatePerKmNgn: getNumber(payload.maxRatePerKmNgn),
    afterCurrentTrip: payload.afterCurrentTrip === true,
    scheduled: payload.scheduled === true,
    scheduledFor: typeof payload.scheduledFor === 'string' ? payload.scheduledFor : undefined,
    plannedDistanceKm: getNumber(payload.plannedDistanceKm),
    plannedDurationSeconds: getNumber(payload.plannedDurationSeconds),
    pickupDistanceKm: getNumber(payload.pickupDistanceKm),
    pickupEtaSeconds: getNumber(payload.pickupEtaSeconds),
    expiresAt: getString(payload.expiresAt) ?? '',
    receivedAtMs: now,
    bidsCloseAt: getString(payload.bidsCloseAt),
    paymentMethod: getString(payload.paymentMethod),
    riderName: getString(payload.riderName),
    riderRating: getNumber(payload.riderRating),
    riderTripCount: getNumber(payload.riderTripCount),
    route: payload.route as RideRouteGeometry | undefined,
    isGroupRide: payload.isGroupRide === true,
    riderCount: getNumber(payload.riderCount),
    stopKinds: Array.isArray(payload.stopKinds)
      ? payload.stopKinds.filter(
          (k): k is 'pickup' | 'dropoff' => k === 'pickup' || k === 'dropoff',
        )
      : undefined,
    groupMembers:
      Array.isArray(payload.groupMembers) && payload.groupMembers.length > 0
        ? (payload.groupMembers as GroupSeat[])
        : undefined,
    tripDetails: parseTripDetails(payload.tripDetails),
  };
}

/**
 * Rides for later still listed near the driver (GET /drivers/me/scheduled-requests, 25 Dec 2026), into the normal
 * request feed. Quiet: no ring and not on Home (as if already rung), the screen is never taken over. A live request
 * for the same ride (its search woken) and a ride already bid on keep their own cards; a listed ride no longer
 * listed (taken, cancelled, gone live) leaves.
 */
export function mergeListedOffers(prev: DriverSessionState, items: unknown[], now: number = Date.now()): DriverSessionState {
  const listed: RideOffer[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const offer = parseRideOfferPayload(item as Record<string, unknown>, now);
    if (!offer || !offer.rideId || offer.scheduled !== true) continue;
    if (prev.pendingBids[offer.rideId] && !prev.pendingBids[offer.rideId].outcome) continue;
    listed.push({ ...offer, listed: true, receivedAtMs: 0 });
  }
  const live = prev.offers.filter((offer) => !offer.listed);
  const liveIds = new Set(live.map((offer) => offer.rideId));
  const fresh = listed.filter((offer) => !liveIds.has(offer.rideId));
  const before = prev.offers.filter((offer) => offer.listed);
  const same =
    before.length === fresh.length &&
    before.every((offer, index) => {
      const next = fresh[index];
      return next && next.rideId === offer.rideId && next.riderOfferNgn === offer.riderOfferNgn && next.expiresAt === offer.expiresAt;
    });
  if (same) return prev;
  return { ...prev, offers: [...live, ...fresh] };
}

/**
 * Apply one gateway message. Returns the next state, or `null` when the
 * message is not a session transition (errors, chat, wallet pings) — the
 * caller handles those.
 */
export function reduceDriverSession(
  prev: DriverSessionState,
  type: string,
  payload: Record<string, unknown>,
  now: number = Date.now(),
): DriverSessionState | null {
  if (type === 'ride:offer') {
    const incoming = parseRideOfferPayload(payload, now);
    if (!incoming) return prev;

    // A re-broadcast for a ride we've already BID on is the rider talking
    // back (usually a counter-offer). It updates the bid card — it must
    // never reappear in the requests queue as a seemingly new job.
    // A declined bid is still a live card: the re-send updates it (still red),
    // and it never comes back to Home as a new request.
    const existingBid = prev.pendingBids[incoming.rideId];
    if (existingBid && !existingBid.outcome) {
      const previousAsk = existingBid.offer.riderOfferNgn ?? existingBid.offer.fareEstimateNgn;
      const nextAsk = incoming.riderOfferNgn ?? incoming.fareEstimateNgn;
      const harvestedForBid = harvestOffers(prev, now);
      return {
        ...prev,
        offers: harvestedForBid.offers.filter((queued) => queued.rideId !== incoming.rideId),
        missedOffers: harvestedForBid.missedOffers,
        currentOffer:
          prev.currentOffer?.rideId === incoming.rideId ? incoming : prev.currentOffer,
        pendingBids: {
          ...prev.pendingBids,
          [incoming.rideId]: {
            ...existingBid,
            offer: incoming,
            counteredAt:
              nextAsk !== previousAsk ? new Date(now).toISOString() : existingBid.counteredAt,
          },
        },
      };
    }

    // A request whose old bid card has already ended (expired, lost, the
    // rider cancelled) is live again: the old card goes, so the request shows
    // (and its alert fires) instead of hiding behind a finished story.
    const pendingAfterRevival =
      existingBid && existingBid.outcome
        ? Object.fromEntries(Object.entries(prev.pendingBids).filter(([rideId]) => rideId !== incoming.rideId))
        : prev.pendingBids;

    // Same rideId means a re-priced version of a request already in the
    // queue, so it replaces that entry rather than adding a duplicate.
    const harvested = harvestOffers(prev, now);
    const others = harvested.offers.filter((queued) => queued.rideId !== incoming.rideId);
    const offers = [incoming, ...others];
    // A re-broadcast revives a request that had gone missed — it's live again.
    const missedOffers = harvested.missedOffers.filter(
      (m) => m.offer.rideId !== incoming.rideId,
    );

    // Don't yank the driver off a request they're reading. Only take over
    // the screen when nothing is open, or when this update is for the very
    // request they're looking at.
    const keepsCurrent =
      prev.currentOffer !== null && prev.currentOffer.rideId !== incoming.rideId;

    return {
      ...prev,
      status: prev.currentRide ? prev.status : 'offered',
      offers,
      missedOffers,
      pendingBids: pendingAfterRevival,
      currentOffer: keepsCurrent ? prev.currentOffer : incoming,
    };
  }

  if (type === 'driver:accept:accepted') {
    // Bid sent — stay on the offer screen, wait for rider to accept
    return { ...prev, status: 'offered' };
  }

  if (type === 'ride:matched') {
    // Rider accepted (and paid) — now navigate to pickup. Also arrives as a
    // resync on every reconnect while a trip is assigned, in which case
    // rideStatus tells us how far along the trip already is.
    const matchedRideId = getString(payload.rideId);
    const offer =
      (matchedRideId
        ? (prev.currentOffer?.rideId === matchedRideId ? prev.currentOffer : undefined) ??
          prev.offers.find((queued) => queued.rideId === matchedRideId) ??
          prev.pendingBids[matchedRideId]?.offer
        : prev.currentOffer) ?? null;

    // The gateway ships the route with the match, so the trip can be rebuilt
    // even when the offer card is long gone (expired, app restarted mid-bid,
    // socket down when the rider paid).
    const payloadPickup = parseWaypoint(payload.pickup);
    const payloadDestination = parseWaypoint(payload.destination);

    const rideId = matchedRideId ?? offer?.rideId;
    const riderId = getString(payload.riderId) ?? offer?.riderId;
    const pickup = payloadPickup ?? offer?.pickup;
    const destination = payloadDestination ?? offer?.destination;

    if (!rideId || !riderId || !pickup || !destination) {
      console.warn('[driver-session] ride:matched for unknown ride', matchedRideId);
      return prev;
    }

    const incomingStatus = statusFromRideStatus(getString(payload.rideStatus)) ?? 'navigating';
    const sameRide = prev.currentRide?.rideId === rideId;
    // A resync never drags an in-progress trip backwards: the DB write for
    // "arrived"/"started" can trail the socket ack by a moment.
    const status =
      sameRide && TRIP_STATUS_RANK[prev.status] > TRIP_STATUS_RANK[incomingStatus]
        ? prev.status
        : incomingStatus;

    const riderPaid =
      payload.riderPaid === true ||
      prev.pendingBids[rideId]?.riderPaid === true ||
      (sameRide && prev.currentRide?.riderPaid === true);

    return {
      ...prev,
      status,
      // Taking this ride drops every other request — the driver is busy.
      offers: [],
      currentOffer: null,
      pendingBids: {},
      currentRide: {
        ...(sameRide ? prev.currentRide : null),
        rideId,
        tripId: getString(payload.tripId) ?? (sameRide ? prev.currentRide?.tripId : undefined),
        riderId,
        pickup,
        destination,
        stops:
          Array.isArray(payload.stops) && payload.stops.length > 0
            ? parseWaypointList(payload.stops)
            : offer?.stops ?? (sameRide ? prev.currentRide?.stops : undefined) ?? [],
        fareNgn:
          getNumber(payload.agreedFareNgn) ??
          (sameRide ? prev.currentRide?.fareNgn : undefined) ??
          offer?.fareEstimateNgn ??
          0,
        pricingVersion:
          payload.pricingVersion !== undefined
            ? pricingVersionOf(payload.pricingVersion)
            : offer?.pricingVersion ?? (sameRide ? prev.currentRide?.pricingVersion : undefined) ?? 1,
        plannedDistanceKm:
          offer?.plannedDistanceKm ?? (sameRide ? prev.currentRide?.plannedDistanceKm : undefined),
        plannedDurationSeconds:
          offer?.plannedDurationSeconds ??
          (sameRide ? prev.currentRide?.plannedDurationSeconds : undefined),
        route: offer?.route ?? (sameRide ? prev.currentRide?.route : undefined),
        startedAt: getString(payload.startedAt) ?? (sameRide ? prev.currentRide?.startedAt : undefined),
        riderPaid,
        paymentMethod:
          getString(payload.paymentMethod) ?? offer?.paymentMethod ?? (sameRide ? prev.currentRide?.paymentMethod : undefined),
        stellarCoin: getString(payload.stellarCoin) ?? (sameRide ? prev.currentRide?.stellarCoin : undefined),
        riderPhone: getString(payload.riderPhone) ?? (sameRide ? prev.currentRide?.riderPhone : undefined),
        riderName: getString(payload.riderName) ?? (sameRide ? prev.currentRide?.riderName : undefined),
        tripCodeRequired:
          typeof payload.tripCodeRequired === 'boolean'
            ? payload.tripCodeRequired
            : sameRide ? prev.currentRide?.tripCodeRequired : undefined,
        // The server's word on every ride:matched (a resync too): a scan still due, or none.
        faceCheck: parseFaceCheck(payload.faceCheck),
        tripDetails:
          parseTripDetails(payload.tripDetails) ?? offer?.tripDetails ?? (sameRide ? prev.currentRide?.tripDetails : undefined),
        // A group trip: its seats and stops come with the booking, so the group screen opens at once.
        group: mergeGroup(sameRide ? prev.currentRide?.group : undefined, parseDriverGroup(payload.group, now)),
      },
    };
  }

  if (type === 'ride:bid_withdrawn') {
    // The server pulled this bid (driver went stale, is on another trip, or
    // the bid was rejected). The card used to say "waiting on rider" for
    // half an hour.
    const rideId = getString(payload.rideId);
    if (!rideId) return prev;
    const bid = prev.pendingBids[rideId];
    if (!bid || bid.outcome) return prev;
    return {
      ...prev,
      pendingBids: {
        ...prev.pendingBids,
        [rideId]: { ...bid, outcome: 'withdrawn', resolvedAt: new Date(now).toISOString() },
      },
    };
  }

  if (type === 'ride:offer_accepted') {
    // The rider chose this bid and paid. ride:matched follows within a beat
    // (ride-service turns the acceptance into an assignment) — but the driver
    // should see "paid" now, not "waiting", and if the match never lands the
    // card still tells the truth.
    const rideId = getString(payload.rideId);
    if (!rideId) return prev;
    const bid = prev.pendingBids[rideId];
    if (!bid) return prev;
    return {
      ...prev,
      pendingBids: {
        ...prev.pendingBids,
        [rideId]: {
          ...bid,
          acceptedAt: new Date(now).toISOString(),
          agreedFareNgn: getNumber(payload.agreedFareNgn) ?? bid.amountNgn,
          // Wallet rides are held at acceptance; anything else is paid later.
          riderPaid: getString(payload.paymentMethod) !== 'CASH',
          paysCash: getString(payload.paymentMethod) === 'CASH',
        },
      },
    };
  }

  if (type === 'ride:bid_timeout' || type === 'ride:bid_lost') {
    // The auction ended without us — timed out, or the rider chose someone
    // else. The request leaves the queue; a bid we sent becomes a terminal
    // card that says WHY, instead of vanishing.
    const rideId = getString(payload.rideId);
    if (!rideId) return prev;
    const bid = prev.pendingBids[rideId];
    const hasOffer = prev.offers.some((queued) => queued.rideId === rideId);
    if (!bid && !hasOffer && prev.currentOffer?.rideId !== rideId) return prev;

    const pendingBids = { ...prev.pendingBids };
    // Newer servers say why: the rider cancelled, the search timed out, or
    // another driver was booked. Without it the card reads as it always did.
    const endReason = searchEndReasonOf(payload.reason);
    // A bid the rider had chosen ("paid") whose booking then fell through (the
    // server found this driver busy) is lost too, unless the trip is ours.
    const fellThrough = bid?.acceptedAt && type === 'ride:bid_lost' && prev.currentRide?.rideId !== rideId;
    // The rider cancelled the search: nothing left to see or bid on, the card goes.
    if (bid && !bid.acceptedAt && endReason === 'rider_cancelled') {
      delete pendingBids[rideId];
    } else if (bid && (!bid.acceptedAt || fellThrough)) {
      pendingBids[rideId] = {
        ...bid,
        acceptedAt: undefined,
        riderPaid: false,
        outcome: type === 'ride:bid_lost' ? 'lost' : 'expired',
        ...(endReason ? { endReason } : {}),
        resolvedAt: new Date(now).toISOString(),
      };
    }
    const missedReason: MissedOfferReason =
      endReason === 'rider_cancelled'
        ? 'cancelled'
        : endReason === 'booked_other'
          ? 'taken'
          : endReason === 'timed_out'
            ? 'expired'
            : type === 'ride:bid_lost' ? 'taken' : 'expired';
    const offers = prev.offers.filter((queued) => queued.rideId !== rideId);
    // A request the driver never answered doesn't vanish when the auction
    // closes — it becomes a missed card saying what happened to it. One the
    // rider cancelled just goes.
    const droppedOffer = prev.offers.find((queued) => queued.rideId === rideId);
    const missedOffers =
      droppedOffer && !bid && missedReason !== 'cancelled'
        ? (
            [
              {
                offer: droppedOffer,
                missedAt: now,
                reason: missedReason,
              },
              ...prev.missedOffers,
            ] satisfies MissedOffer[]
          ).slice(0, MISSED_OFFER_CAP)
        : prev.missedOffers;
    return {
      ...prev,
      offers,
      missedOffers,
      currentOffer: prev.currentOffer?.rideId === rideId ? offers[0] ?? null : prev.currentOffer,
      status: prev.currentRide
        ? prev.status
        : offers.length > 0 || prev.currentOffer?.rideId !== rideId
          ? prev.status
          : 'online',
      pendingBids,
    };
  }

  if (type === 'ride:bid_declined') {
    // The rider declined every offer: this card turns red, "Declined", and
    // stays. The search goes on — the driver can still send a new bid.
    const rideId = getString(payload.rideId);
    const bid = rideId ? prev.pendingBids[rideId] : undefined;
    if (!rideId || !bid || bid.acceptedAt || bid.outcome) return prev;
    return {
      ...prev,
      pendingBids: { ...prev.pendingBids, [rideId]: { ...withoutPaying(bid), declinedAt: new Date(now).toISOString() } },
    };
  }

  if (type === 'ride:rider_paying') {
    // The rider chose this bid and is adding money: "Rider accepted · paying now".
    const rideId = getString(payload.rideId);
    const bid = rideId ? prev.pendingBids[rideId] : undefined;
    if (!rideId || !bid || bid.acceptedAt || bid.outcome) return prev;
    return {
      ...prev,
      pendingBids: { ...prev.pendingBids, [rideId]: withPaying(bid, payload as PayingInfo, now) },
    };
  }

  if (type === 'ride:rider_paying_ended') {
    // The payment stopped. Back to waiting, unless the reason says the search is over for this driver.
    const rideId = getString(payload.rideId);
    const bid = rideId ? prev.pendingBids[rideId] : undefined;
    if (!rideId || !bid || bid.acceptedAt || bid.outcome || !bid.payingAt) return prev;
    if (payload.reason === 'declined') {
      return {
        ...prev,
        pendingBids: { ...prev.pendingBids, [rideId]: { ...withoutPaying(bid), declinedAt: new Date(now).toISOString() } },
      };
    }
    const ending = payingEndOutcome(payload.reason);
    if (ending?.endReason === 'rider_cancelled') {
      const { [rideId]: _cancelled, ...pendingBids } = prev.pendingBids;
      return { ...prev, pendingBids };
    }
    return {
      ...prev,
      pendingBids: {
        ...prev.pendingBids,
        [rideId]: ending
          ? { ...withoutPaying(bid), outcome: ending.outcome, endReason: ending.endReason, resolvedAt: new Date(now).toISOString() }
          : withoutPaying(bid),
      },
    };
  }

  if (type === 'ride:rider_paid') {
    const rideId = getString(payload.rideId);
    if (!rideId) return prev;
    const bid = prev.pendingBids[rideId];
    const isCurrent = prev.currentRide?.rideId === rideId;
    if (!bid && !isCurrent) return prev;
    return {
      ...prev,
      pendingBids: bid ? { ...prev.pendingBids, [rideId]: { ...bid, riderPaid: true } } : prev.pendingBids,
      currentRide:
        isCurrent && prev.currentRide ? { ...prev.currentRide, riderPaid: true } : prev.currentRide,
    };
  }

  if (type === 'driver:reject:accepted') {
    const rejectedRideId = getString(payload.rideId) ?? prev.currentOffer?.rideId;
    const harvestedOnReject = harvestOffers(prev, now);
    const offers = harvestedOnReject.offers.filter(
      (queued) => queued.rideId !== rejectedRideId,
    );

    // Rejecting one request should surface the next one waiting, not dump
    // the driver back to an empty home screen.
    return {
      ...prev,
      status: prev.currentRide ? prev.status : offers.length > 0 ? 'offered' : 'online',
      offers,
      missedOffers: harvestedOnReject.missedOffers,
      currentOffer: offers[0] ?? null,
    };
  }

  // One rider's seat of a group trip: never the trip's own arrival, start or end.
  const seatMove = reduceGroupSeat(prev, type, payload, now);
  if (seatMove) return seatMove;

  // Every seat of the group trip is done (rides/group-trip.ts seatFinished): with anyone dropped, the trip is complete;
  // with everyone gone before they got in, it is over like a cancelled one.
  if (type === 'ride:group_done') {
    const tripId = getString(payload.tripId);
    if (!prev.currentRide || prev.currentRide.rideId !== tripId) return prev;
    if ((getNumber(payload.ridersDropped) ?? 0) === 0) {
      return reduceDriverSession(prev, 'ride:cancelled', { rideId: tripId, cancelledBy: 'system' }, now);
    }
    const earned = getNumber(payload.earnedNgn);
    return {
      ...prev,
      status: 'completed',
      currentRide: {
        ...prev.currentRide,
        completedAt: new Date(now).toISOString(),
        completedFareNgn: getNumber(payload.faresNgn) ?? prev.currentRide.fareNgn,
        ...(earned !== undefined ? { groupEarnedNgn: earned } : {}),
      },
    };
  }

  if (type === 'ride:arrived:ack') {
    // The meter starts now on this phone; the next snapshot brings the server's own time and terms.
    const ride = prev.currentRide;
    return {
      ...prev,
      status: 'arrived',
      currentRide: ride && !ride.waiting
        ? { ...ride, waiting: { ...DEFAULT_WAITING, arrivedAtMs: now, stoppedAtMs: null, skewMs: 0 } }
        : ride,
    };
  }

  if (type === 'ride:start:accepted' || type === 'ride:started') {
    return {
      ...prev,
      status: 'active',
      currentRide: prev.currentRide
        ? {
            ...prev.currentRide,
            startedAt: getString(payload.startedAt) ?? new Date(now).toISOString(),
          }
        : prev.currentRide,
    };
  }

  if (type === 'ride:end:accepted' || type === 'ride:completed') {
    // The trip is over: its bid card ("Accepted · Starting your trip…") goes too.
    const endedRideId = getString(payload.rideId) ?? prev.currentRide?.rideId;
    const pendingBids = endedRideId && prev.pendingBids[endedRideId] ? { ...prev.pendingBids } : prev.pendingBids;
    if (endedRideId && pendingBids !== prev.pendingBids) delete pendingBids[endedRideId];
    return {
      ...prev,
      pendingBids,
      status: 'completed',
      currentRide: prev.currentRide
        ? {
            ...prev.currentRide,
            completedAt: getString(payload.completedAt) ?? new Date(now).toISOString(),
            completedFareNgn: getNumber(payload.fareNgn) ?? prev.currentRide.fareNgn,
            distanceKm: getNumber(payload.distanceKm),
            durationSeconds: getNumber(payload.durationSeconds),
            // Only the completion carries it (the end ack does not): kept once it came.
            waitingResult: parseWaitingResult(payload) ?? prev.currentRide.waitingResult ?? null,
            stellarCoin: getString(payload.stellarCoin) ?? prev.currentRide.stellarCoin,
          }
        : prev.currentRide,
    };
  }

  // The face scan passed: the trip goes on.
  if (type === 'ride:face_check:passed') {
    const rideId = getString(payload.rideId);
    if (!prev.currentRide || (rideId && rideId !== prev.currentRide.rideId)) return prev;
    return { ...prev, currentRide: { ...prev.currentRide, faceCheck: undefined } };
  }

  // Not the driver, no scan in time, or the check could not run: the ride went to another driver.
  if (type === 'ride:face_check:failed') {
    const rideId = getString(payload.rideId);
    if (!prev.currentRide || (rideId && rideId !== prev.currentRide.rideId)) return prev;
    return reduceDriverSession(prev, 'ride:cancelled', { rideId: prev.currentRide.rideId, cancelledBy: 'driver' }, now) ?? prev;
  }

  // ride:cancel:accepted is the gateway's ack of the driver's own cancel; the
  // broadcast ride:cancelled follows. Both mean the same thing here.
  if (type === 'ride:cancelled' || type === 'ride:cancel:accepted') {
    const cancelledRideId = getString(payload.rideId);
    // Only the cancelled ride leaves the queue; other live requests stay.
    const harvestedOnCancel = harvestOffers(prev, now);
    const offers = harvestedOnCancel.offers.filter(
      (queued) => queued.rideId !== cancelledRideId,
    );
    const missedAfterCancel = harvestedOnCancel.missedOffers.filter(
      (m) => m.offer.rideId !== cancelledRideId,
    );
    const cancelledCurrentRide = !cancelledRideId || prev.currentRide?.rideId === cancelledRideId;

    // A cancelled ride's bid card goes, whoever cancelled: nothing left to bid on.
    const pendingBids = { ...prev.pendingBids };
    if (cancelledRideId) delete pendingBids[cancelledRideId];

    // A cancel for another ride must not change the status of a trip still on screen.
    const tripStillOn = !cancelledCurrentRide && !!prev.currentRide;

    return {
      ...prev,
      status: tripStillOn ? prev.status : offers.length > 0 ? 'offered' : 'online',
      offers,
      missedOffers: missedAfterCancel,
      currentOffer:
        prev.currentOffer && prev.currentOffer.rideId !== cancelledRideId
          ? prev.currentOffer
          : offers[0] ?? null,
      currentRide: cancelledCurrentRide ? null : prev.currentRide,
      pendingBids,
    };
  }

  if (type === 'ride:gps_update') {
    if (!prev.currentRide) return prev;
    return {
      ...prev,
      currentRide: {
        ...prev.currentRide,
        liveDistanceKm: getNumber(payload.totalDistanceKm) ?? prev.currentRide.liveDistanceKm,
      },
    };
  }

  if (type === 'ride:route:updated') {
    if (!prev.currentRide) return prev;
    const payloadRideId = getString(payload.rideId);
    if (payloadRideId && payloadRideId !== prev.currentRide.rideId) return prev;
    const destination = parseWaypoint(payload.destination);
    const newFare = getNumber(payload.fareNgn);
    const change = getString(payload.change);
    const key = routeChangeKey(payload);
    // Same change again (redelivery): nothing to redo.
    if (change && prev.currentRide.routeChange?.key === key) return prev;
    return {
      ...prev,
      currentRide: {
        ...prev.currentRide,
        destination: destination ?? prev.currentRide.destination,
        stops: Array.isArray(payload.stops) ? parseWaypointList(payload.stops) : prev.currentRide.stops,
        plannedDistanceKm: getNumber(payload.plannedDistanceKm) ?? prev.currentRide.plannedDistanceKm,
        plannedDurationSeconds:
          getNumber(payload.plannedDurationSeconds) ?? prev.currentRide.plannedDurationSeconds,
        route: (payload.route as RideRouteGeometry | undefined) ?? prev.currentRide.route,
        fareNgn: newFare !== undefined && newFare > 0 ? newFare : prev.currentRide.fareNgn,
        // The line is for a named change only; any other update clears it.
        routeChange: change ? { change, fareNgn: newFare, key, at: now } : undefined,
      },
    };
  }

  return null;
}

/** Identifies one route change, so a redelivered event is told apart from a new one. */
export function routeChangeKey(payload: Record<string, unknown>): string {
  const dest = parseWaypoint(payload.destination);
  const stops = parseWaypointList(payload.stops);
  return [
    getString(payload.rideId) ?? '',
    getString(payload.change) ?? '',
    getNumber(payload.fareNgn) ?? '',
    dest ? `${dest.lat},${dest.lng}` : '',
    stops.map((w) => `${w.lat},${w.lng}`).join(';'),
  ].join('|');
}

/** One short line for the driver, e.g. "Stop added · ₦3,500". */
export function routeChangeLine(
  rc: { change?: string; fareNgn?: number; at?: number } | undefined,
  now: number = Date.now(),
): string | null {
  if (!rc || !rc.change) return null;
  if (rc.at !== undefined && now - rc.at > ROUTE_LINE_MS) return null;
  const words: Record<string, string> = {
    stop_added: 'Stop added',
    stop_removed: 'Stop removed',
    destination_changed: 'Destination changed',
    route_changed: 'Route changed',
  };
  const head = (rc.change && words[rc.change]) || 'Route changed';
  return rc.fareNgn !== undefined && rc.fareNgn > 0
    ? `${head} · ₦${Math.round(rc.fareNgn).toLocaleString('en-NG')}`
    : head;
}

export const ROUTE_LINE_MS = 60_000;

/**
 * The chime once per rider change: only for a named change, not the driver's own,
 * for this trip, and not on a redelivery of the last change.
 */
export function nextRouteChime(
  lastKey: string | null,
  payload: Record<string, unknown>,
  currentRideId?: string,
): { chime: boolean; key: string | null } {
  const rideId = getString(payload.rideId);
  if (!getString(payload.change) || payload.updatedBy === 'driver' || (rideId && currentRideId && rideId !== currentRideId)) {
    return { chime: false, key: lastKey };
  }
  const key = routeChangeKey(payload);
  return { chime: key !== lastKey, key };
}

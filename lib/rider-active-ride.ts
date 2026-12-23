import { parseGroupCounter, parseGroupFormed, parseGroupNote, parseGroupOffer, type GroupCounterAsk, type GroupFormed, type GroupOfferView } from '@/lib/group-offer';
import type { RiderActiveRideDetail } from '@/lib/api';
import { parseTripDetails, type TripDetails } from '@/lib/trip-details';
import { profileFrom, type DriverProfile } from '@/lib/driver-photo';
import { offersAfterServerList, type OfferEvent, type RideOffer } from '@/lib/ride-offers';
import { parseWaiting, parseWaitingResult, waitingLineForRider, type WaitingInfo } from '@/lib/waiting';
import { parseChecks, safetyFields, type TripSafety } from '@/lib/rider-safety';
import { parseRiderGroupTrip, type RiderGroupTrip } from '@/lib/rider-group-trip';
import { parseSearchSituation, type SearchSituation } from '@/lib/ride-search-status';

/**
 * The rider's trip as the server has it, turned into what the ride screen
 * shows: after a restart the app had forgotten the trip (and its trip code,
 * which the driver cannot start without). A search still open is restored
 * too, with the offers drivers have made, so a rider who closed the app comes
 * back to the drivers who answered and not to an empty home screen.
 */

const MATCHED = new Set(['DRIVER_ASSIGNED', 'DRIVER_EN_ROUTE', 'ARRIVED']);

export type RestoredOffer = DriverProfile & {
  driverId: string;
  driverUserId: string;
  counterOfferNgn: number;
  driverName: string;
  driverRating: number;
  vehiclePlate: string;
  vehicleModel: string;
  etaSeconds: number;
  distanceKm?: number;
  receivedAt: string;
};

export type RestoredRide = {
  rideId: string;
  /** The rider pays the driver in cash (18 Nov 2026). */
  paysCash?: boolean;
  status: 'bidding' | 'matched' | 'active';
  /** This ride was brought back from the server, not started in this run of the app. */
  restored: true;
  /** The server gave the search's details: a server that books by itself (auto-accept). */
  autoAcceptSupported?: boolean;
  /** The rider's yes to auto-booking this search, when the server says (newer servers). */
  autoAcceptChosen?: boolean;
  /** A search: what the rider is offering, when it closes, and the open offers (cheapest first). */
  riderOfferNgn?: number;
  bidsCloseAt?: string;
  offers?: RestoredOffer[];
  /** What is happening with the search ("No drivers near you right now"), newer servers. */
  situation?: SearchSituation | null;
  /** A group ride on offer to the search (lib/group-offer.ts), or null. */
  groupOffer?: GroupOfferView | null;
  /** The group this search is in while it looks for a driver, and a driver's price this rider is asked about. */
  groupFormed?: GroupFormed | null;
  groupCounter?: GroupCounterAsk | null;
  /** What just happened to the group (someone left, a wallet short), to say once. */
  groupNote?: { id: string; text: string } | null;
  /** A booked group ride: who else is in the car and the stops (lib/rider-group-trip.ts). */
  group?: RiderGroupTrip;
  /** A ride for later: wallet only, so no Cash (23 Dec 2026). */
  scheduledFor?: string;
  tripCode?: string;
  /** The driver is at the pickup: the meter (lib/waiting.ts). Absent: not arrived, or an older server. */
  waiting?: WaitingInfo;
  /** What the waiting came to, once the trip started. */
  waitingLine?: string;
  /** The driver's phone records the trip (newer servers). */
  recorded?: boolean;
  /** The three safety tips for before and after the trip (newer servers). */
  safety?: TripSafety;
  /** The playful tip cards (newer servers). */
  safetyCards?: unknown;
  itinerary: { pickup: string; stops: string[] };
  fareEstimateNgn?: number;
  /** People, luggage, pet and a note the search went out with (newer servers). */
  tripDetails?: TripDetails;
  startedAt?: string;
  driver?: DriverProfile & {
    driverId: string;
    driverUserId?: string;
    driverName?: string;
    driverRating?: number;
    vehiclePlate?: string;
    vehicleModel?: string;
    /** The fare the server agreed with this driver. */
    lockedFareNgn?: number;
    driverPhone?: string;
  };
};

const SEARCHING = new Set(['REQUESTED', 'MATCHING']);

function itineraryOf(ride: RiderActiveRideDetail) {
  return {
    pickup: ride.pickup.address,
    // The destination is the last stop, as the ride screen draws it.
    stops: [...ride.stops.filter((s) => s.type === 'INTERMEDIATE').map((s) => s.address), ride.destination.address],
  };
}

/** A search the server says is still open (and not past its closing time), or null. */
function restoredSearchFrom(ride: RiderActiveRideDetail, now: number): RestoredRide | null {
  if (!SEARCHING.has(ride.status) || !ride.search) return null;
  const closes = Date.parse(ride.search.bidsCloseAt);
  if (!Number.isFinite(closes) || closes <= now) return null;
  return {
    rideId: ride.id,
    status: 'bidding',
    restored: true,
    itinerary: itineraryOf(ride),
    fareEstimateNgn: ride.fareEstimateNgn ?? undefined,
    ...(typeof ride.riderOfferNgn === 'number' ? { riderOfferNgn: ride.riderOfferNgn } : {}),
    bidsCloseAt: ride.search.bidsCloseAt,
    situation: parseSearchSituation(ride.search.situation),
    groupOffer: parseGroupOffer(ride.search.groupOffer),
    groupFormed: parseGroupFormed(ride.search.groupFormed),
    groupCounter: parseGroupCounter(ride.search.groupCounter),
    groupNote: parseGroupNote(ride.search.groupNote),
    autoAcceptSupported: true,
    ...(ride.scheduledFor ? { scheduledFor: ride.scheduledFor } : {}),
    ...(parseTripDetails(ride.tripDetails) ? { tripDetails: parseTripDetails(ride.tripDetails) } : {}),
    ...(typeof ride.autoAccept === 'boolean' ? { autoAcceptChosen: ride.autoAccept } : {}),
    offers: ride.search.offers
      .filter((offer) => offer.counterOfferNgn > 0)
      .map((offer) => ({
        driverId: offer.driverId,
        driverUserId: offer.driverUserId,
        counterOfferNgn: offer.counterOfferNgn,
        driverName: offer.driverName,
        driverRating: offer.driverRating ?? 5,
        vehiclePlate: offer.vehiclePlate,
        vehicleModel: offer.vehicleModel,
        etaSeconds: offer.etaSeconds,
        ...(typeof offer.distanceKm === 'number' ? { distanceKm: offer.distanceKm } : {}),
        receivedAt: offer.receivedAt,
        ...profileFrom(offer),
        ...(parseChecks((offer as { checks?: unknown }).checks).length ? { checks: parseChecks((offer as { checks?: unknown }).checks) } : {}),
      }))
      .sort((a, b) => a.counterOfferNgn - b.counterOfferNgn || a.etaSeconds - b.etaSeconds),
  };
}

/** The meter while the driver waits (matched), or the fee's line once the trip started (active). */
export function waitingFields(value: unknown, status: 'matched' | 'active', now = Date.now(), cash = false): { waiting?: WaitingInfo; waitingLine?: string } {
  if (status === 'matched') {
    const waiting = parseWaiting(value, now);
    return waiting ? { waiting } : {};
  }
  const line = waitingLineForRider(parseWaitingResult(value), cash);
  return line ? { waitingLine: line } : {};
}

export function restoredRideFrom(ride: RiderActiveRideDetail | null | undefined, now = Date.now()): RestoredRide | null {
  if (!ride) return null;
  if (!ride.driver) return restoredSearchFrom(ride, now);
  const status = ride.status === 'IN_PROGRESS' ? 'active' : MATCHED.has(ride.status) ? 'matched' : null;
  if (!status) return null;
  const vehicle = [ride.driver.vehicleMake, ride.driver.vehicleModel].filter(Boolean).join(' ');
  return {
    rideId: ride.id,
    status,
    restored: true,
    ...(ride.tripCode && status === 'matched' ? { tripCode: ride.tripCode } : {}),
    ...(ride.paymentMethod === 'CASH' ? { paysCash: true } : {}),
    ...(ride.scheduledFor ? { scheduledFor: ride.scheduledFor } : {}),
    ...(parseRiderGroupTrip(ride.group) ? { group: parseRiderGroupTrip(ride.group) } : {}),
    ...waitingFields(ride.waiting, status, now, ride.paymentMethod === 'CASH'),
    ...safetyFields(ride),
    itinerary: itineraryOf(ride),
    fareEstimateNgn: ride.agreedFareNgn ?? ride.fareEstimateNgn ?? undefined,
    ...(ride.startedAt ? { startedAt: ride.startedAt } : {}),
    driver: {
      driverId: ride.driver.id,
      driverUserId: ride.driver.userId,
      driverName: ride.driver.name ?? undefined,
      driverRating: ride.driver.rating ?? undefined,
      vehiclePlate: ride.driver.vehiclePlate ?? undefined,
      vehicleModel: vehicle || undefined,
      ...(typeof ride.agreedFareNgn === 'number' ? { lockedFareNgn: ride.agreedFareNgn } : {}),
      ...(ride.driver.phone ? { driverPhone: ride.driver.phone } : {}),
      ...profileFrom(ride.driver),
    },
  };
}

/**
 * What the server says about the rider's ride, for squaring the screen with it:
 * - ride: a trip with a driver, or a search with its offers;
 * - unknown: the server has the ride as a search but says nothing more (an
 *   older server without `search`, or one past its closing time and about to end);
 * - none: no active ride.
 */
export type ServerAnswer =
  | { kind: 'none' }
  | { kind: 'unknown'; rideId: string }
  | { kind: 'ride'; ride: RestoredRide };

export function serverAnswerFrom(ride: RiderActiveRideDetail | null | undefined, now = Date.now()): ServerAnswer {
  if (!ride) return { kind: 'none' };
  const restored = restoredRideFrom(ride, now);
  if (restored) return { kind: 'ride', ride: restored };
  if (SEARCHING.has(ride.status)) return { kind: 'unknown', rideId: ride.id };
  return { kind: 'none' };
}

type DriverLike = { driverId: string } & Record<string, unknown>;

/**
 * The driver to show after the server named one. The same driver: what the
 * screen knew, with the server's fields on top. Another driver: that driver
 * alone; nothing (fare, phone, ETA) of the one shown before carries over.
 */
export function carryDriver<D extends DriverLike>(previous: D | undefined, next: D | undefined): D | undefined {
  if (!next) return undefined;
  if (!previous || previous.driverId !== next.driverId) return next;
  const defined = Object.fromEntries(Object.entries(next).filter(([, value]) => value !== undefined));
  return { ...previous, ...defined } as D;
}

type SearchLike = {
  rideId: string;
  status: string;
  bidsCloseAt?: string;
  bidTimeout?: boolean;
  riderOfferNgn?: number;
  offers?: RideOffer[];
  situation?: SearchSituation | null;
  autoAcceptSupported?: boolean;
  autoAcceptChosen?: boolean;
  driver?: DriverLike;
  tripCode?: string;
  startedAt?: string;
  fareEstimateNgn?: number;
};

/**
 * A search on screen ('requesting' or 'bidding') squared with the server,
 * after the socket was away (a reconnect, the app back in front): the trip
 * if a driver was booked meanwhile, the open offers if it is still a search,
 * "nobody took it" once its time is over and the server has nothing. Anything
 * the server cannot say for sure leaves the screen as it is.
 */
export function reconcileSearch<T extends SearchLike>(
  previous: T,
  answer: ServerAnswer,
  now = Date.now(),
  /** What the socket said while the server was being asked: replayed over its answer. */
  sinceFetch: OfferEvent[] = [],
): T {
  if (previous.status !== 'bidding' && previous.status !== 'requesting') return previous;
  if (answer.kind === 'unknown') return previous;
  if (answer.kind === 'none') {
    // Just sent: the server may not have written it yet.
    if (previous.status !== 'bidding' || previous.bidTimeout) return previous;
    const closes = previous.bidsCloseAt ? Date.parse(previous.bidsCloseAt) : Number.NaN;
    if (!Number.isFinite(closes) || closes > now) return previous;
    return { ...previous, bidTimeout: true, offers: [] };
  }
  const ride = answer.ride;
  if (ride.rideId !== previous.rideId) return previous;
  if (ride.status === 'bidding') {
    const offers = offersAfterServerList(previous.offers ?? [], ride.offers as RideOffer[] | undefined, sinceFetch);
    return {
      ...previous,
      status: 'bidding',
      bidTimeout: false,
      autoAcceptSupported: true,
      autoAcceptChosen: ride.autoAcceptChosen ?? previous.autoAcceptChosen,
      bidsCloseAt: ride.bidsCloseAt ?? previous.bidsCloseAt,
      riderOfferNgn: ride.riderOfferNgn ?? previous.riderOfferNgn,
      situation: ride.situation ?? previous.situation,
      offers,
    } as T;
  }
  // Booked while the app was not listening (auto-accept, or an accept that went through).
  return {
    ...previous,
    status: ride.status,
    bidTimeout: false,
    offers: [],
    tripCode: ride.tripCode ?? previous.tripCode,
    startedAt: ride.startedAt ?? previous.startedAt,
    fareEstimateNgn: ride.fareEstimateNgn ?? previous.fareEstimateNgn,
    driver: carryDriver(previous.driver, ride.driver as DriverLike | undefined),
  } as T;
}

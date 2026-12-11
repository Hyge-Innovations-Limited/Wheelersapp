/**
 * "I've arrived" and "Start trip" send where the phone is (Timi, 11 Dec 2026). Nobody is stopped: when the driver
 * is further from the pickup than the radius, or the fix is flagged fake, the app asks first ("You're 300 m from
 * the pickup": Go to pickup / I'm here). The server only records. No React Native here (tested in
 * __tests__/arrival-check.test.mjs).
 */
import { haversineKm } from '@/lib/geo';

/** Metres from the pickup that count as "there", plus the fix's own accuracy up to ACCURACY_CAP_M. */
export const ARRIVAL_RADIUS_M = 100;
export const ACCURACY_CAP_M = 30;
/** A fresh fix is waited for this long; then the last one is used if it is younger than LAST_FIX_MAX_AGE_MS. */
export const FRESH_FIX_WAIT_MS = 8_000;
export const LAST_FIX_MAX_AGE_MS = 15_000;
/** A last-known fix this young and this exact is taken at once, so an honest driver does not wait. */
export const QUICK_FIX_MAX_AGE_MS = 5_000;
export const QUICK_FIX_MAX_ACCURACY_M = 30;

export type ArrivalFix = {
  lat: number;
  lng: number;
  /** Metres, when the phone says. */
  accuracyM: number | null;
  /** When the phone took it (ms since epoch). */
  at: number;
  /** Android's "mocked" flag (a fake GPS app). iPhone never sets it. */
  mocked: boolean;
};

/** The fields added to the ride:arrived / ride:start payload. Old servers ignore them. */
export type ArrivalFixGeo = {
  lat: number;
  lng: number;
  accuracyM?: number;
  fixAt: string;
  /** How old the fix was when sent, on the phone's own clock (ms). */
  fixAgeMs: number;
  mocked: boolean;
  /** True only when the driver saw the warning and tapped "I'm here". */
  far: boolean;
};

/** Why there was no fix. */
export type NoFixReason = 'denied' | 'off' | 'timeout' | 'error';
/** No fix: sent as `geo: { none: reason }`. Nothing is sent only when the ride has no pickup point. */
export type ArrivalNoFix = { none: NoFixReason };
export type ArrivalGeo = ArrivalFixGeo | ArrivalNoFix;

/** What reading the fix gave. */
export type ArrivalRead = { fix: ArrivalFix } | { none: NoFixReason };

/** The fields to merge into the message payload: the fix's fields flat, or `{ geo: { none } }`. */
export function geoPayload(geo: ArrivalGeo | undefined): Record<string, unknown> {
  if (!geo) return {};
  return 'none' in geo ? { geo: { none: geo.none } } : { ...geo };
}

type Point = { lat: number; lng: number };

export function distanceMetres(a: Point, b: Point): number {
  return haversineKm(a.lat, a.lng, b.lat, b.lng) * 1000;
}

/** Past the radius (plus accuracy, at most +30 m), or flagged fake: the driver is asked first. */
export function needsWarning(distanceM: number, accuracyM: number | null, mocked: boolean): boolean {
  if (mocked) return true;
  const accuracy = typeof accuracyM === 'number' && Number.isFinite(accuracyM) ? accuracyM : 0;
  const slack = Math.min(Math.max(accuracy, 0), ACCURACY_CAP_M);
  return distanceM > ARRIVAL_RADIUS_M + slack;
}

/** "300 m" or "1.2 km". */
export function formatDistance(metres: number): string {
  const m = Math.max(0, metres);
  const rounded = m >= 100 ? Math.round(m / 10) * 10 : Math.round(m);
  if (rounded < 1000) return `${rounded} m`;
  return `${(rounded / 1000).toFixed(1)} km`;
}

export function warningText(distanceM: number, mocked = false): string {
  if (mocked) return 'Your GPS looks fake. Turn it off.';
  return `You're ${formatDistance(distanceM)} from the pickup.`;
}

export function geoFromFix(fix: ArrivalFix, far: boolean, now: number = Date.now()): ArrivalFixGeo {
  return {
    lat: fix.lat,
    lng: fix.lng,
    ...(fix.accuracyM !== null && Number.isFinite(fix.accuracyM) ? { accuracyM: fix.accuracyM } : {}),
    fixAt: new Date(fix.at).toISOString(),
    fixAgeMs: Math.round(now - fix.at),
    mocked: fix.mocked,
    far,
  };
}

/** A fix with real numbers for its position (a NaN fix never wins). */
function finiteFix(f: ArrivalFix): boolean {
  return Number.isFinite(f.lat) && Number.isFinite(f.lng);
}

/**
 * The phone's position for the check. The last-known fix is read at the same time as the fresh one: if it is
 * under 5 s old and within 30 m it is taken at once. Otherwise a fresh fix is waited for up to `waitMs` (8 s);
 * failing that the last one if it is under 15 s old; failing that nothing, with the reason.
 */
export async function readArrivalFix(deps: {
  getFresh: () => Promise<ArrivalFix | null>;
  getLast: (maxAgeMs: number) => Promise<ArrivalFix | null>;
  /** Says "denied" (no permission) or "off" (location services off), else null. */
  whyNone?: () => Promise<'denied' | 'off' | null>;
  now?: () => number;
  waitMs?: number;
  maxAgeMs?: number;
}): Promise<ArrivalRead> {
  const now = deps.now ?? Date.now;
  const waitMs = deps.waitMs ?? FRESH_FIX_WAIT_MS;
  const maxAgeMs = deps.maxAgeMs ?? LAST_FIX_MAX_AGE_MS;
  let threw = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const lastP = deps.getLast(maxAgeMs).catch(() => null);
  const quick = lastP.then((l) =>
    l && finiteFix(l) && now() - l.at <= QUICK_FIX_MAX_AGE_MS && l.accuracyM !== null && l.accuracyM <= QUICK_FIX_MAX_ACCURACY_M
      ? l
      : new Promise<never>(() => {}),
  );
  const fresh = deps.getFresh().catch(() => {
    threw = true;
    return null;
  });
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), waitMs);
  });
  const first = await Promise.race([quick, fresh, timeout]);
  if (timer) clearTimeout(timer);
  if (first && finiteFix(first)) return { fix: first };
  const last = await lastP;
  if (last && finiteFix(last) && now() - last.at <= maxAgeMs) return { fix: last };
  const why = await (deps.whyNone?.() ?? Promise.resolve(null)).catch(() => null);
  return { none: why ?? (threw ? 'error' : 'timeout') };
}

/** A real pickup: finite, and not 0,0 (backfilled bids have no point). */
function hasPickup(p: Point | null | undefined): p is Point {
  return Boolean(p) && Number.isFinite(p!.lat) && Number.isFinite(p!.lng) && !(p!.lat === 0 && p!.lng === 0);
}

/**
 * One check at a time: a second tap while one runs returns false and does not call `onBegin`
 * (which clears the kept position of the first).
 */
export async function guardedCheck(
  busy: { current: boolean },
  onBegin: (() => void) | undefined,
  work: () => Promise<boolean>,
): Promise<boolean> {
  if (busy.current) return false;
  busy.current = true;
  try {
    onBegin?.();
    return await work();
  } finally {
    busy.current = false;
  }
}

export type ArrivalChoice = 'go' | 'here';

/**
 * The whole step. Resolves when it is done: sent (near, no fix, or "I'm here") or not sent ("Go to pickup", or the
 * ride is no longer the current one when it is time to send). Rejects when the send fails, so the caller's own
 * error message works as before. Returns true when the message was sent.
 * No pickup point: sent with nothing added. No fix: sent as `{ none: reason }`.
 */
export async function runArrivalCheck(args: {
  pickup: Point | null | undefined;
  readFix: () => Promise<ArrivalRead | null>;
  send: (geo?: ArrivalGeo) => Promise<void>;
  /** Shows the warning; resolves with the driver's choice. */
  ask: (distanceM: number, mocked: boolean) => Promise<ArrivalChoice>;
  /** Is this still the ride (and status) the tap was for? Asked right before sending. Default: yes. */
  stillCurrent?: () => boolean;
  /** Called when nothing was sent because the ride changed (never for "Go to pickup"), so the screen can say so. */
  onStale?: () => void;
  now?: () => number;
}): Promise<boolean> {
  const stillCurrent = args.stillCurrent ?? (() => true);
  const current = () => stillCurrent() || (args.onStale?.(), false);
  const now = args.now ?? Date.now;
  const pickup = hasPickup(args.pickup) ? args.pickup : null;
  if (!pickup) {
    if (!current()) return false;
    await args.send();
    return true;
  }
  const read: ArrivalRead = (await args.readFix().catch(() => null)) ?? { none: 'error' };
  // A fix with no real coordinates is no fix.
  const fix = 'fix' in read && Number.isFinite(read.fix.lat) && Number.isFinite(read.fix.lng) ? read.fix : null;
  if (!fix) {
    if (!current()) return false;
    await args.send({ none: 'none' in read ? read.none : 'error' });
    return true;
  }
  const distanceM = distanceMetres(fix, pickup);
  if (!needsWarning(distanceM, fix.accuracyM, fix.mocked)) {
    if (!current()) return false;
    await args.send(geoFromFix(fix, false, now()));
    return true;
  }
  const choice = await args.ask(distanceM, fix.mocked);
  if (choice === 'go') return false;
  if (!current()) return false;
  await args.send(geoFromFix(fix, true, now()));
  return true;
}

/** A group seat's own pickup stop (never another rider's). */
export function seatPickup(
  group: { stops: { rideId: string; kind: string; lat: number; lng: number }[] } | undefined,
  seatRideId: string,
): Point | null {
  const stop = group?.stops.find((s) => s.rideId === seatRideId && s.kind === 'pickup');
  return stop ? { lat: stop.lat, lng: stop.lng } : null;
}

/**
 * `work`, or `fallback` when it fails or takes longer than `ms`. The timer is always cleared.
 */
export function within<T>(work: Promise<T>, fallback: T, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  return Promise.race([work.catch(() => fallback), late]).finally(() => clearTimeout(timer));
}

/** How long the arrival card waits for "I'm here" to be sent before it gives up and clears. */
export const ARRIVAL_SEND_LIMIT_MS = 15_000;

/**
 * `work`, or a throw when it takes longer than `ms` (only the arrival card's send uses this; the socket itself is
 * untouched). The wording is developer-shaped on purpose, so the screens show their own message. After the throw
 * the send may still succeed. The server keeps status, times and fees safe if it gets arrived/start twice, but a
 * repeat can send riders a duplicate notice, so the phone reuses the pending send (see `sendOnce`).
 */
export function sendWithin<T>(work: Promise<T>, ms: number = ARRIVAL_SEND_LIMIT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Arrival send gave up: websocket did not answer')), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * Reuses a send of the same `key` (action + ride + seat) only while it is still pending (after the 15 s limit it can
 * still land, and sending again would give riders a duplicate notice). `pending` holds one entry per key, so group
 * seats do not push each other out. The entry is dropped when the send settles, success or failure: a send resolves
 * on the local socket write, not on a server answer, so a finished send must never block a retry. No key: always
 * sends. The caller adds the time limit.
 */
export function sendOnce(
  pending: Map<string, Promise<void>>,
  key: string | undefined,
  send: () => Promise<void>,
): Promise<void> {
  if (!key) return send();
  const last = pending.get(key);
  if (last) return last;
  const promise = send();
  pending.set(key, promise);
  const settled = () => {
    if (pending.get(key) === promise) pending.delete(key);
  };
  promise.then(settled, settled);
  return promise;
}

/** What the driver is told when a tap found the ride changed (nothing is sent). */
export const RIDE_CHANGED_MESSAGE = 'Ride changed. Check your screen.';

/**
 * A stale tap stays silent when the ride moved on by itself: the ride is gone (the rider cancelled and was already
 * told), or it is already past this step (start: on the trip; arrive: arrived or later). `status` is the driver's
 * status for a solo ride, or the seat's status for a group seat (both spellings are understood).
 */
export function staleIsSilent(action: 'arrive' | 'start', rideOpen: boolean, status: string | undefined): boolean {
  if (!rideOpen) return true;
  const s = (status ?? '').toLowerCase();
  if (s === 'cancelled') return true;
  const past = action === 'start' ? ['active', 'in_progress', 'completed'] : ['arrived', 'active', 'in_progress', 'completed'];
  return past.includes(s);
}

/** The same decision for a solo ride from the live session: another ride (not this one) is never silent. */
export function soloStaleIsSilent(
  action: 'arrive' | 'start',
  live: { currentRide?: { rideId: string } | null; status: string },
  rideId: string,
): boolean {
  if (!live.currentRide) return true;
  if (live.currentRide.rideId !== rideId) return false;
  return staleIsSilent(action, true, live.status);
}

/**
 * Is this still the ride the tap was for? Arrive and start only need the same ride, not finished and not already on
 * the trip: the status may sit at offered/online for a moment while the ride is still current.
 */
export function rideStillOpen(
  live: { currentRide?: { rideId: string } | null; status: string },
  rideId: string,
): boolean {
  return live.currentRide?.rideId === rideId && live.status !== 'active' && live.status !== 'completed';
}

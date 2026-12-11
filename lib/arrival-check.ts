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
export type ArrivalGeo = {
  lat: number;
  lng: number;
  accuracyM?: number;
  fixAt: string;
  mocked: boolean;
  /** True only when the driver saw the warning and tapped "I'm here". */
  far: boolean;
};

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

export function geoFromFix(fix: ArrivalFix, far: boolean): ArrivalGeo {
  return {
    lat: fix.lat,
    lng: fix.lng,
    ...(fix.accuracyM !== null && Number.isFinite(fix.accuracyM) ? { accuracyM: fix.accuracyM } : {}),
    fixAt: new Date(fix.at).toISOString(),
    mocked: fix.mocked,
    far,
  };
}

/**
 * A fresh fix at the best accuracy, waited for up to `waitMs`; failing that the last one if it is under
 * `maxAgeMs` old; failing that null (no location fields are sent and no warning shown).
 */
export async function readArrivalFix(deps: {
  getFresh: () => Promise<ArrivalFix | null>;
  getLast: (maxAgeMs: number) => Promise<ArrivalFix | null>;
  now?: () => number;
  waitMs?: number;
  maxAgeMs?: number;
}): Promise<ArrivalFix | null> {
  const now = deps.now ?? Date.now;
  const waitMs = deps.waitMs ?? FRESH_FIX_WAIT_MS;
  const maxAgeMs = deps.maxAgeMs ?? LAST_FIX_MAX_AGE_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fresh = await Promise.race([
    deps.getFresh().catch(() => null),
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), waitMs);
    }),
  ]);
  if (timer) clearTimeout(timer);
  if (fresh) return fresh;
  const last = await deps.getLast(maxAgeMs).catch(() => null);
  return last && now() - last.at <= maxAgeMs ? last : null;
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

/** How long to wait for the warning modal to finish closing before carrying on anyway. */
export const IOS_CLOSE_SAFETY_MS = 1_500;
export const ANDROID_CLOSE_FALLBACK_MS = 400;
export function closeWaitMs(platform: string): number {
  return platform === 'ios' ? IOS_CLOSE_SAFETY_MS : ANDROID_CLOSE_FALLBACK_MS;
}

/**
 * Resolves when the warning modal has finished closing: at once if none was shown; on its dismiss event
 * (iOS has one; Android does not); or, as a safety, after `closeWaitMs` counted from the moment the modal was
 * really hidden (`whenHidden` calls back then), never from before. On iOS two modals cannot show at once, so
 * the next one waits for this.
 */
export function waitForWarningClosed(args: {
  warned: boolean;
  platform: string;
  /** Registers the callback the modal's onDismiss will call. */
  onDismiss: (done: () => void) => void;
  /** Calls back once the warning has been set hidden (at once if it already is). */
  whenHidden: (start: () => void) => void;
  waitMs?: number;
}): Promise<void> {
  return new Promise<void>((resolve) => {
    if (!args.warned) return resolve();
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = () => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve();
    };
    args.onDismiss(done);
    args.whenHidden(() => {
      if (!settled) timer = setTimeout(done, args.waitMs ?? closeWaitMs(args.platform));
    });
  });
}

export type ArrivalChoice = 'go' | 'here';

/**
 * The whole step. Resolves when it is done: sent (near, no fix, or "I'm here") or not sent ("Go to pickup").
 * Rejects when the send fails, so the caller's own error message works as before.
 * Returns true when the message was sent.
 */
export async function runArrivalCheck(args: {
  pickup: Point | null | undefined;
  readFix: () => Promise<ArrivalFix | null>;
  send: (geo?: ArrivalGeo) => Promise<void>;
  /** Shows the warning; resolves with the driver's choice. */
  ask: (distanceM: number, mocked: boolean) => Promise<ArrivalChoice>;
}): Promise<boolean> {
  const pickup = hasPickup(args.pickup) ? args.pickup : null;
  const read = pickup ? await args.readFix().catch(() => null) : null;
  // A fix with no real coordinates is no fix.
  const fix = read && Number.isFinite(read.lat) && Number.isFinite(read.lng) ? read : null;
  if (!fix || !pickup) {
    await args.send();
    return true;
  }
  const distanceM = distanceMetres(fix, pickup);
  if (!needsWarning(distanceM, fix.accuracyM, fix.mocked)) {
    await args.send(geoFromFix(fix, false));
    return true;
  }
  const choice = await args.ask(distanceM, fix.mocked);
  if (choice === 'go') return false;
  await args.send(geoFromFix(fix, true));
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

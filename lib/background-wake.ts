/**
 * Always online, Phase 2 (plan 2027-01-01-always-online-drivers, steps 9-10): the phone goes online with no tap
 * when the server's silent "auto_online" push wakes it, or (iPhone) when it leaves the area it was last in.
 *
 * Loaded from index.js so both tasks are defined before the OS hands the app a push or a region exit, including
 * when the app was not running. On a build without this native work (every build before Phase 2) nothing is
 * registered and readiness says backgroundCapable: false, so the server never sends it a silent push. The marker
 * is expo-battery's native module, which only the Phase 2 build has; presence-checked, never imported blind.
 *
 * Background code cannot use the React auth context and SecureStore may be locked, so the token is kept in
 * AsyncStorage while Always online is on (armWake) and removed when it is turned off or the driver signs out.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { requireOptionalNativeModule } from 'expo';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { AppState, Platform } from 'react-native';

import { isWakePush, parseAutoOnline, shouldWakeOnline } from '@/lib/always-online-rules';
import { apiRequest } from '@/lib/api';
import { DRIVER_LOCATION_TASK, startDriverLivenessUpdates } from '@/lib/background-location';
import { rememberOnline } from '@/lib/driver-online-intent';
import { handlePopupPush } from '@/lib/ride-popup-push';

export const WAKE_PUSH_TASK = 'wheelers-auto-online-wake';
export const WAKE_GEOFENCE_TASK = 'wheelers-auto-online-geofence';
const WAKE_TOKEN_KEY = 'wheelers.driver.wake.token';
/** iPhone: leaving a circle this wide around the last spot wakes the app (Apple wants 100 m or more). */
const GEOFENCE_METRES = 600;
/** The OS gives a woken app about 30 s: each network call gets a share of it. */
const STEP_MS = 8_000;

/* eslint-disable @typescript-eslint/no-require-imports */
let TaskManager: typeof import('expo-task-manager') | null = null;
try {
  TaskManager = require('expo-task-manager');
} catch {
  TaskManager = null;
}
/* eslint-enable @typescript-eslint/no-require-imports */

/** The Phase 2 store build: the only one with expo-battery's native module. */
export function phase2Build(): boolean {
  try {
    return requireOptionalNativeModule('ExpoBattery') != null;
  } catch {
    return false;
  }
}

let defined = false;
try {
  if (TaskManager && phase2Build()) {
    TaskManager.defineTask(WAKE_PUSH_TASK, async ({ data, error }) => {
      if (error) return;
      // The ride popup card (lib/ride-popup-push.ts): shown, never a wake.
      if (handlePopupPush(data)) return;
      if (!isWakePush(data)) return;
      await wakeOnline();
    });
    TaskManager.defineTask(WAKE_GEOFENCE_TASK, async ({ data, error }) => {
      if (error) return;
      const event = (data as { eventType?: Location.GeofencingEventType } | undefined)?.eventType;
      if (event !== Location.GeofencingEventType.Exit) return;
      await wakeOnline();
      // A new circle around where the phone is now, whether or not it went online (off hours, paused).
      const token = await AsyncStorage.getItem(WAKE_TOKEN_KEY).catch(() => null);
      if (token) await armGeofence(await lastSpot());
    });
    defined = true;
  }
} catch {
  defined = false;
}

const registered: Promise<boolean> = defined
  ? Notifications.registerTaskAsync(WAKE_PUSH_TASK).then(() => true, () => false)
  : Promise.resolve(false);

/** Readiness: this phone can be woken by the server (the wake job sends silent pushes only to these). */
export async function wakeCapable(): Promise<boolean> {
  return defined && (await registered);
}

const woke = new Set<(spot: { lat: number; lng: number }) => void>();
/** The app is alive in the background when a wake puts the driver online: its session follows (driver-session). */
export function onWokeOnline(listener: (spot: { lat: number; lng: number }) => void): () => void {
  woke.add(listener);
  return () => {
    woke.delete(listener);
  };
}

function inTime<T>(work: Promise<T>): Promise<T> {
  return Promise.race([work, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('late')), STEP_MS))]);
}

async function lastSpot(): Promise<{ lat: number; lng: number } | null> {
  try {
    const fix = (await Location.getLastKnownPositionAsync({ maxAge: 15 * 60_000 }))
      ?? (await inTime(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced })));
    return fix ? { lat: fix.coords.latitude, lng: fix.coords.longitude } : null;
  } catch {
    return null;
  }
}

let waking: Promise<void> | null = null;
/** One wake at a time: a push and a region exit landing together go online once. */
export function wakeOnline(): Promise<void> {
  if (!waking) waking = wake().finally(() => { waking = null; });
  return waking;
}

async function wake(): Promise<void> {
  try {
    // The open app puts itself online (driver-session); a wake there could go behind what the screen shows.
    if (AppState.currentState === 'active') return;
    const token = await AsyncStorage.getItem(WAKE_TOKEN_KEY);
    if (!token) return;
    // Already online in the background: the heartbeat is running, nothing to do.
    if (await Location.hasStartedLocationUpdatesAsync(DRIVER_LOCATION_TASK).catch(() => false)) return;
    const state = parseAutoOnline(await inTime(apiRequest<unknown>('GET', '/drivers/me/auto-online', { accessToken: token, fallbackError: 'Could not load Always online.' })));
    // Said Yes, did not tap Go Offline, not paused, mode on, inside wake hours.
    if (!shouldWakeOnline(state, Date.now())) return;
    if (!(await Location.getBackgroundPermissionsAsync().catch(() => null))?.granted) return;
    const spot = await lastSpot();
    if (!spot) return;
    await inTime(apiRequest('POST', '/drivers/me/online', {
      accessToken: token,
      body: { lat: spot.lat, lng: spot.lng, source: 'auto' },
      fallbackError: 'Could not go online.',
    }));
    // Opening the app later carries on online (driver-session's restore), with the heartbeat keeping them seen.
    await rememberOnline(spot.lat, spot.lng);
    await startDriverLivenessUpdates(token);
    await armGeofence(spot);
    for (const listener of woke) listener(spot);
  } catch {
    // Missed: the server tries again in 15 minutes, then sends the visible "Tap to go online" push.
  }
}

async function armGeofence(spot: { lat: number; lng: number } | null): Promise<void> {
  if (Platform.OS !== 'ios' || !defined || !spot) return;
  try {
    if (!(await Location.getBackgroundPermissionsAsync()).granted) return;
    await Location.startGeofencingAsync(WAKE_GEOFENCE_TASK, [
      { identifier: 'wheelers-wake', latitude: spot.lat, longitude: spot.lng, radius: GEOFENCE_METRES, notifyOnEnter: false, notifyOnExit: true },
    ]);
  } catch {
    // Best effort: the silent push still wakes the phone.
  }
}

/** Always online is on (app open, Yes tapped): keep the token for background wakes and (iPhone) watch the area. */
export async function armWake(accessToken: string): Promise<void> {
  if (!defined) return;
  await AsyncStorage.setItem(WAKE_TOKEN_KEY, accessToken).catch(() => undefined);
  const last = await Location.getLastKnownPositionAsync({ maxAge: 60 * 60_000 }).catch(() => null);
  await armGeofence(last ? { lat: last.coords.latitude, lng: last.coords.longitude } : null);
}

/** Always online turned off, or signed out: nothing wakes this phone. */
export async function disarmWake(): Promise<void> {
  await AsyncStorage.removeItem(WAKE_TOKEN_KEY).catch(() => undefined);
  if (!defined) return;
  try {
    if (await Location.hasStartedGeofencingAsync(WAKE_GEOFENCE_TASK)) await Location.stopGeofencingAsync(WAKE_GEOFENCE_TASK);
  } catch {
    // best effort
  }
}

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Alert, AppState, Image, Platform, type AppStateStatus } from 'react-native';
import { usePathname } from 'expo-router';
import * as Updates from 'expo-updates';

/**
 * Over-the-air updates installed for the user (Timi, 25 Dec 2026: "once they open the app we tell them updating, we
 * install it ourselves, like Chowdeck; in Settings they can restart").
 *
 * Opening the app (a cold launch, or coming back after a minute or more away): a new update is fetched while an
 * "Updating Wheelers…" screen covers the app, then the app restarts into it. Never in the middle of something: a
 * trip or a search, a driver's open bid, or any screen but the home ones (a payment, a form, a chat). Then it is
 * fetched quietly and Settings shows "Restart to update"; the next quiet opening installs it. A slow network never
 * holds the app: past the time limits the screen goes and the update waits in Settings.
 *
 * Never runs in development or in a build with updates disabled.
 */

export type OtaPhase = 'idle' | 'updating' | 'ready';

let phase: OtaPhase = 'idle';
const listeners = new Set<() => void>();
function setPhase(next: OtaPhase): void {
  if (phase === next) return;
  phase = next;
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
/** 'updating': the Updating screen is up; 'ready': an update is downloaded, Restart to update shows. */
export function useOtaPhase(): OtaPhase {
  return useSyncExternalStore(subscribe, () => phase, () => phase);
}

/** Something under way that a restart would interrupt (registered by the ride and driver sessions). */
const busyProbes = new Map<string, () => boolean>();
export function setOtaBusyProbe(key: string, probe: (() => boolean) | null): void {
  if (probe) busyProbes.set(key, probe);
  else busyProbes.delete(key);
}
function anyBusy(): boolean {
  for (const probe of busyProbes.values()) {
    try {
      if (probe()) return true;
    } catch {
      return true;
    }
  }
  return false;
}

/** The screens a restart loses nothing on: home, tabs, the launch. Anywhere else the update waits. */
export const QUIET_PATHS: ReadonlySet<string> = new Set([
  '/',
  '/splash',
  '/welcome',
  '/choose',
  '/rider',
  '/rider/history',
  '/rider/profile',
  '/rider/notifications',
  '/driver',
  '/driver/home',
  '/driver/active',
  '/driver/history',
  '/driver/settings',
  '/driver/feed',
  '/driver/quests',
  '/driver/stations',
]);

const CHECK_LIMIT_MS = 8_000;
const FETCH_LIMIT_MS = 45_000;
/** Away at least this long counts as opening the app again. */
const AWAY_MS = 60_000;

const timeUp = <T>(work: Promise<T>, ms: number): Promise<T | 'time_up'> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<'time_up'>((resolve) => {
    timer = setTimeout(() => resolve('time_up'), ms);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
};

/**
 * What shows while the app restarts into the update: the splash's orange and W, never expo-updates' own white screen
 * (Timi, 26 Dec 2026: "it just white and disappear").
 */
function reloadScreen(): Record<string, unknown> {
  // As the phone's own splash has it: the W and the line under it on iPhone (300 pt), the W on Android (120 pt).
  const ios = Platform.OS === 'ios';
  const size = ios ? 300 : 120;
  let url: string | undefined;
  try {
    url = Image.resolveAssetSource(ios ? require('../assets/images/splash-ios-tagline.png') : require('../assets/images/splash-logo.png'))?.uri;
  } catch {
    url = undefined;
  }
  return {
    backgroundColor: '#FF7700',
    ...(url ? { image: { url, width: size, height: size, scale: 1 }, imageResizeMode: 'contain' } : {}),
    // A picture that cannot be read falls back to a spinner on the orange.
    spinner: { enabled: !url, color: '#FFF8EC', size: 'small' },
    fade: true,
  };
}

/** Restart into the downloaded update (Settings: Restart to update). */
export async function restartToUpdate(): Promise<void> {
  setPhase('updating');
  try {
    await Updates.reloadAsync({ reloadScreenOptions: reloadScreen() } as Parameters<typeof Updates.reloadAsync>[0]);
  } catch {
    try {
      await Updates.reloadAsync();
    } catch {
      setPhase('ready');
    }
  }
}

let working = false;
/** The Updating screen is up over a download (not over a restart). */
let covering = false;

/**
 * Looks for an update and fetches it. `mayInstall` is asked when one is found and again just before the restart, so a
 * trip, a bid or a screen opened meanwhile (a tapped notification) keeps the app as it is: the update then waits in
 * Settings.
 */
async function checkAndInstall(mayInstall: () => boolean): Promise<void> {
  if (working) return;
  working = true;
  try {
    if (phase === 'ready') {
      if (mayInstall()) await restartToUpdate();
      return;
    }
    const checked = await timeUp(Updates.checkForUpdateAsync(), CHECK_LIMIT_MS);
    if (checked === 'time_up' || !checked.isAvailable) return;
    if (mayInstall()) {
      covering = true;
      setPhase('updating');
    }
    const fetching = Updates.fetchUpdateAsync();
    // Arriving after the screen gave up: kept for Settings (and the next quiet opening).
    fetching.then(
      (done) => {
        if (done.isNew && phase !== 'updating') setPhase('ready');
      },
      () => undefined,
    );
    const fetched = await timeUp(fetching, FETCH_LIMIT_MS);
    const wasCovering = covering;
    covering = false;
    if (fetched === 'time_up' || !fetched.isNew) {
      if (wasCovering) setPhase('idle');
      return;
    }
    if (wasCovering && mayInstall()) await restartToUpdate();
    else setPhase('ready');
  } catch {
    // Offline, or the update server is unreachable: try again at the next opening.
    if (covering) setPhase('idle');
    covering = false;
  } finally {
    working = false;
  }
}

/** What the phone's own updater is doing (expo-updates' native state). Undefined in a build or test without it. */
type NativeState = {
  isStartupProcedureRunning?: boolean;
  isDownloading?: boolean;
  isUpdateAvailable?: boolean;
  isUpdatePending?: boolean;
};
const nativeState = (): NativeState | undefined => (Updates as unknown as { latestContext?: NativeState }).latestContext;
const listenNative = (listener: (state: NativeState) => void): (() => void) | null => {
  const add = (Updates as unknown as { addUpdatesStateChangeListener?: (l: (e: { context: NativeState }) => void) => { remove(): void } })
    .addUpdatesStateChangeListener;
  if (typeof add !== 'function') return null;
  const sub = add((event) => listener(event.context ?? {}));
  return () => sub.remove();
};

/**
 * A cold launch. The phone checks and downloads by itself as the app opens (checkAutomatically ON_LOAD, fixed in the
 * store build), and holds every other request until it is done: a check of our own would wait behind the whole
 * download. So the Updating screen follows that download (Timi, 25 Dec 2026: opened the app after an OTA and no screen
 * showed): up while it downloads, then the restart; past the limit the screen goes and the update waits in Settings.
 * When the phone is not downloading at launch (nothing new, or already done), the usual check.
 */
async function followStartup(mayInstall: () => boolean, limitMs: number = FETCH_LIMIT_MS): Promise<void> {
  const start = nativeState();
  if (!start || (!start.isStartupProcedureRunning && !start.isDownloading)) {
    if (start?.isUpdatePending) {
      if (mayInstall()) await restartToUpdate();
      else setPhase('ready');
      return;
    }
    await checkAndInstall(mayInstall);
    return;
  }
  if (working) return;
  working = true;
  await new Promise<void>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stop: (() => void) | null = null;
    let finished = false;
    let first = true;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      stop?.();
      working = false;
      resolve();
    };
    const step = (state: NativeState) => {
      if (finished) return;
      const atLaunch = first;
      first = false;
      if (state.isUpdatePending) {
        // Installed if the screen was up, or if it was already downloaded as the app opened; busy, it waits in Settings.
        const wasCovering = covering;
        covering = false;
        finish();
        if ((wasCovering || atLaunch) && mayInstall()) void restartToUpdate();
        else setPhase('ready');
        return;
      }
      if ((state.isDownloading || state.isUpdateAvailable) && phase === 'idle' && timer === undefined && mayInstall()) {
        covering = true;
        setPhase('updating');
        // A slow network never holds the app: the screen goes, the download goes on, Settings gets it when done.
        timer = setTimeout(() => {
          if (covering) {
            covering = false;
            setPhase('idle');
          }
        }, limitMs);
      }
      if (!state.isStartupProcedureRunning && !state.isDownloading) {
        // Nothing new, or the download failed: the screen goes.
        if (covering) {
          covering = false;
          setPhase('idle');
        }
        finish();
      }
    };
    stop = listenNative(step);
    if (!stop) {
      working = false;
      resolve();
      void checkAndInstall(mayInstall);
      return;
    }
    step(start);
  });
}

/** Settings' "Restart to update": asks first, as it closes whatever is open. */
export function askRestartToUpdate(): void {
  Alert.alert('Restart to update?', 'Wheelers closes and opens again with the update.', [
    { text: 'Not now', style: 'cancel' },
    { text: 'Restart', onPress: () => void restartToUpdate() },
  ]);
}

export function useOtaUpdates(): void {
  const pathname = usePathname();
  const pathRef = useRef(pathname);
  pathRef.current = pathname;

  // A screen opened under the Updating screen (a tapped notification): the screen goes, the update waits in Settings.
  useEffect(() => {
    if (covering && !QUIET_PATHS.has(pathname)) {
      covering = false;
      setPhase('idle');
    }
  }, [pathname]);

  useEffect(() => {
    if (__DEV__ || !Updates.isEnabled) return;
    const quiet = () => QUIET_PATHS.has(pathRef.current) && !anyBusy();
    void followStartup(quiet);
    let leftAt: number | null = null;
    const sub = AppState.addEventListener('change', (state: AppStateStatus) => {
      if (state === 'background') {
        leftAt = Date.now();
        return;
      }
      if (state !== 'active') return;
      const away = leftAt !== null && Date.now() - leftAt >= AWAY_MS;
      leftAt = null;
      void checkAndInstall(() => away && quiet());
    });
    return () => sub.remove();
  }, []);
}

/** For tests only: the install flow with its state reset. */
export const __otaForTests = {
  checkAndInstall,
  followStartup,
  reset(): void {
    phase = 'idle';
    working = false;
    covering = false;
    busyProbes.clear();
  },
  phase: (): OtaPhase => phase,
  anyBusy,
};

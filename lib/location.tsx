import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Location from "expo-location";
import { AppState, Platform } from "react-native";
import {
  isMockLocationAvailable,
  loadMockLocationPreset,
  saveMockLocationPreset,
  type MockLocationPreset,
  devFallbackFor,
} from "@/lib/dev-mock-location";
import {
  useCallback,
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { BackgroundLocationDisclosure } from "@/components/BackgroundLocationDisclosure";
import { readArrivalFix, within, type ArrivalFix, type ArrivalRead } from "@/lib/arrival-check";
import { isPlusCode, ownPlacesOn, readableNameForSpot, rememberExactPlace, setPlaceSearchBias } from "@/lib/google-places";

/**
 * Persisted marker that the user explicitly tapped "Not now" on the Play
 * prominent-disclosure screen. Automatic (non user-initiated) requests skip the
 * disclosure while this is set so we don't nag on every trip; a user-initiated
 * request can pass `{ force: true }` to show it again.
 */
const BACKGROUND_DISCLOSURE_DECLINED_KEY = "wheelers.backgroundLocation.disclosureDeclined";
const FOREGROUND_DISCLOSURE_DECLINED_KEY = "wheelers.foregroundLocation.disclosureDeclined";
/**
 * iOS: the explainer has no "Not now" (App Review 5.1.1(iv)) — it always goes
 * on to Apple's prompt, and iOS itself remembers the answer. So no "declined
 * before" shortcut there; a denial shows up as the OS permission state.
 */
const DISCLOSURE_CAN_BE_DECLINED = Platform.OS !== "ios";

type AppLocation = {
  lat: number;
  lng: number;
  address: string;
};

type LocationPermissionState = "idle" | "granted" | "denied";

type RequestBackgroundOptions = {
  /**
   * Show the prominent disclosure even if the user previously declined it.
   * Use for explicit user actions (e.g. a settings toggle), never for
   * automatic prompts.
   */
  force?: boolean;
  /**
   * The caller already showed the disclosure words and the driver tapped to go on (the Stay online popup says
   * what is collected, why, and that it runs with the app closed): go straight to the OS prompt.
   */
  disclosed?: boolean;
};

type LocationContextValue = {
  permissionState: LocationPermissionState;
  backgroundGranted: boolean;
  currentLocation: AppLocation | null;
  error: string | null;
  requestLocationAccess: (options?: { force?: boolean; disclosed?: boolean }) => Promise<void>;
  requestBackgroundLocationAccess: (options?: RequestBackgroundOptions) => Promise<void>;
  refreshLocation: () => Promise<void>;
  /** Where the phone is right now, for Go Online: a recent last-known spot, else a fresh one (up to 12 s), else why not. */
  locateNow: () => Promise<GoOnlineRead>;
  /** Dev builds only: the Lagos preset overriding the real GPS, if any. */
  mockLocation: MockLocationPreset | null;
  setMockLocation: (preset: MockLocationPreset | null) => Promise<void>;
};

const defaultValue: LocationContextValue = {
  permissionState: "idle",
  backgroundGranted: false,
  currentLocation: null,
  error: null,
  requestLocationAccess: async () => undefined,
  requestBackgroundLocationAccess: async () => undefined,
  refreshLocation: async () => undefined,
  locateNow: async () => ({ none: "error" }),
  mockLocation: null,
  setMockLocation: async () => undefined,
};

const LocationContext = createContext<LocationContextValue>(defaultValue);

/** A spot to go online from, or why there is none (no permission, location off, no fix yet). */
export type GoOnlineRead = { fix: { lat: number; lng: number } } | { none: "denied" | "off" | "timeout" | "error" };

/** How long one fresh read may take before we stop waiting on it (some Android phones never answer indoors). */
const FRESH_READ_LIMIT_MS = 12_000;
/** A last-known spot this recent is good enough to go online from: the watch corrects it within seconds. */
const GO_ONLINE_LAST_MAX_AGE_MS = 10 * 60_000;

function formatAddress(parts: Location.LocationGeocodedAddress[]): string | null {
  const first = parts[0];
  if (!first) {
    return null;
  }

  return [
    first.name,
    first.street,
    first.district,
    first.city,
    first.region,
  ]
    .filter((part): part is string => typeof part === "string" && part.trim().length > 0)
    // "GFVQ+VQ4" and "Unnamed Road" are not places anyone reads.
    .filter((part) => !isPlusCode(part) && !/^unnamed road$/i.test(part.trim()))
    .filter((part, index, list) => list.findIndex((item) => item.toLowerCase() === part.toLowerCase()) === index)
    .join(", ");
}

/** Metres between two nearby points; flat-earth is plenty at this scale. */
function metresBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dLat = (b.lat - a.lat) * 111_320;
  const dLng = (b.lng - a.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dLat, dLng);
}

/**
 * The words shown for where the phone is. Our own server first while our search is on (the road there, or a
 * landmark, and its area); else the phone's own lookup (it is free), and where it has no street there (a Plus Code
 * like "GFVQ+VQ4"), Google as before.
 * The pickup itself is always the exact point; this is only its name.
 */
async function resolveAddress(lat: number, lng: number): Promise<string> {
  const parts = await Location.reverseGeocodeAsync({ latitude: lat, longitude: lng }).catch(() => []);
  const fromPhone = formatAddress(parts);
  const street = parts[0]?.street;
  if (street && !isPlusCode(street) && !/^unnamed road$/i.test(street)) return fromPhone ?? street;
  // With our own search on, ours is asked after this anyway (ourNameForSpot): not twice.
  const fromGoogle = ownPlacesOn() ? null : await readableNameForSpot(lat, lng).catch(() => null);
  return fromGoogle ?? fromPhone ?? `Current location (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
}

/**
 * Our own server's name for the spot (the road there from our router, or a landmark, with its area), while our search
 * is on: it replaces the phone's when it arrives (Timi, 10 Dec 2026: Apple's lookup said "Ebun Street" for a rider on
 * Razak Balogun Street; our server names it right). Never waited for: on a slow connection it can take a few seconds,
 * and the phone's name is shown meanwhile. Null when off, or when our server cannot name it.
 */
async function ourNameForSpot(lat: number, lng: number): Promise<string | null> {
  if (!ownPlacesOn()) return null;
  return readableNameForSpot(lat, lng).catch(() => null);
}

/**
 * A name for any point, as the rider's own spot is named (a pin dropped on the map: Timi, 23 Dec 2026): our server's
 * name first while our search is on, else the phone's lookup, else Google's. The point itself is what the trip uses.
 */
export async function nameForPoint(lat: number, lng: number): Promise<string> {
  const ours = await ourNameForSpot(lat, lng);
  const name = ours ?? (await resolveAddress(lat, lng));
  // Nothing knew the spot: never "Current location" for a pin somewhere else.
  return name.startsWith("Current location (") ? `Pinned spot (${lat.toFixed(4)}, ${lng.toFixed(4)})` : name;
}

/**
 * The phone's fix for "I've arrived" / "Start trip": the last known one is read at once (taken if under 5 s old and
 * within 30 m), else a fresh one at the highest accuracy (up to 8 s), else the last if under 15 s old. When there is
 * none, the reason: denied (no permission), off (location services off), timeout or error.
 */
export function readDriverArrivalFix(): Promise<ArrivalRead> {
  const toFix = (p: Location.LocationObject | null): ArrivalFix | null =>
    p
      ? {
          lat: p.coords.latitude,
          lng: p.coords.longitude,
          accuracyM: typeof p.coords.accuracy === "number" ? p.coords.accuracy : null,
          at: typeof p.timestamp === "number" && Number.isFinite(p.timestamp) ? p.timestamp : Date.now(),
          mocked: (p as { mocked?: boolean }).mocked === true,
        }
      : null;
  return readArrivalFix({
    getFresh: async () =>
      typeof Location.getCurrentPositionAsync === "function"
        ? toFix(
            await Location.getCurrentPositionAsync({
              accuracy: Location.Accuracy.Highest,
              // Never open Android's "turn on location" dialog from a button the driver tapped for something else.
              mayShowUserSettingsDialog: false,
            }),
          )
        : null,
    getLast: async (maxAge) =>
      typeof Location.getLastKnownPositionAsync === "function"
        ? toFix(
            await within(Location.getLastKnownPositionAsync({ maxAge }), null, 3_000),
          )
        : null,
    whyNone: async () => {
      // Each call is raced against 2 s so "Checking…" can never hang here.
      const permission = await within(Location.getForegroundPermissionsAsync(), null, 2_000);
      if (permission && !permission.granted) return "denied";
      const services =
        typeof Location.hasServicesEnabledAsync === "function" ? await within(Location.hasServicesEnabledAsync(), true, 2_000) : true;
      return services ? null : "off";
    },
  });
}

export function LocationProvider({ children }: { children: ReactNode }) {
  const [permissionState, setPermissionState] = useState<LocationPermissionState>("idle");
  const [backgroundGranted, setBackgroundGranted] = useState(false);
  const [gpsLocation, setGpsLocation] = useState<AppLocation | null>(null);

  // Dev-only fake GPS (see dev-mock-location.ts). When set, it wins over the
  // real position everywhere downstream — matching, the map, pickup distances.
  const [mockLocation, setMockLocationState] = useState<MockLocationPreset | null>(null);
  useEffect(() => {
    if (!isMockLocationAvailable()) return;
    void loadMockLocationPreset().then(setMockLocationState);
  }, []);
  const setMockLocation = useCallback(async (preset: MockLocationPreset | null) => {
    if (!isMockLocationAvailable()) return;
    setMockLocationState(preset);
    await saveMockLocationPreset(preset);
  }, []);

  const currentLocation = useMemo<AppLocation | null>(() => {
    // A chosen preset first; then, in development, Ikorodu in place of a
    // simulator's default position in California; else where the phone is.
    const pretend = mockLocation ?? devFallbackFor(gpsLocation);
    return pretend ? { lat: pretend.lat, lng: pretend.lng, address: pretend.address } : gpsLocation;
  }, [mockLocation, gpsLocation]);

  // A dev preset stands in for the GPS spot, so it is sent as its point too.
  useEffect(() => {
    if (mockLocation) rememberExactPlace(mockLocation.address, mockLocation);
  }, [mockLocation]);

  // Place search ranks results by distance from the rider. Without this it has
  // no idea where they are and falls back to no bias at all.
  useEffect(() => {
    setPlaceSearchBias(
      currentLocation ? { lat: currentLocation.lat, lng: currentLocation.lng } : null,
    );
  }, [currentLocation]);
  const [error, setError] = useState<string | null>(null);
  const [disclosureVisible, setDisclosureVisible] = useState(false);
  const [disclosureScope, setDisclosureScope] = useState<"foreground" | "background">("background");
  const subscriptionRef = useRef<Location.LocationSubscription | null>(null);
  const disclosureResolverRef = useRef<((accepted: boolean) => void) | null>(null);

  /**
   * Google Play "Prominent Disclosure and Consent" requirement: before the
   * ACCESS_BACKGROUND_LOCATION runtime prompt we must show an in-app screen
   * that explains what is collected, why, and that it happens even when the
   * app is closed, and the user must affirmatively accept it. This resolves
   * `true` only when the user taps "Allow" on that screen.
   */
  const showDisclosure = useCallback((scope: "foreground" | "background"): Promise<boolean> => {
    // If a disclosure is already open, resolve the previous waiter as declined
    // so it never hangs, then hand the modal to the new caller.
    disclosureResolverRef.current?.(false);
    return new Promise<boolean>((resolve) => {
      disclosureResolverRef.current = resolve;
      setDisclosureScope(scope);
      setDisclosureVisible(true);
    });
  }, []);
  const showBackgroundDisclosure = useCallback(
    (): Promise<boolean> => showDisclosure("background"),
    [showDisclosure],
  );

  const settleDisclosure = useCallback((accepted: boolean) => {
    setDisclosureVisible(false);
    const resolve = disclosureResolverRef.current;
    disclosureResolverRef.current = null;
    resolve?.(accepted);
  }, []);

  // Last reverse-geocoded label. Reused while the device hasn't moved far,
  // so the geocoder is called on real movement, not on every 25 m tick —
  // Apple rate-limits it hard, and a hung lookup used to block the position
  // update behind it, freezing the driver's location entirely.
  const lastAddressRef = useRef<{ lat: number; lng: number; address: string } | null>(null);
  // Fixes looked up, and the newest one whose name is shown (lib: updateCurrentLocation).
  const fixNumberRef = useRef(0);
  const namedFixRef = useRef(0);
  // The newest GPS fix, so a name that comes back late lands on where the phone is now.
  const latestFixRef = useRef<{ lat: number; lng: number; accuracy: number | null } | null>(null);

  // The point a pickup of "where I am" is sent as, kept under its address.
  // Moved on a real move or a sharper fix, not on every few metres of GPS
  // wobble, so the price fetched for it a moment ago still matches.
  const exactSpotRef = useRef<{ lat: number; lng: number; address: string; accuracy: number | null } | null>(null);
  const pinExactSpot = useCallback(
    (address: string, lat: number, lng: number, accuracy: number | null) => {
      const previous = exactSpotRef.current;
      if (previous && previous.address === address) {
        const moved = metresBetween(previous, { lat, lng });
        const sharper = accuracy !== null && previous.accuracy !== null && accuracy < previous.accuracy - 5;
        const blurrier = accuracy !== null && previous.accuracy !== null && accuracy > previous.accuracy + 10;
        if (blurrier && moved < accuracy) return;
        if (moved < 15 && !sharper) return;
      }
      exactSpotRef.current = { lat, lng, address, accuracy };
      rememberExactPlace(address, { lat, lng });
    },
    [],
  );

  const updateCurrentLocation = useCallback(
    async (
      latitude: number,
      longitude: number,
      providedAddress?: string | null,
      accuracy: number | null = null,
    ) => {
      const cached = lastAddressRef.current;
      const nearCache =
        cached &&
        // About 60 metres: the address shown for a pickup is the one for this
        // spot, not for somewhere a few streets back (it was 330 metres).
        Math.abs(cached.lat - latitude) < 0.00055 &&
        Math.abs(cached.lng - longitude) < 0.00055;

      latestFixRef.current = { lat: latitude, lng: longitude, accuracy };
      // Coordinates land NOW — matching, the map arrow and GPS pings must
      // never wait on a network geocoder.
      setGpsLocation({
        lat: latitude,
        lng: longitude,
        address: providedAddress ?? cached?.address ?? "",
      });

      if (providedAddress) {
        lastAddressRef.current = { lat: latitude, lng: longitude, address: providedAddress };
        pinExactSpot(providedAddress, latitude, longitude, accuracy);
        return;
      }
      if (nearCache && cached) {
        pinExactSpot(cached.address, latitude, longitude, accuracy);
        return;
      }

      const showName = (address: string) => {
        namedFixRef.current = Math.max(namedFixRef.current, fix);
        // A name that comes back late still names where the phone is now, if the phone is within the same
        // 60 metres: the fixes that came meanwhile reused the old name and asked for none. It used to be attached
        // only to the very same point, so our server's name (a second or two from Lagos) was dropped and Apple's
        // stayed (Timi, 10 Dec 2026: still "Ebun Street" on Razak Balogun Street).
        const latest = latestFixRef.current;
        const here = latest && metresBetween(latest, { lat: latitude, lng: longitude }) < 60
          ? latest
          : { lat: latitude, lng: longitude, accuracy };
        lastAddressRef.current = { lat: here.lat, lng: here.lng, address };
        pinExactSpot(address, here.lat, here.lng, here.accuracy);
        setGpsLocation((prev) =>
          prev && prev.lat === here.lat && prev.lng === here.lng
            ? { ...prev, address }
            : prev,
        );
      };
      // Each fix looked up gets a number: a name that comes back after a newer fix has been named is old news.
      const fix = ++fixNumberRef.current;
      const newerShown = () => namedFixRef.current > fix;
      let oursShown = false;
      void resolveAddress(latitude, longitude)
        .then((address) => {
          // The phone's name, unless ours for this fix came first, or a newer fix is named already.
          if (address && !oursShown && !newerShown()) showName(address);
        })
        .catch(() => {});
      // Our server's name replaces the phone's when it comes, for this same fix only.
      void ourNameForSpot(latitude, longitude).then((ours) => {
        if (!ours || newerShown()) return;
        oursShown = true;
        showName(ours);
      });
    },
    [pinExactSpot],
  );

  const startWatchingLocation = useCallback(async () => {
    subscriptionRef.current?.remove();
    subscriptionRef.current = await Location.watchPositionAsync(
      {
        // The exact spot, not the neighbourhood: this is where a driver is sent.
        // Balanced can be a street or two out; High uses GPS.
        accuracy: Location.Accuracy.High,
        distanceInterval: 10,
        timeInterval: 5_000,
      },
      (position) => {
        void updateCurrentLocation(
          position.coords.latitude,
          position.coords.longitude,
          null,
          position.coords.accuracy ?? null,
        );
      },
    );
  }, [updateCurrentLocation]);

  const refreshLocation = useCallback(async (): Promise<void> => {
    try {
      // Something to show at once: where the phone last knew it was, if that is recent.
      const last = await Location.getLastKnownPositionAsync({ maxAge: 60_000, requiredAccuracy: 100 }).catch(() => null);
      if (last) await updateCurrentLocation(last.coords.latitude, last.coords.longitude, null, last.coords.accuracy ?? null);
      // Then the exact spot, the best fix the phone can give: this is what a pickup is set from.
      // Time-limited: on some Android phones this never answers indoors, and nothing after it would run.
      const position = await within(
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Highest }),
        null,
        FRESH_READ_LIMIT_MS,
      );
      if (!position) {
        if (!last) setError("Could not read your current location.");
        return;
      }
      await updateCurrentLocation(
        position.coords.latitude,
        position.coords.longitude,
        null,
        position.coords.accuracy ?? null,
      );
      setError(null);
    } catch (locationError) {
      setError(
        locationError instanceof Error
          ? locationError.message
          : "Could not read your current location.",
      );
    }
  }, [updateCurrentLocation]);

  const requestLocationAccess = useCallback(async (options?: { force?: boolean; disclosed?: boolean }): Promise<void> => {
    try {
      const foreground = await Location.getForegroundPermissionsAsync();
      let foregroundResult = foreground;
      if (!foreground.granted) {
        // Play policy: the OS runtime prompt must be IMMEDIATELY preceded by
        // an in-app disclosure with an affirmative action. This used to fire
        // the prompt cold on first mount — the exact reason the app was
        // rejected ("Inadequate Prominent Disclosure").
        if (!options?.force && !options?.disclosed && DISCLOSURE_CAN_BE_DECLINED) {
          const declined = await AsyncStorage.getItem(FOREGROUND_DISCLOSURE_DECLINED_KEY);
          if (declined) {
            setPermissionState("denied");
            setError("Location access is disabled.");
            return;
          }
        }
        if (foreground.canAskAgain && !options?.disclosed) {
          const accepted = await showDisclosure("foreground");
          if (!accepted && DISCLOSURE_CAN_BE_DECLINED) {
            await AsyncStorage.setItem(FOREGROUND_DISCLOSURE_DECLINED_KEY, "1");
            setPermissionState("denied");
            setError("Location access is disabled.");
            return;
          }
          await AsyncStorage.removeItem(FOREGROUND_DISCLOSURE_DECLINED_KEY);
        }
        foregroundResult = await Location.requestForegroundPermissionsAsync();
      }

      if (!foregroundResult.granted) {
        setPermissionState("denied");
        setError("Location access is disabled.");
        return;
      }

      setPermissionState("granted");
      setError(null);
      // Watch at once; the first read runs alongside, so a slow GPS never stops the watch from starting.
      void refreshLocation();
      await startWatchingLocation();
    } catch (locationError) {
      setPermissionState("denied");
      setError(
        locationError instanceof Error
          ? locationError.message
          : "Could not start location tracking.",
      );
    }
  }, [refreshLocation, showDisclosure, startWatchingLocation]);

  const requestBackgroundLocationAccess = useCallback(
    async (options?: RequestBackgroundOptions): Promise<void> => {
      try {
        const foreground = await Location.getForegroundPermissionsAsync();
        if (!foreground.granted) {
          await requestLocationAccess(options?.disclosed ? { force: true, disclosed: true } : undefined);
        }

        const refreshedForeground = await Location.getForegroundPermissionsAsync();
        if (!refreshedForeground.granted) {
          setBackgroundGranted(false);
          return;
        }

        const background = await Location.getBackgroundPermissionsAsync();
        if (background.granted) {
          setBackgroundGranted(true);
          return;
        }

        // Nothing more we can do if the OS won't ask again; avoid showing a
        // disclosure that leads nowhere.
        if (!background.canAskAgain) {
          setBackgroundGranted(false);
          return;
        }

        if (!options?.force && !options?.disclosed && DISCLOSURE_CAN_BE_DECLINED) {
          const declined = await AsyncStorage.getItem(BACKGROUND_DISCLOSURE_DECLINED_KEY);
          if (declined) {
            setBackgroundGranted(false);
            return;
          }
        }

        // Prominent disclosure MUST precede the runtime permission prompt.
        const accepted = options?.disclosed ? true : await showBackgroundDisclosure();
        if (!accepted && DISCLOSURE_CAN_BE_DECLINED) {
          await AsyncStorage.setItem(BACKGROUND_DISCLOSURE_DECLINED_KEY, "1");
          setBackgroundGranted(false);
          return;
        }

        await AsyncStorage.removeItem(BACKGROUND_DISCLOSURE_DECLINED_KEY);
        const backgroundResult = await Location.requestBackgroundPermissionsAsync();
        setBackgroundGranted(backgroundResult.granted);
      } catch (locationError) {
        setBackgroundGranted(false);
        setError(
          locationError instanceof Error
            ? locationError.message
            : "Could not enable background location.",
        );
      }
    },
    [requestLocationAccess, showBackgroundDisclosure],
  );

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const foreground = await Location.getForegroundPermissionsAsync();
        if (!foreground.granted) {
          if (!cancelled) {
            setPermissionState("idle");
            setBackgroundGranted(false);
          }
          return;
        }

        if (!cancelled) {
          setPermissionState("granted");
          setError(null);
        }

        void refreshLocation();

        const background = await Location.getBackgroundPermissionsAsync();
        if (!cancelled) {
          setBackgroundGranted(background.granted);
        }

        await startWatchingLocation();
      } catch (locationError) {
        if (!cancelled) {
          setPermissionState("denied");
          setError(
            locationError instanceof Error
              ? locationError.message
              : "Could not start location tracking.",
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      subscriptionRef.current?.remove();
      subscriptionRef.current = null;
      disclosureResolverRef.current?.(false);
      disclosureResolverRef.current = null;
    };
  }, [refreshLocation, startWatchingLocation]);

  // Back after a while away: the phone may have stopped sending this app its
  // position in the background, and nothing would start it again, so the
  // blue dot and "where you are" stayed where they were. Read it afresh and
  // watch again.
  useEffect(() => {
    let leftAt: number | null = null;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") {
        leftAt ??= Date.now();
        return;
      }
      const away = leftAt === null ? 0 : Date.now() - leftAt;
      leftAt = null;
      if (away < 30_000) return;
      void (async () => {
        const foreground = await Location.getForegroundPermissionsAsync().catch(() => null);
        if (!foreground?.granted) return;
        void refreshLocation();
        await startWatchingLocation().catch(() => undefined);
      })();
    });
    return () => subscription.remove();
  }, [refreshLocation, startWatchingLocation]);

  const locateNow = useCallback(async (): Promise<GoOnlineRead> => {
    const usable = (p: Location.LocationObject | null) =>
      p && Number.isFinite(p.coords.latitude) && Number.isFinite(p.coords.longitude) ? p : null;
    try {
      const permission = await within(Location.getForegroundPermissionsAsync(), null, 2_000);
      if (permission && !permission.granted) return { none: "denied" };
      const services = await within(Location.hasServicesEnabledAsync(), true, 2_000);
      if (!services) return { none: "off" };
      const position =
        usable(await within(Location.getLastKnownPositionAsync({ maxAge: GO_ONLINE_LAST_MAX_AGE_MS }).catch(() => null), null, 3_000)) ??
        usable(await within(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => null), null, FRESH_READ_LIMIT_MS));
      if (!position) return { none: "timeout" };
      void updateCurrentLocation(position.coords.latitude, position.coords.longitude, null, position.coords.accuracy ?? null);
      // The watch may never have started (a read that hung before this fix): start it now.
      if (!subscriptionRef.current) void startWatchingLocation().catch(() => undefined);
      return { fix: { lat: position.coords.latitude, lng: position.coords.longitude } };
    } catch {
      return { none: "error" };
    }
  }, [startWatchingLocation, updateCurrentLocation]);

  const value = useMemo<LocationContextValue>(
    () => ({
      permissionState,
      backgroundGranted,
      currentLocation,
      error,
      requestLocationAccess,
      requestBackgroundLocationAccess,
      refreshLocation,
      locateNow,
      mockLocation,
      setMockLocation,
    }),
    [
      backgroundGranted,
      currentLocation,
      error,
      permissionState,
      refreshLocation,
      locateNow,
      requestBackgroundLocationAccess,
      requestLocationAccess,
      mockLocation,
      setMockLocation,
    ],
  );

  return (
    <LocationContext.Provider value={value}>
      {children}
      <BackgroundLocationDisclosure
        scope={disclosureScope}
        visible={disclosureVisible}
        onAccept={() => settleDisclosure(true)}
        onDecline={() => settleDisclosure(false)}
      />
    </LocationContext.Provider>
  );
}

export function useAppLocation(): LocationContextValue {
  return useContext(LocationContext);
}

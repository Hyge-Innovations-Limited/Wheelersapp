import { hasTermsToAnswer, isNameNeeded } from "@/lib/rider-sign-in-state";
import { RIDER_TERMS_KEY } from "@/lib/terms-acceptance";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { StatusBar } from "expo-status-bar";
import * as NativeSplash from "expo-splash-screen";
import { StyleSheet, View } from "react-native";

import { SplashArt } from "@/components/launch-splash";
import { getCurrentProfile } from "@/lib/api";
import { launchArrived, slowLaunchStep } from "@/lib/launch-splash";

import {
  appVariant,
  offersBothSides,
  publicEntryRoute,
  switchAppSide,
  type VariantPublicRoute,
} from "@/lib/app-variant";
import { useAuth } from "@/lib/auth";
import {
  clearLogoutPending,
  clearStoredAuthState,
  getAuthenticatedRoute,
  getPostLoginRoute,
  persistAuthenticatedRole,
  readLogoutPending,
  readStoredAuthState,
  type AuthenticatedRoute,
  type StoredAuthState,
} from "@/lib/auth-state";
import { resolvePostAuthRoute, type PostAuthRoute } from "@/lib/post-auth";
import { prefetchRiderHistory } from "@/lib/rider-history";
import { prefetchWalletOverview } from "@/lib/wallet-overview";
import { armPushHold, notePushOpened, releasePushHold } from "@/lib/push-routing";
import { takePlace, type Place } from "@/lib/resume-place";

type SplashRoute = VariantPublicRoute | AuthenticatedRoute | PostAuthRoute | "/rider-new";

/**
 * Keep the brand splash on screen for at least this long. Auth state usually
 * resolves in a few hundred ms, which would flash the artwork and leave — the
 * splash is meant to be seen, so navigation waits out the remainder.
 */
const MIN_SPLASH_MS = 900;

/** Far longer than any transition: by then the root layout has long since hidden the splash. */
const SPLASH_SAFETY_NET_MS = 2500;

/**
 * ONE splash, always: components/launch-splash.tsx carries the native frame on, the W unmoved, until home is in place.
 *
 * There used to be a second act: 350ms after the native splash had already
 * been seen, a randomly chosen colour treatment faded in on top. Two of the
 * three variants differ from the native frame, so most launches showed a
 * splash, then a visibly different splash — the "double splash" riders and
 * drivers reported, intermittent because the pick was random.
 *
 * Metro launches already show the native splash for seconds while the bundle
 * builds, so dev leaves the moment auth resolves; release holds the frame
 * briefly, where the native phase is only a blink.
 */
const EFFECTIVE_MIN_SPLASH_MS = __DEV__ ? 0 : MIN_SPLASH_MS;

function prefetchHomeData(getAccessToken: () => Promise<string | null | undefined>) {
  void prefetchRiderHistory(getAccessToken);
  void prefetchWalletOverview(getAccessToken);
}

/** A login with no saved role: who they are, from the server; not reachable: the side the app opened on. */
async function restoreRole(token: string): Promise<StoredAuthState> {
  const side = appVariant === "driver" ? "DRIVER" : "RIDER";
  const profile = await Promise.race([
    getCurrentProfile({ accessToken: token }).catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000)),
  ]);
  const role = profile?.user.role;
  const known = role === "DRIVER" || role === "RIDER" ? role : side;
  // Not saved this time: asked again at the next launch.
  return persistAuthenticatedRole(known).catch(() => ({ role: known, onboardingComplete: true, onboardingRoute: getPostLoginRoute(known) }));
}

export default function SplashScreen() {
  const router = useRouter();
  const { getAccessToken, isReady } = useAuth();
  // Every splash is a fresh start of the UI: hold pushed taps until it has decided
  // (before the notifications provider's launch read, which runs after this render).
  useState(() => armPushHold());
  const hasNavigated = useRef(false);
  /** A driver's KYC is being asked for: the fallback below must not jump ahead of it. */
  const checkingDriver = useRef(false);
  const mountedAtRef = useRef(Date.now());
  const navTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The screen they were on when Android closed the app, opened over home (lib/resume-place). */
  const thenRef = useRef<Place | null>(null);

  function go(href: SplashRoute) {
    // A driver's app opens on the Feed (14 Nov 2026); Drive is one tab over, and
    // a remembered place or a tapped push still opens on top as before.
    router.replace((href === "/driver/(tabs)/home" ? "/driver/(tabs)/feed" : href) as never);
    const then = thenRef.current;
    thenRef.current = null;
    // A tapped push that arrived while this screen was deciding: it opens over home,
    // in place of the remembered place. A driver still being verified keeps the KYC route.
    const parked = releasePushHold();
    // (A tap parked while this goes to the KYC route, terms or /rider-new is dropped on purpose.)
    if (parked && (href === "/driver/(tabs)/home" || href === "/rider")) {
      setTimeout(() => {
        try {
          router.navigate(parked as never);
          notePushOpened(parked);
        } catch { /* stays on home */ }
      }, 60);
    } else if (then) {
      // Over home, so Back from it goes home as it would have.
      setTimeout(() => router.push({ pathname: then.pathname, params: then.params } as never), 60);
    }
    // The native splash is NOT hidden here. replace() only starts the journey:
    // the destination is still mounting and sliding in for a few hundred ms,
    // and hiding a frame later uncovered this JS screen underneath it — whose
    // frame is not pixel-identical to the baked one — as a second splash. The
    // root layout hides it when the destination's transition has ENDED. This
    // is only the net under that: a launch must never sit on a splash forever.
    setTimeout(() => {
      void NativeSplash.hideAsync().catch(() => undefined);
      launchArrived();
    }, SPLASH_SAFETY_NET_MS);
  }

  function navigate(href: SplashRoute) {
    if (hasNavigated.current) return;
    hasNavigated.current = true;

    const remaining = EFFECTIVE_MIN_SPLASH_MS - (Date.now() - mountedAtRef.current);
    if (remaining <= 0) {
      go(href);
      return;
    }

    navTimerRef.current = setTimeout(() => go(href), remaining);
  }

  useEffect(() => {
    return () => {
      if (navTimerRef.current) clearTimeout(navTimerRef.current);
      // Left some other way (e.g. the terms screen): routes go straight to the router from here.
      releasePushHold();
    };
  }, []);

  useEffect(() => {
    if (!isReady || hasNavigated.current) return;

    let cancelled = false;

    void (async () => {
      if (await readLogoutPending()) {
        // Signing out was cut short (the app was closed): finish it, so nothing signs them back in.
        await clearStoredAuthState();
        await clearLogoutPending();
        if (!cancelled && !hasNavigated.current) {
          navigate(publicEntryRoute);
        }
        return;
      }

      let storedAuthState = await readStoredAuthState();
      if (cancelled || hasNavigated.current) return;

      if (!storedAuthState) {
        const token = await getAccessToken();
        if (cancelled || hasNavigated.current) return;
        if (!token) {
          navigate(publicEntryRoute);
          return;
        }
        // A login is on the phone: never to sign in.
        storedAuthState = await restoreRole(token);
        if (cancelled || hasNavigated.current) return;
      }

      // Signed in on one side with the app started on the other (the side is
      // read once, at start): restart on the side the account belongs to.
      if (offersBothSides && storedAuthState) {
        // An account that both rides and drives stays on the side it was left on.
        const side =
          storedAuthState.role === "DRIVER" ? "driver" : storedAuthState.role === "RIDER" ? "rider" : appVariant;
        if (side !== appVariant && (await switchAppSide(side))) return;
      }

      if (storedAuthState?.role === "DRIVER") {
        // A driver's place depends on their KYC, which only the server knows.
        // Going straight to the dashboard here let a driver who signed up,
        // closed the app and came back skip verification entirely.
        checkingDriver.current = true;
        const token = await getAccessToken();
        if (cancelled || hasNavigated.current) return;
        if (!token) {
          navigate(publicEntryRoute);
          return;
        }
        const route = await resolvePostAuthRoute(storedAuthState, token);
        if (cancelled || hasNavigated.current) return;
        // A driver cleared to drive goes back to where they were; one still being verified does not.
        if (route === "/driver/(tabs)/home") thenRef.current = await takePlace("driver");
        if (cancelled || hasNavigated.current) return;
        navigate(route);
        return;
      }

      // Signed in, but they left the terms unanswered: back to them, then on.
      if (storedAuthState && (await hasTermsToAnswer())) {
        if (cancelled || hasNavigated.current) return;
        hasNavigated.current = true;
        const next = { pathname: (await isNameNeeded()) ? "/rider-new" : "/rider", params: {} };
        releasePushHold();
        router.replace({ pathname: "/legal", params: { mode: "answer", who: RIDER_TERMS_KEY, next: JSON.stringify(next) } });
        return;
      }

      // Signed in, but they left before giving a name: that is where they go.
      if (storedAuthState && (await isNameNeeded())) {
        if (cancelled || hasNavigated.current) return;
        navigate("/rider-new");
        return;
      }

      const route = getAuthenticatedRoute(storedAuthState);
      if (route === "/rider") {
        prefetchHomeData(getAccessToken);
        thenRef.current = await takePlace("rider");
        if (cancelled || hasNavigated.current) return;
      }
      navigate(route);
    })().catch(async () => {
      // Something on the phone could not be read: still never sign-in for someone with a login.
      const token = await getAccessToken().catch(() => null);
      if (cancelled || hasNavigated.current) return;
      if (!token) navigate(publicEntryRoute);
      else if (appVariant === "driver") navigate(await resolvePostAuthRoute({ role: "DRIVER", onboardingComplete: true, onboardingRoute: "/driver/(tabs)/home" }, token).catch(() => "/driver/onboarding/pending" as const));
      else navigate("/rider");
    });

    return () => {
      cancelled = true;
    };
  }, [getAccessToken, isReady, router]);

  // Taking long: to sign in only when there is no login on the phone (it used to be everyone, signed in or not).
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      void getAccessToken().catch(() => null).then((token) => {
        const step = slowLaunchStep({ decided: hasNavigated.current, checkingDriver: checkingDriver.current, hasToken: Boolean(token) });
        if (live && step === "sign-in") navigate(publicEntryRoute);
      });
    }, EFFECTIVE_MIN_SPLASH_MS + 1200);

    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [getAccessToken]);

  return <SplashShell />;
}

/**
 * Seen only under the launch splash (components/launch-splash.tsx), or when this route is opened again later in the
 * run: the same picture. Nothing to tap: where they go is decided above, never by a stray touch.
 */
function SplashShell() {
  return (
    <View style={styles.root}>
      <StatusBar style="light" backgroundColor="#FF7700" />
      <SplashArt lineOpacity={1} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: "#FF7700",
  },
});

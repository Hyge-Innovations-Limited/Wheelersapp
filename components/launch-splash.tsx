import { useCallback, useEffect, useRef, useState } from "react";
import { requireOptionalNativeModule } from "expo";
import * as NativeSplash from "expo-splash-screen";
import { AccessibilityInfo, Animated, Easing, Image, Platform, StyleSheet, View } from "react-native";

import { appVariant } from "@/lib/app-variant";
import { LEAVE_MS, LINE_FADE_MS, SLOW_AFTER_MS, nativeSplashOf, onLaunchArrived } from "@/lib/launch-splash";

const ORANGE = "#FF7700";
const CREAM = "#FFF8EC";

/** The installed build's version; null when this build cannot say. */
function installedVersion(): string | null {
  try {
    return requireOptionalNativeModule<{ nativeApplicationVersion?: string | null }>("ExpoApplication")?.nativeApplicationVersion ?? null;
  } catch {
    return null;
  }
}

const NATIVE = nativeSplashOf({ os: Platform.OS, apiLevel: Platform.OS === "android" ? Number(Platform.Version) : 0, version: installedVersion() });

/** The W, and the W with the line under it: the same W in the same place (119 pt, dead centre) in both. */
export function SplashArt({ lineOpacity, onReady }: { lineOpacity: Animated.Value | number; /** Once for each picture. */ onReady?: () => void }) {
  return (
    <>
      <View style={[StyleSheet.absoluteFill, styles.center]}>
        <Image source={require("../assets/images/splash-logo.png")} style={styles.logo} fadeDuration={0} onLoadEnd={onReady} accessibilityIgnoresInvertColors />
      </View>
      <Animated.View style={[StyleSheet.absoluteFill, styles.center, { opacity: lineOpacity }]}>
        <Image
          source={require("../assets/images/splash-ios-tagline.png")}
          style={styles.logoAndLine}
          fadeDuration={0}
          onLoadEnd={onReady}
          accessibilityIgnoresInvertColors
          accessibilityLabel="Wheelers. Your price. Your ride. Your safety."
        />
      </Animated.View>
    </>
  );
}

/** Over every screen while the app opens, then gone for the rest of the run. See lib/launch-splash.ts. */
export function LaunchSplash() {
  const [gone, setGone] = useState(NATIVE === "line-at-bottom");
  const [slow, setSlow] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const line = useRef(new Animated.Value(NATIVE === "w-and-line" ? 1 : 0)).current;
  const driver = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(1)).current;
  const scale = useRef(new Animated.Value(1)).current;
  const dot = useRef(new Animated.Value(0.25)).current;
  const still = useRef(false);
  const pictures = useRef(0);

  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then((on) => { still.current = on; }).catch(() => undefined);
  }, []);

  // The pictures are up: the phone's splash comes down onto the same frame, and the rest fades in.
  const ready = useCallback(() => {
    pictures.current += 1;
    if (pictures.current !== 2) return;
    requestAnimationFrame(() => {
      void NativeSplash.hideAsync().catch(() => undefined);
      Animated.parallel([
        Animated.timing(line, { toValue: 1, duration: LINE_FADE_MS, useNativeDriver: true }),
        Animated.timing(driver, { toValue: 1, duration: LINE_FADE_MS, useNativeDriver: true }),
      ]).start();
    });
  }, [driver, line]);

  // Home is in place underneath: the W grows a touch and the orange fades.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = onLaunchArrived(() => {
      void NativeSplash.hideAsync().catch(() => undefined);
      setLeaving(true);
      Animated.parallel([
        Animated.timing(opacity, { toValue: 0, duration: LEAVE_MS, easing: Easing.out(Easing.quad), useNativeDriver: true }),
        Animated.timing(scale, { toValue: still.current ? 1 : 1.15, duration: LEAVE_MS, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      ]).start();
      // By the clock, not the animation's end: a splash must never stay over the app.
      timer = setTimeout(() => setGone(true), LEAVE_MS + 50);
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, [opacity, scale]);

  useEffect(() => {
    if (gone) return;
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, [gone]);

  useEffect(() => {
    if (!slow || gone || still.current) return;
    const breathe = Animated.loop(Animated.sequence([
      Animated.timing(dot, { toValue: 1, duration: 800, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      Animated.timing(dot, { toValue: 0.25, duration: 800, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
    ]));
    breathe.start();
    return () => breathe.stop();
  }, [dot, gone, slow]);

  if (gone) return null;

  return (
    <Animated.View pointerEvents={leaving ? "none" : "auto"} style={[StyleSheet.absoluteFill, styles.cover, { opacity }]}>
      <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ scale }] }]}>
        <SplashArt lineOpacity={line} onReady={ready} />
      </Animated.View>
      {slow ? <View style={[StyleSheet.absoluteFill, styles.center]}><Animated.View style={[styles.dot, { opacity: dot }]} /></View> : null}
      {appVariant === "driver" ? <Animated.Text style={[styles.driver, { opacity: driver }]}>DRIVER</Animated.Text> : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  cover: { backgroundColor: ORANGE, zIndex: 1000, elevation: 1000 },
  center: { alignItems: "center", justifyContent: "center" },
  logo: { width: 120, height: 120 },
  logoAndLine: { width: 300, height: 300 },
  // Under the line, which sits 100 pt below the middle.
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: CREAM, transform: [{ translateY: 140 }] },
  driver: {
    position: "absolute", bottom: 48, left: 0, right: 0, textAlign: "center",
    color: CREAM, fontFamily: "ClashDisplay_500Medium", fontSize: 13, letterSpacing: 6,
  },
});

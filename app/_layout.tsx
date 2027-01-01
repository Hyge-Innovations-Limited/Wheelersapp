import "fast-text-encoding";
import "react-native-reanimated";
import { GestureHandlerRootView } from "react-native-gesture-handler";

import { useFonts } from "expo-font";
import {
  BricolageGrotesque_700Bold,
  BricolageGrotesque_800ExtraBold,
} from "@expo-google-fonts/bricolage-grotesque";
import {
  HankenGrotesk_400Regular,
  HankenGrotesk_500Medium,
  HankenGrotesk_600SemiBold,
  HankenGrotesk_700Bold,
  HankenGrotesk_800ExtraBold,
} from "@expo-google-fonts/hanken-grotesk";
import { Stack, router as rootRouter, usePathname } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { Text, TextInput } from "react-native";

// Cap Dynamic Type scaling globally so layouts don't break on devices
// with large accessibility text (especially smaller screens like iPhone 14).
(Text as any).defaultProps = {
  ...(Text as any).defaultProps,
  maxFontSizeMultiplier: 1.2,
};
(TextInput as any).defaultProps = {
  ...(TextInput as any).defaultProps,
  maxFontSizeMultiplier: 1.2,
};

import { AppLockOverlay, AppLockProvider } from "@/lib/app-lock";
import { AuthProvider, useAuth } from "@/lib/auth";
import { StayOnlinePopupHost } from "@/components/stay-online-popup";
import { LaunchSplash } from "@/components/launch-splash";
import { OtaUpdatingOverlay } from "@/components/ota-updating";
import { SessionKeeper } from "@/components/session-keeper";
import { WarmCopies } from "@/components/warm-copies";
import { launchArrived } from "@/lib/launch-splash";
import { LocationProvider } from "@/lib/location";
import { AppNotificationsProvider } from "@/lib/notifications";
import "@/lib/our-places-setup"; // our own place search: the server address and sign-in, once
import { InterstateRequestsProvider } from "@/lib/interstate-requests-context";
import { RideSessionProvider } from "@/lib/ride-session";
import { RiderTripLiveActivity } from "@/components/trip-live-activity";
import { RiderPushBridge } from "@/components/rider/push-ride-bridge";
import { isDriverApp } from "@/lib/app-variant";
import { armPushHold, releasePushHoldAndNavigate, setPushFallbackNavigator } from "@/lib/push-routing";
import { RiderLiveCallHost } from "@/lib/live-call/hosts";
import { ThemeProvider, useAppTheme } from "@/lib/theme-context";
import { useOtaUpdates } from "@/lib/ota-updates";
import { useRememberPlace } from "@/hooks/use-remember-place";
import { pickUpInviteOnLaunch } from "@/lib/invite-pickup";
import { theme } from "@/theme";

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [loaded] = useFonts({
    ClashDisplay_400Regular: require("../assets/fonts/ClashDisplay-Regular.ttf"),
    ClashDisplay_500Medium: require("../assets/fonts/ClashDisplay-Medium.ttf"),
    ClashDisplay_600Semibold: require("../assets/fonts/ClashDisplay-Semibold.ttf"),
    ClashDisplay_700Bold: require("../assets/fonts/ClashDisplay-Bold.ttf"),
    Shrikhand_400Regular: require("../assets/fonts/Shrikhand-Regular.ttf"),
    // The rider side's type: Bricolage Grotesque for headings and prices,
    // Hanken Grotesk for everything else.
    BricolageGrotesque_700Bold,
    BricolageGrotesque_800ExtraBold,
    HankenGrotesk_400Regular,
    HankenGrotesk_500Medium,
    HankenGrotesk_600SemiBold,
    HankenGrotesk_700Bold,
    HankenGrotesk_800ExtraBold,
  });

  // Held from the very first render: the splash mounts a commit later, and the
  // notifications provider's launch read can come first.
  useState(() => armPushHold());

  if (!loaded) {
    return null;
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider>
        <AuthProvider>
          <LocationProvider>
            <RideSessionProvider>
              <AppNotificationsProvider>
                  <InterstateRequestsProvider>
                  <AppLockProvider>
                    {/* The driver app's calls live in the driver layout, on the driver's socket. */}
                    {isDriverApp ? <ThemedLayout /> : <RiderLiveCallHost><ThemedLayout /></RiderLiveCallHost>}
                    <AuthAppLockOverlay />
                    <SessionKeeper />
                    {/* The Stay online popups (Always online setup), drawn over every screen. */}
                    {isDriverApp ? <StayOnlinePopupHost /> : null}
                    <WarmCopies />
                    {/* The rider's trip on the lock screen and in the Dynamic Island (iPhone). */}
                    <RiderTripLiveActivity />
                    {isDriverApp ? null : <RiderPushBridge />}
                  </AppLockProvider>
                  </InterstateRequestsProvider>
              </AppNotificationsProvider>
            </RideSessionProvider>
          </LocationProvider>
        </AuthProvider>
      </ThemeProvider>
      <LaunchSplash />
      {/* Over everything, the splash too: an update installing (lib/ota-updates.ts). */}
      <OtaUpdatingOverlay />
    </GestureHandlerRootView>
  );
}

function ThemedLayout() {
  const { isDark } = useAppTheme();
  useOtaUpdates();
  // Where they are, so an app Android closed in the background opens there again.
  useRememberPlace();
  // A friend's invite link that led to this install: its code, for the account about to be made.
  useEffect(() => {
    pickUpInviteOnLaunch();
  }, []);
  // Failsafe: a tapped push is held while the splash decides where to go. If the
  // splash is skipped (a deep link, a fast refresh), let go as soon as another screen shows.
  const pathname = usePathname();
  useEffect(() => {
    setPushFallbackNavigator((href) => rootRouter.navigate(href as never));
    return () => setPushFallbackNavigator(null);
  }, []);
  useEffect(() => {
    // An invite link (/join/CODE) only passes through to the splash: like it, no reason to let go of a held tap.
    if (pathname === "/" || pathname === "/splash" || pathname.startsWith("/join/")) return;
    releasePushHoldAndNavigate();
    // The net under transitionEnd: the launch splash never stays over a screen that is there.
    const timer = setTimeout(launchArrived, 2500);
    return () => clearTimeout(timer);
  }, [pathname]);

  return (
    <>
      <StatusBar
        style={isDark ? "light" : "dark"}
        backgroundColor={isDark ? theme.colors.black : theme.colors.offWhite}
      />
      <Stack
        // ONE splash per launch. The native splash comes down when the first real
        // screen has finished arriving — not when navigation to it merely starts,
        // which left the JS splash route showing through for the length of the slide.
        screenListeners={({ route }) => ({
          transitionEnd: (event) => {
            if (event.data.closing || route.name === "index" || route.name === "splash" || route.name.startsWith("join/")) return;
            void SplashScreen.hideAsync().catch(() => undefined);
            launchArrived();
          },
        })}
        screenOptions={{
          headerShown: false,
          contentStyle: {
            backgroundColor: isDark
              ? theme.colors.black
              : theme.colors.offWhite,
          },
          animation: "slide_from_right",
        }}>
        {/* The email is compulsory: no swipe back past it. */}
        <Stack.Screen name="rider-email" options={{ gestureEnabled: false }} />
      </Stack>
    </>
  );
}

function AuthAppLockOverlay() {
  const { logout } = useAuth();

  return <AppLockOverlay onForgotPin={logout} />;
}

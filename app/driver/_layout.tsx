import { Stack } from 'expo-router';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { DriverNoticeBanner } from '@/components/driver-notice-banner';
import { DriverTripRouter } from '@/components/driver-trip-router';
import { DriverSessionProvider } from '@/lib/driver-session';
import { DriverTripLiveActivity } from '@/components/trip-live-activity';
import { DriverLiveCallHost } from '@/lib/live-call/hosts';
import { useDriverKycLock } from '@/lib/use-driver-kyc-lock';
import { useDriverPhoneLock } from '@/lib/use-driver-phone-lock';
import { useDriverSession } from '@/lib/driver-session';
import { theme } from '@/theme';

/** Covers any driver screen an unapproved driver lands on while the lock moves them to verification. */
function DriverKycLock() {
  const covered = useDriverKycLock();
  if (!covered) return null;
  return (
    <View style={styles.cover} pointerEvents="auto">
      <ActivityIndicator color={theme.colors.orange} />
    </View>
  );
}

/** A driver with no proved number is taken to Your phone number (not during a trip). */
function DriverPhoneLock() {
  const { session } = useDriverSession();
  useDriverPhoneLock(Boolean(session.currentRide));
  return null;
}

export default function DriverLayout() {
  return (
    <DriverSessionProvider>
      <DriverLiveCallHost>
      <DriverTripRouter />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(tabs)" />
        {/* The screen draws its own dimmed backdrop and bottom sheet: a page-sheet modal put a second grey card above
            it on iPhone (Timi, 27 Dec 2026: "something on top, bad UI"). */}
        <Stack.Screen name="incoming-request" options={{ presentation: 'transparentModal', animation: 'fade' }} />
        <Stack.Screen name="pending-bid" options={{ presentation: 'modal' }} />
        <Stack.Screen name="navigation" />
        <Stack.Screen name="face-check" />
        <Stack.Screen name="arrived" />
        <Stack.Screen name="active-trip" />
        <Stack.Screen name="group-trip" />
        <Stack.Screen name="earnings" />
        <Stack.Screen name="payout" />
        <Stack.Screen name="withdraw" />
        <Stack.Screen name="stellar" />
        <Stack.Screen name="stellar-send" />
        <Stack.Screen name="stellar-transfer" />
        <Stack.Screen name="stellar-trip" />
        <Stack.Screen name="profile" />
        <Stack.Screen name="docs" />
        <Stack.Screen name="doc-upload" />
        <Stack.Screen name="change-car" />
        <Stack.Screen name="legal-details" />
        <Stack.Screen name="verify-phone" />
        <Stack.Screen name="new-post" options={{ presentation: 'modal' }} />
        <Stack.Screen name="my-posts" />
      </Stack>
      <DriverNoticeBanner />
      <DriverKycLock />
      <DriverPhoneLock />
      {/* The driver's trip on the lock screen and in the Dynamic Island (iPhone). */}
      <DriverTripLiveActivity />
      </DriverLiveCallHost>
    </DriverSessionProvider>
  );
}

const styles = StyleSheet.create({
  cover: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.offWhite,
    zIndex: 1000,
  },
});

import { useCallback, useEffect, useState } from 'react';
import { Alert, AppState, Pressable, StyleSheet } from 'react-native';

import { AppText, OnLight } from '@/components/app-text';
import { ScheduledBadge } from '@/components/scheduled-badge';
import { getAccessTokenWithRetry } from '@/lib/access-token';
import { getDriverBookedRides, type DriverBookedRide } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useDriverSession } from '@/lib/driver-session';
import { scheduledLabel } from '@/lib/scheduled-label';
import { theme } from '@/theme';

const REFRESH_MS = 60_000;

function naira(amount: number): string {
  return `₦${Math.round(amount).toLocaleString('en-NG')}`;
}

/** The driver's next ride booked for later (23 Dec 2026): when, where, and a cancel. Nothing when none. */
export function DriverBookedRides() {
  const { getAccessToken } = useAuth();
  const { cancelTrip } = useDriverSession();
  const [rides, setRides] = useState<DriverBookedRide[]>([]);

  const load = useCallback(async () => {
    const accessToken = await getAccessTokenWithRetry(getAccessToken).catch(() => null);
    if (!accessToken) return;
    const { items } = await getDriverBookedRides({ accessToken });
    setRides(Array.isArray(items) ? items : []);
  }, [getAccessToken]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void load();
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [load]);

  const next = rides[0];
  if (!next) return null;
  const label = scheduledLabel({ scheduled: true, scheduledFor: next.scheduledFor }) ?? 'Scheduled ride';
  const pay = typeof next.driverEarningsNgn === 'number' ? next.driverEarningsNgn : next.agreedFareNgn;

  const open = () => {
    Alert.alert(label, `${next.pickupAddress}\nto ${next.destAddress}${next.riderName ? `\nRider: ${next.riderName}` : ''}\nYou get ${naira(pay)}`, [
      { text: 'Keep ride', style: 'cancel' },
      {
        text: 'Cancel ride',
        style: 'destructive',
        onPress: () =>
          Alert.alert('Cancel this ride?', 'The rider gets their money back.', [
            { text: 'Keep ride', style: 'cancel' },
            {
              text: 'Cancel ride',
              style: 'destructive',
              onPress: () => {
                setRides((list) => list.filter((r) => r.rideId !== next.rideId));
                void cancelTrip(next.rideId, 'driver_cancelled_booked')
                  .catch(() => Alert.alert('Could not cancel', 'Please try again.'))
                  .finally(() => void load());
              },
            },
          ]),
      },
    ]);
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}. ${next.pickupAddress} to ${next.destAddress}`}
      onPress={open}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
      <OnLight>
        <ScheduledBadge label={rides.length > 1 ? `${label} · +${rides.length - 1} more` : label} />
        <AppText variant="bodySmall" numberOfLines={1}>
          {`${next.pickupAddress} → ${next.destAddress}`}
        </AppText>
        <AppText variant="bodySmall" color={theme.colors.muted} numberOfLines={1}>
          {`You get ${naira(pay)} · Go online before pickup`}
        </AppText>
      </OnLight>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.colors.white,
    borderRadius: theme.radius.lg,
    borderWidth: 1.5,
    borderColor: theme.colors.red,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 4,
  },
  pressed: { opacity: 0.85 },
});

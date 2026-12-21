import { Ionicons } from '@expo/vector-icons';
import { Href, useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppScreen } from '@/components/app-screen';
import { AppText, OnLight } from '@/components/app-text';
import { DriverEndedList } from '@/components/driver-ended-list';
import { DriverRequestFeed } from '@/components/driver-request-feed';
import { TopUpSheet } from '@/components/TopUpSheet';
import { useEndedRequests } from '@/hooks/use-ended-requests';
import { useDriverSession } from '@/lib/driver-session';
import { useResponsive } from '@/lib/responsive';
import { theme } from '@/theme';

function formatNgn(amount: number): string {
  return `₦${Math.round(amount).toLocaleString('en-NG')}`;
}

function tripScreenFor(status: string): Href | null {
  switch (status) {
    case 'navigating': return '/driver/navigation' as Href;
    case 'arrived': return '/driver/arrived' as Href;
    case 'active': return '/driver/active-trip' as Href;
    default: return null;
  }
}

/**
 * Everything in flight, in one place: the trip you're on, requests you
 * haven't answered, bids waiting on riders, negotiations mid-counter — and
 * any booking you walked away from, still here to come back to. Live work
 * lives HERE; History is only for what's finished, one tap away at the top right, beside the title
 * (Timi, 21 Dec 2026: it sat at the foot, wide, easy to miss).
 */
export default function DriverActiveScreen() {
  const router = useRouter();
  const { session } = useDriverSession();
  const responsive = useResponsive();

  const ended = useEndedRequests();
  const [side, setSide] = useState<'live' | 'ended'>('live');
  const onEnded = ended.enabled && side === 'ended';

  const currentRide = session.currentRide;
  const tripScreen = tripScreenFor(session.status);
  const liveCount =
    session.offers.length +
    Object.values(session.pendingBids).filter((bid) => !bid.outcome).length;
  const showFeed =
    liveCount > 0 ||
    // What the Ended side has is there; the rest stays here.
    Object.values(session.pendingBids).some((bid) => bid.outcome && !ended.all.has(bid.offer.rideId)) ||
    session.missedOffers.some((entry) => !ended.all.has(entry.offer.rideId));

  return (
    <AppScreen
      safeAreaEdges={['top', 'left', 'right']}
      contentStyle={[styles.container, { gap: responsive.scale(14) }]}>
      <View style={styles.header}>
        <AppText variant="h1" numberOfLines={1} style={styles.title}>Active</AppText>
        <OnLight>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="History"
          hitSlop={8}
          onPress={() => router.push('/driver/(tabs)/history?tab=bids' as Href)}
          style={({ pressed }) => [styles.history, pressed && styles.pressed]}>
          <OnLight>
          <Ionicons color={theme.colors.black} name="time-outline" size={20} />
          <AppText variant="bodyMedium" numberOfLines={1}>History</AppText>
          <Ionicons color={theme.colors.orange} name="chevron-forward" size={18} />
          </OnLight>
        </Pressable>
        </OnLight>
      </View>

      {currentRide && tripScreen ? (
        <OnLight>
        <Pressable
          onPress={() => router.push(tripScreen)}
          style={({ pressed }) => [styles.tripCard, pressed && styles.pressed]}>
          <OnLight>
          <View style={styles.tripCopy}>
            <AppText variant="label" color={theme.colors.green}>
              Trip in progress · {formatNgn(currentRide.fareNgn)}
              {currentRide.paymentMethod === 'CASH' ? ' · cash' : currentRide.riderPaid ? ' · paid' : ''}
            </AppText>
            <AppText variant="bodySmall" color={theme.colors.muted} numberOfLines={1}>
              {session.status === 'active'
                ? `To ${currentRide.destination.address}`
                : `Pickup at ${currentRide.pickup.address}`}
            </AppText>
          </View>
          <AppText variant="h3" color={theme.colors.orange}>›</AppText>
          </OnLight>
        </Pressable>
        </OnLight>
      ) : null}

      {ended.enabled ? (
        <View style={styles.sides}>
          {([['live', `Live ${liveCount}`], ['ended', `Ended ${ended.items.length}`]] as const).map(([key, label]) => {
            const on = (key === 'ended') === onEnded;
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                key={key}
                onPress={() => setSide(key)}
                style={[styles.side, on && styles.sideOn]}>
                <AppText variant="label" color={on ? theme.colors.white : theme.colors.muted}>{label}</AppText>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {onEnded ? (
        <DriverEndedList dismiss={ended.dismiss} items={ended.items} />
      ) : !showFeed && !currentRide ? (
        <View style={styles.emptyWrap}>
          <AppText variant="h3" style={styles.emptyTitle}>Nothing in flight</AppText>
          <AppText variant="body" color={theme.colors.muted} style={styles.emptyText}>
            {session.status === 'offline'
              ? 'Go online to get requests'
              : 'Waiting for requests'}
          </AppText>
        </View>
      ) : (
        <DriverRequestFeed fullHeight onEnded={ended.all} />
      )}

      <TopUpSheet />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingTop: theme.spacing.lg,
    // As tall as the screen and no taller: the list scrolls inside.
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  title: {
    flexShrink: 1,
  },
  // Small, at the top right, always in view (Timi, 21 Dec 2026).
  history: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    backgroundColor: theme.colors.white,
    borderRadius: 999,
    borderWidth: theme.borders.thick,
    borderColor: theme.colors.black,
    paddingHorizontal: 14,
  },
  tripCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    backgroundColor: theme.colors.white,
    borderRadius: theme.radii.md,
    borderWidth: theme.borders.thick,
    borderColor: theme.colors.green,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.md,
    ...theme.shadows.card,
  },
  sides: {
    flexDirection: 'row',
    gap: 4,
    padding: 4,
    borderRadius: 16,
    backgroundColor: '#F1EADB',
  },
  side: {
    flex: 1,
    minHeight: 46,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sideOn: {
    backgroundColor: theme.colors.black,
  },
  tripCopy: {
    flex: 1,
    gap: 2,
  },
  pressed: {
    opacity: 0.7,
  },
  emptyWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.sm,
    paddingHorizontal: theme.spacing.xl,
  },
  emptyTitle: {
    textAlign: 'center',
  },
  emptyText: {
    textAlign: 'center',
  },
});

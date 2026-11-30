import { Ionicons } from '@expo/vector-icons';
import { Href, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppButton } from '@/components/app-button';
import { AppText, OnLight } from '@/components/app-text';
import { useDriverSession } from '@/lib/driver-session';
import { bidAgainButton, endedAgo, endedPrices, endedTitle, type EndedRequest } from '@/lib/late-bids';
import { theme } from '@/theme';

/** Ended requests: bid again on one that is still open; the rest say what happened and can be put away. */
export function DriverEndedList({ items, dismiss }: { items: EndedRequest[]; dismiss: (rideId: string) => void }) {
  const router = useRouter();
  const { session, openLateRequest } = useDriverSession();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  if (items.length === 0) {
    return (
      <View style={styles.empty}>
        <AppText variant="h3">Nothing here yet</AppText>
      </View>
    );
  }

  const driver = { onTrip: Boolean(session.currentRide), online: session.status !== 'offline' };
  return (
    <ScrollView contentContainerStyle={styles.list} showsVerticalScrollIndicator={false} style={styles.scroll}>
      {items.map((item) => {
        const button = bidAgainButton(item, driver);
        const ago = endedAgo(item.endedAt, now);
        return (
          <View key={item.rideId} style={[styles.card, !button && styles.quiet]}>
            <OnLight>
              <View style={styles.top}>
                <AppText color={item.state === 'searching' ? theme.colors.orange : theme.colors.muted} style={styles.flex} variant="bodySmall">
                  {[endedTitle(item), ago].filter(Boolean).join(' · ')}
                </AppText>
                {button && item.distanceKm !== null ? (
                  <AppText color={theme.colors.muted} variant="bodySmall">{`${item.distanceKm} km away`}</AppText>
                ) : null}
                <Pressable accessibilityLabel="Remove" accessibilityRole="button" hitSlop={10} onPress={() => dismiss(item.rideId)} style={styles.remove}>
                  <Ionicons color={theme.colors.muted} name="close" size={18} />
                </Pressable>
              </View>
              <AppText numberOfLines={1} variant="bodyMedium">{`${item.pickupArea} to ${item.destArea}`}</AppText>
              <AppText color={theme.colors.muted} variant="bodySmall">{endedPrices(item)}</AppText>
              {button ? (
                <AppButton
                  disabled={button.disabled}
                  onPress={() => {
                    if (openLateRequest(item)) router.push('/driver/incoming-request' as Href);
                  }}
                  title={button.title}
                />
              ) : null}
            </OnLight>
          </View>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  list: { gap: theme.spacing.md, paddingBottom: 120 },
  card: {
    gap: 6, padding: theme.spacing.md, borderRadius: theme.radii.md, borderWidth: 1, borderColor: theme.colors.borderLight, backgroundColor: theme.colors.white,
  },
  quiet: { backgroundColor: '#F6F0E3' },
  top: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm },
  flex: { flex: 1, minWidth: 0 },
  remove: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});

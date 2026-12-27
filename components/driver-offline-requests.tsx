import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText, OnLight } from '@/components/app-text';
import { ScheduledBadge } from '@/components/scheduled-badge';
import type { OfflineOffer } from '@/lib/offline-requests';
import { scheduledLabel } from '@/lib/scheduled-label';
import { routeWords } from '@/lib/trip-words';
import { theme } from '@/theme';

function formatNgn(amount: number): string {
  return `₦${Math.round(amount).toLocaleString('en-NG')}`;
}

/**
 * The requests an offline driver sees (25 Dec 2026), to look at only: no Accept, no price. A tap is Go Online, as the
 * button below; online, the real cards take their place.
 */
export function DriverOfflineRequests({ offers, onGoOnline }: { offers: OfflineOffer[]; onGoOnline: () => void }) {
  return (
    <ScrollView style={styles.list} contentContainerStyle={styles.listContent} showsVerticalScrollIndicator={false}>
      {offers.map((offer) => {
        const label = scheduledLabel(offer);
        const price = offer.riderOfferNgn ?? offer.fareEstimateNgn;
        return (
          <Pressable
            key={offer.rideId}
            accessibilityRole="button"
            accessibilityHint="Go online to bid"
            onPress={onGoOnline}
            style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
            <OnLight>
              {label ? <ScheduledBadge label={label} /> : null}
              <AppText variant="label" numberOfLines={1}>
                {routeWords(offer.pickup.address, offer.destination.address)}
              </AppText>
              <View style={styles.row}>
                <AppText variant="bodyMedium" color={theme.colors.orange} numberOfLines={1}>
                  {formatNgn(price)}
                </AppText>
                {typeof offer.pickupDistanceKm === 'number' ? (
                  <AppText variant="bodySmall" color={theme.colors.muted} numberOfLines={1}>
                    {`${offer.pickupDistanceKm < 10 ? offer.pickupDistanceKm.toFixed(1) : Math.round(offer.pickupDistanceKm)} km away`}
                  </AppText>
                ) : null}
              </View>
              {offer.yourOfferNgn ? (
                <AppText variant="bodySmall" color={theme.colors.muted} numberOfLines={1}>
                  {`Your offer ${formatNgn(offer.yourOfferNgn)}`}
                </AppText>
              ) : null}
            </OnLight>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  list: { maxHeight: 300 },
  listContent: { gap: 8 },
  card: {
    backgroundColor: theme.colors.white,
    borderRadius: theme.radius.lg,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 4,
    opacity: 0.94,
  },
  pressed: { opacity: 0.8 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
});

import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, StyleSheet, View } from 'react-native';
import { useFocusEffect } from 'expo-router';

import { RAvatar, RButton, RCard, RLink, RText, naira, rider } from '@/components/rider/kit';
import { UsdcPrice } from '@/components/rider/usdc-price';
import { getAccessTokenWithRetry } from '@/lib/access-token';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { toUserMessage } from '@/lib/error-messages';
import { onLateOffer, searchedLine, type LateView } from '@/lib/late-bids';
import { closeLate, getLateOffers, reopenLate } from '@/lib/late-bids-api';
import { reopenedRideIds } from '@/lib/push-routing';
import { useRideSession } from '@/lib/ride-session';
import { shortPlace } from '@/lib/trip-words';

/** The rider's ended search that a driver can still take; null with none, or while a ride is on. */
export function useLateOffer(active: boolean): { late: LateView | null; clear: () => void } {
  const { getAccessToken, user } = useAuth();
  const [late, setLate] = useState<LateView | null>(null);
  const focused = useRef(false);

  const load = useCallback(async () => {
    if (!active || !user || !focused.current) return;
    try {
      const token = await getAccessTokenWithRetry(getAccessToken);
      if (token) setLate(await getLateOffers(token));
    } catch {
      // Read again the next time Home opens.
    }
  }, [active, getAccessToken, user]);

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      void load();
      return () => { focused.current = false; };
    }, [load]),
  );
  useEffect(() => onLateOffer(() => void load()), [load]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') void load(); });
    return () => subscription.remove();
  }, [load]);

  return { late: active ? late : null, clear: () => setLate(null) };
}

/** "A driver can take you": their ended search, a driver on it. See offer runs the search again with that offer in it. */
export function LateOfferCard({ late, onDone, leave }: { late: LateView; onDone: () => void; leave?: () => void }) {
  const { getAccessToken } = useAuth();
  const { clearRide, restoreRide } = useRideSession();
  const [busy, setBusy] = useState<'see' | 'close' | null>(null);
  const first = late.offers[0]!;
  const more = late.offers.length - 1;

  async function act(kind: 'see' | 'close') {
    if (busy) return;
    setBusy(kind);
    try {
      const token = await getAccessTokenWithRetry(getAccessToken);
      if (!token) throw new Error('Please sign in again.');
      if (kind === 'close') {
        await closeLate(token, late.rideId);
      } else {
        await reopenLate(token, late.rideId);
        // Home opens the search by itself when it comes back from the server.
        reopenedRideIds.delete(late.rideId);
        (leave ?? clearRide)();
        await restoreRide();
      }
      onDone();
    } catch (error) {
      Alert.alert(kind === 'see' ? 'Could not open that' : 'Could not close that', toUserMessage(error, 'Try again.'));
      // Taken, or the driver has left: the card goes. A dropped connection: it stays.
      if (error instanceof ApiError && error.status === 409) onDone();
    } finally {
      setBusy(null);
    }
  }

  return (
    <RCard style={styles.card}>
      <View style={styles.head}>
        <RAvatar name={first.driverName} photoKey={first.driverPhotoKey} size={44} uri={first.driverPhotoUrl} />
        <View style={styles.words}>
          <RText variant="bodyBold">A driver can take you</RText>
          <RText color={rider.colors.muted} numberOfLines={1} variant="small">
            {`${first.driverName.split(' ')[0]} · ${first.etaMin} min away${more > 0 ? ` · ${more} more` : ''}`}
          </RText>
        </View>
        <View style={styles.priceCol}>
          <RText variant="figure">{naira(first.priceNgn)}</RText>
          <UsdcPrice ngn={first.priceNgn} />
        </View>
      </View>
      <RText color={rider.colors.muted} numberOfLines={2} variant="small">
        {[`${shortPlace(late.pickupAddress)} to ${shortPlace(late.destAddress)}`, searchedLine(late, Date.now())].filter(Boolean).join(' · ')}
      </RText>
      <RButton loading={busy === 'see'} onPress={() => void act('see')} size="md" title={late.offers.length > 1 ? 'See offers' : 'See offer'} />
      <RLink color={rider.colors.muted} onPress={() => void act('close')} title="I don't need a ride" />
    </RCard>
  );
}

const styles = StyleSheet.create({
  priceCol: { alignItems: 'flex-end', flexShrink: 0 },
  card: { gap: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  words: { flex: 1, minWidth: 0 },
});

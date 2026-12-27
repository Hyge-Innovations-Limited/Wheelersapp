import { useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import { ApiError, isBackendConfigured, postDriverOfflineRequests } from '@/lib/api';
import { getAccessTokenWithRetry, type AccessTokenGetter } from '@/lib/access-token';
import { parseRideOfferPayload, type RideOffer } from '@/lib/driver-session-reducer';

/**
 * Requests an offline driver may look at (Timi, 25 Dec 2026: "they should see it regardless if offline but not be
 * able to act"), and where they are while the app is open ("track drivers even if they're not online, so I can put
 * them to a request"). One call a minute while the Drive tab is open, offline, with a fix: the server keeps the
 * position (never their matching one) and answers with the cards, each to look at only. Never with the app closed.
 */
export const OFFLINE_POLL_MS = 60_000;

/** A card an offline driver looks at, with their own offer on it when one is still open (newer servers). */
export type OfflineOffer = RideOffer & { yourOfferNgn?: number };

/** The server's cards, as offers still open at `now`, rides for now first (as the server sends them). */
export function parseOfflineItems(items: unknown, now: number): OfflineOffer[] {
  if (!Array.isArray(items)) return [];
  const out: OfflineOffer[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const offer = parseRideOfferPayload(item as Record<string, unknown>, now);
    if (!offer || !offer.rideId) continue;
    const closes = Date.parse(offer.bidsCloseAt ?? offer.expiresAt);
    if (Number.isFinite(closes) && closes <= now) continue;
    // Their offer on a ride for later stays while they are offline (Timi, 27 Dec 2026): the card says it.
    const mine = Number((item as Record<string, unknown>).yourOfferNgn);
    out.push(Number.isFinite(mine) && mine > 0 ? { ...offer, yourOfferNgn: mine } : offer);
  }
  return out;
}

export function useOfflineRequests(input: {
  enabled: boolean;
  coords: { lat: number; lng: number } | null;
  getAccessToken: AccessTokenGetter;
}): OfflineOffer[] {
  const [offers, setOffers] = useState<OfflineOffer[]>([]);
  const coordsRef = useRef(input.coords);
  coordsRef.current = input.coords;
  const tokenRef = useRef(input.getAccessToken);
  tokenRef.current = input.getAccessToken;
  const hasFix = input.coords !== null;

  useEffect(() => {
    if (!input.enabled || !hasFix || !isBackendConfigured()) {
      setOffers([]);
      return;
    }
    let stopped = false;
    const load = async () => {
      const coords = coordsRef.current;
      if (stopped || AppState.currentState !== 'active' || !coords) return;
      try {
        const accessToken = await getAccessTokenWithRetry(tokenRef.current);
        if (!accessToken || stopped) return;
        const { items } = await postDriverOfflineRequests({ accessToken, lat: coords.lat, lng: coords.lng });
        if (!stopped) setOffers(parseOfflineItems(items, Date.now()));
      } catch (error) {
        // An older server has no such list: stop asking until the app opens again.
        if (error instanceof ApiError && error.status === 404) stopped = true;
      }
    };
    const first = setTimeout(() => void load(), 1_500);
    const timer = setInterval(() => void load(), OFFLINE_POLL_MS);
    const subscription = AppState.addEventListener('change', (next: AppStateStatus) => {
      if (next === 'active') void load();
    });
    return () => {
      stopped = true;
      clearTimeout(first);
      clearInterval(timer);
      subscription.remove();
    };
  }, [input.enabled, hasFix]);

  return offers;
}

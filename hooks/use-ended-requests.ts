import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { getAccessTokenWithRetry } from '@/lib/access-token';
import { useAuth } from '@/lib/auth';
import { useDriverSession } from '@/lib/driver-session';
import { endedInOrder, refusedLateBids, type EndedRequest } from '@/lib/late-bids';
import { getEndedRequests } from '@/lib/late-bids-api';

const SEEN_KEY = 'wheelers.driver.ended.seen';
const GONE_KEY = 'wheelers.driver.ended.dismissed';
const KEEP = 30;
const EVERY_MS = 20_000;

async function readIds(key: string): Promise<string[]> {
  try {
    const list = JSON.parse((await AsyncStorage.getItem(key)) ?? '[]') as unknown;
    return Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * The driver's Ended side: requests this driver bid on (the server's list) and those this phone was shown and did not
 * answer (remembered here, the last 30). Read when Active opens, every 20 s while it is open, and when one ends.
 */
export function useEndedRequests(): { enabled: boolean; items: EndedRequest[]; all: ReadonlySet<string>; dismiss: (rideId: string) => void; refresh: () => void } {
  const { getAccessToken } = useAuth();
  const { session, dismissBid } = useDriverSession();
  const [enabled, setEnabled] = useState(false);
  const [items, setItems] = useState<EndedRequest[]>([]);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const seen = useRef<string[] | null>(null);

  useEffect(() => {
    void readIds(GONE_KEY).then((ids) => setDismissed((now) => new Set([...ids, ...now])));
  }, []);

  // Every request on this phone now; it stays remembered when it ends.
  const shown = useMemo(
    () => [...session.offers.filter((o) => !o.isGroupRide).map((o) => o.rideId), ...session.missedOffers.map((m) => m.offer.rideId), ...Object.keys(session.pendingBids)],
    [session.offers, session.missedOffers, session.pendingBids],
  );
  const shownRef = useRef(shown);
  shownRef.current = shown;

  const bidsRef = useRef(session.pendingBids);
  bidsRef.current = session.pendingBids;

  const load = useCallback(async () => {
    try {
      if (seen.current === null) seen.current = await readIds(SEEN_KEY);
      const next = [...new Set([...shownRef.current, ...seen.current])].slice(0, KEEP);
      if (next.join() !== seen.current.join()) {
        seen.current = next;
        void AsyncStorage.setItem(SEEN_KEY, JSON.stringify(next)).catch(() => undefined);
      }
      const token = await getAccessTokenWithRetry(getAccessToken);
      if (!token) return;
      const answer = await getEndedRequests(token, next);
      setEnabled(answer.enabled);
      setItems(answer.items);
      for (const rideId of refusedLateBids(answer.items, bidsRef.current, Date.now())) dismissBid(rideId);
    } catch {
      // Kept as it was: read again in a moment.
    }
  }, [getAccessToken, dismissBid]);

  const key = shown.join() + Object.values(session.pendingBids).map((bid) => bid.outcome ?? '').join();
  useFocusEffect(
    useCallback(() => {
      void load();
      const timer = setInterval(() => void load(), EVERY_MS);
      return () => clearInterval(timer);
      // `key`: one arrived or ended.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [load, key]),
  );

  const dismiss = useCallback((rideId: string) => {
    setDismissed((now) => {
      const next = new Set([rideId, ...now]);
      void AsyncStorage.setItem(GONE_KEY, JSON.stringify([...next].slice(0, 100))).catch(() => undefined);
      return next;
    });
  }, []);

  // Live already: an open request, or a bid the rider has.
  const ordered = useMemo(() => {
    const live = new Set<string>([
      ...session.offers.map((o) => o.rideId),
      ...Object.entries(session.pendingBids).filter(([, bid]) => !bid.outcome).map(([rideId]) => rideId),
      ...(session.currentRide ? [session.currentRide.rideId] : []),
    ]);
    return endedInOrder(items, live, dismissed);
  }, [items, dismissed, session.offers, session.pendingBids, session.currentRide]);

  // Everything the server has as ended, put away or not.
  const all = useMemo(() => new Set(enabled ? items.map((r) => r.rideId) : []), [enabled, items]);

  return { enabled, items: ordered, all, dismiss, refresh: () => void load() };
}

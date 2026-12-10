import { useEffect } from "react";

import { getAccessTokenWithRetry } from "@/lib/access-token";
import { isBackendConfigured } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { readStoredAuthState } from "@/lib/auth-state";
import { prefetchCached } from "@/lib/kept-copy";
import { riderTripsCopy } from "@/lib/rider-trips";
import { walletOverviewCopy } from "@/lib/wallet-overview";
import { walletHistoryCopy } from "@/lib/wallet-transactions";

/**
 * Right after the app opens signed in (or a sign-in), the wallet's balance and money history, and a rider's past
 * trips, are fetched quietly into the phone's copy, unless a fresh one is kept already. So the first visit to Wallet or
 * Trips shows them at once, even on a bad network (Timi, 10 Dec 2026: "Loading your transactions" is terrible).
 * Shows nothing; a fetch that fails is simply done again when the screen opens.
 */
export function WarmCopies() {
  const { getAccessToken, isReady, user } = useAuth();
  const signedIn = Boolean(user);

  useEffect(() => {
    if (!isReady || !signedIn || !isBackendConfigured()) return;
    let cancelled = false;
    const token = () => getAccessTokenWithRetry(getAccessToken);
    void prefetchCached(token, walletOverviewCopy);
    void prefetchCached(token, walletHistoryCopy);
    // Past trips are a rider's: a driver's own history is its own screen.
    void readStoredAuthState().catch(() => null).then((state) => {
      if (!cancelled && state?.role !== "DRIVER") void prefetchCached(token, riderTripsCopy);
    });
    return () => { cancelled = true; };
  }, [getAccessToken, isReady, signedIn]);

  return null;
}

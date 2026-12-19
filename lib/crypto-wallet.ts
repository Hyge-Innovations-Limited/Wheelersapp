import { useEffect } from "react";

import { getOwnUsdcRate, type UsdcRate } from "@/lib/api";
import { useCachedQuery } from "@/lib/cached-query";

export { rateTime, usdcForNaira, usdcText } from "@/lib/crypto-wallet-format";

/**
 * The rate ride prices are shown at in USDC, for riders whose crypto wallet
 * is made. It changes on the hour and at half past; asked again every 5
 * minutes at most. Null: show naira only.
 */
export function useUsdcRate(): { ngnPerUsd: number; feePercent: number; nextAt: string } | null {
  const q = useCachedQuery<UsdcRate>({ key: "own-wallet.rate", fetcher: (accessToken) => getOwnUsdcRate({ accessToken }), staleMs: 5 * 60_000 });
  const r = q.data;
  // A new rate comes on the hour and at half past: ask then, even with the screen left open.
  const nextAt = r?.enabled ? r.nextAt : null;
  const refresh = q.refresh;
  useEffect(() => {
    if (!nextAt) return;
    const wait = Math.max(5_000, new Date(nextAt).getTime() - Date.now() + 5_000);
    const timer = setTimeout(() => void refresh(), Math.min(wait, 31 * 60_000));
    return () => clearTimeout(timer);
  }, [nextAt, refresh]);
  if (!r?.enabled || !r.show || !r.ngnPerUsd) return null;
  // A rate from a half hour that has ended is not shown as if it were now.
  if (Date.now() > new Date(r.nextAt).getTime() + 5 * 60_000) return null;
  return { ngnPerUsd: r.ngnPerUsd, feePercent: r.feePercent, nextAt: r.nextAt };
}

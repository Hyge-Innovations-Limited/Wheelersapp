import { getCashout, type CashoutStatus } from "@/lib/api";
import { useCachedQuery } from "@/lib/cached-query";

export * from "@/lib/cashout-rules";

/** Crypto → naira (1 Jan 2027): whether it is on for this rider, Linq's rates, the banks and any cash out on its way. */
export const CASHOUT_KEY = "cashout.me";

export function useCashout(staleMs = 15_000) {
  return useCachedQuery<CashoutStatus>({ key: CASHOUT_KEY, fetcher: (accessToken) => getCashout({ accessToken }), staleMs });
}

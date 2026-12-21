import { getNairaDeposit, type NairaStatus } from "@/lib/api";
import { patchCached, useCachedQuery } from "@/lib/cached-query";

export * from "@/lib/naira-rules";

/** The Naira box on Receive (21 Dec 2026): what the server says is missing, the rate, and any open deposit. */
export const NAIRA_KEY = "naira-deposit.me";

export function useNairaDeposit(staleMs = 15_000) {
  return useCachedQuery<NairaStatus>({ key: NAIRA_KEY, fetcher: (accessToken) => getNairaDeposit({ accessToken }), staleMs });
}

export function keepNaira(status: NairaStatus): void {
  patchCached(NAIRA_KEY, () => status);
}

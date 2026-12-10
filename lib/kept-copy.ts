import { inflight, memory, notify, readStored, scopedKey, tokenSubject, writeStored, type CacheStorage } from '@/lib/cache-store';

/**
 * The last copy of a list, kept on the phone for screens that load their own (feed, papers, support chat…), so a
 * screen opened again shows it at once, even with a bad network, while it fetches the fresh one (Timi, 10 Dec 2026:
 * "Loading your transactions" on a bad network is terrible; check the other places that list stuff).
 *
 * The same store as useCachedQuery (lib/cached-query.ts): per signed-in user, wiped at sign-out
 * (clearCachedQueries). Screens with one fetch use useCachedQuery; these keep their own paging and pull to refresh,
 * and only read the copy first and keep each fresh first page.
 */
type TokenGetter = () => Promise<string | null | undefined>;

async function fullKeyFor(token: TokenGetter, key: string): Promise<string | null> {
  const t = await token().catch(() => null);
  const scope = t ? tokenSubject(t) : null;
  return scope ? scopedKey(scope, key) : null;
}

/** The copy kept for this list, or null. Memory first, then the phone. */
export async function readKept<T>(token: TokenGetter, key: string, storage: CacheStorage = 'plain'): Promise<T | null> {
  const fullKey = await fullKeyFor(token, key);
  if (!fullKey) return null;
  const entry = memory.get(fullKey) ?? (await readStored(storage, fullKey));
  if (!entry) return null;
  memory.set(fullKey, entry);
  return entry.data as T;
}

/** Keep this as the list's copy. Never in the way: a copy not kept is only a slower next open. */
export async function keepCopy<T>(token: TokenGetter, key: string, data: T, storage: CacheStorage = 'plain'): Promise<void> {
  const fullKey = await fullKeyFor(token, key);
  if (!fullKey) return;
  const entry = { data, at: Date.now() };
  memory.set(fullKey, entry);
  await writeStored(storage, fullKey, entry).catch(() => undefined);
}

/* ── filled before a screen asks ─────────────────────────────────────────── */

/**
 * Fetch a copy before any screen asks for it, so the first visit after a sign-in or a fresh install shows it at once
 * (Timi, 10 Dec 2026: the wallet said "Loading your transactions" on a bad network: nothing was kept yet). Only when
 * there is no copy or it is older than `staleMs`; one fetch at a time per copy, shared with a screen that opens
 * meanwhile. Never throws and never shows anything: a screen that opens later fetches as before.
 */
export async function prefetchCached<T>(
  getToken: () => Promise<string | null | undefined>,
  options: { key: string; fetcher: (accessToken: string) => Promise<T>; staleMs: number; storage?: CacheStorage },
): Promise<void> {
  const storage = options.storage ?? 'plain';
  try {
    const token = await getToken();
    const scope = token ? tokenSubject(token) : null;
    if (!token || !scope) return;
    const fullKey = scopedKey(scope, options.key);
    const kept = memory.get(fullKey) ?? (await readStored(storage, fullKey));
    if (kept) memory.set(fullKey, kept);
    if (kept && Date.now() - kept.at <= options.staleMs) return;
    if (inflight.has(fullKey)) return;
    const job = (async () => {
      const data = await options.fetcher(token);
      const next = { data, at: Date.now() };
      memory.set(fullKey, next);
      await writeStored(storage, fullKey, next);
      notify(fullKey);
      return data;
    })();
    inflight.set(fullKey, job);
    try {
      await job;
    } finally {
      inflight.delete(fullKey);
    }
  } catch {
    /* a screen fetches it when it opens */
  }
}

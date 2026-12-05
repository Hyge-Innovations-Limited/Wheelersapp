import { useMemo } from "react";

import { fetchEvents } from "@/lib/api";
import { useCachedQuery } from "@/lib/cached-query";
import { readEvents, upcoming, type AppEvent } from "@/lib/events";

/**
 * The events to show now. The last list is kept on the phone and shown at once; it is asked for again when older
 * than 15 minutes. An event that ended since the copy was kept is dropped here.
 */
export function useEvents(): { events: AppEvent[]; loading: boolean; refreshing: boolean; failed: boolean; refresh: () => Promise<void> } {
  const query = useCachedQuery<AppEvent[]>({ key: "events.list", fetcher: async () => readEvents(await fetchEvents()), staleMs: 15 * 60_000 });
  const events = useMemo(() => upcoming(query.data ?? [], Date.now()), [query.data]);
  return { events, loading: query.loading, refreshing: query.refreshing, failed: query.data === null && query.error !== null, refresh: query.refresh };
}

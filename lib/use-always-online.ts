import { useCallback, useEffect, useState } from "react";

import { getAccessTokenWithRetry } from "@/lib/access-token";
import { fetchAutoOnline, gateBlocks, noteAlwaysOn, saveAutoOnline, setupDone, type AutoOnlineState } from "@/lib/always-online";
import { armWake, disarmWake } from "@/lib/background-wake";
import { useAuth } from "@/lib/auth";

/**
 * The server's Always online state for a screen (Home, Settings). `mustSetUp`: Go Online waits for the Stay online
 * sheet (mode on, and the sheet never finished on this phone).
 */
export function useAlwaysOnline() {
  const { getAccessToken } = useAuth();
  const [state, setState] = useState<AutoOnlineState | null>(null);
  const [done, setDone] = useState(true);

  const refresh = useCallback(async () => {
    const token = await getAccessTokenWithRetry(getAccessToken).catch(() => null);
    if (!token) return null;
    const [read, finished] = await Promise.all([fetchAutoOnline(token), setupDone()]);
    setState(read);
    setDone(finished);
    noteAlwaysOn(read.mode === "on" && read.enabled);
    return read;
  }, [getAccessToken]);

  useEffect(() => { void refresh(); }, [refresh]);

  const setEnabled = useCallback(async (enabled: boolean) => {
    const token = await getAccessTokenWithRetry(getAccessToken);
    if (!token) throw new Error("Please sign in again.");
    await saveAutoOnline(token, enabled);
    // Background wakes follow the switch (Phase 2 build; a no-op before).
    await (enabled ? armWake(token) : disarmWake()).catch(() => undefined);
    await refresh();
  }, [getAccessToken, refresh]);

  return { state, refresh, setEnabled, setUpOnPhone: done, mustSetUp: state !== null && gateBlocks(state) && !done };
}

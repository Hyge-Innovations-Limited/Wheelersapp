import { useRouter, useSegments } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

import { getDriverPhone } from "@/lib/api";
import { getAccessTokenWithRetry } from "@/lib/access-token";
import { useAuth } from "@/lib/auth";
import { onPhoneVerified, phoneLockTarget } from "@/lib/driver-phone-proof";

/** Coming back to the app asks again at most this often, until the number is proved. */
const RECHECK_MS = 5 * 60_000;
const CHECK_TIMEOUT_MS = 6_000;

/**
 * Every driver has a number they proved (Timi, 28 Dec 2026: "people that didn't add number will have to add moving
 * forward"): a driver without one is taken to Your phone number, from any driver screen, until the code is in. The
 * server decides; with no signal (or no answer in 6 s) nobody is locked out.
 */
export function useDriverPhoneLock(onTrip: boolean): void {
  const router = useRouter();
  const segments = useSegments() as string[];
  const { getAccessToken } = useAuth();
  const [needsPhone, setNeedsPhone] = useState(false);
  const proved = useRef(false);
  const lastCheck = useRef(0);

  const check = useCallback(async () => {
    if (proved.current) return;
    lastCheck.current = Date.now();
    const token = await getAccessTokenWithRetry(getAccessToken);
    if (!token) return;
    try {
      const status = await Promise.race([
        getDriverPhone({ accessToken: token }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("phone check timed out")), CHECK_TIMEOUT_MS)),
      ]);
      if (proved.current) return;
      if (status.verified) proved.current = true;
      setNeedsPhone(!status.verified);
    } catch {
      // No signal, or no driver record yet: nothing to enforce.
    }
  }, [getAccessToken]);

  useEffect(() => {
    void check();
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active" && Date.now() - lastCheck.current > RECHECK_MS) void check();
    });
    const offProved = onPhoneVerified(() => {
      proved.current = true;
      setNeedsPhone(false);
    });
    return () => {
      appState.remove();
      offProved();
    };
  }, [check]);

  const route = segments.join("/");
  useEffect(() => {
    const target = phoneLockTarget(needsPhone, onTrip, route.split("/"));
    if (target) router.replace(target as never);
  }, [needsPhone, onTrip, route, router]);
}

import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import { useIsFocused } from "@react-navigation/native";
import { useRouter } from "expo-router";

import { getStoredLocalAccessToken } from "@/lib/access-token";
import { useAuth } from "@/lib/auth";
import { readLogoutPending, readStoredAuthState } from "@/lib/auth-state";

/**
 * The sign-in screen, with a login on the phone: back to the launch, which takes them home (Timi, 30 Nov 2026). The
 * login can be unreadable when the app starts (an iPhone starting it in the background while locked) and readable by
 * the time they look. Asked when the screen opens and when they come back to the app, not as it regains focus: a
 * sign-in that is just finishing moves them itself. Never while they are signing out.
 */
export function useSignedInRescue(enabled = true): void {
  const router = useRouter();
  const { refreshAuthState } = useAuth();
  const focused = useIsFocused();
  const allowed = useRef(false);
  useEffect(() => {
    allowed.current = enabled && focused;
  }, [enabled, focused]);

  useEffect(() => {
    let live = true;
    const check = async () => {
      if (await readLogoutPending()) return;
      const [token, state] = await Promise.all([getStoredLocalAccessToken(), readStoredAuthState()]);
      if (!live || !allowed.current || !token || !state) return;
      live = false;
      await refreshAuthState();
      router.replace("/splash");
    };
    void check();
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") void check();
    });
    return () => {
      live = false;
      subscription.remove();
    };
  }, [refreshAuthState, router]);
}

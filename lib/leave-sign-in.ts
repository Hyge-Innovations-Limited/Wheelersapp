import type { Router } from "expo-router";

/**
 * Signed in: go on to `href` with every screen behind cleared (Timi, 23 Dec 2026: once signed in, Back must never
 * reach the sign-up or sign-in screens; only logging out goes back there). A plain replace only swaps the top screen
 * and leaves the welcome and sign-in screens underneath.
 */
export function replaceClearingHistory(
  router: Pick<Router, "replace" | "canDismiss" | "dismissAll">,
  href: Parameters<Router["replace"]>[0],
): void {
  if (router.canDismiss()) router.dismissAll();
  router.replace(href);
}

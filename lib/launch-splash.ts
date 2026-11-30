/**
 * The launch splash, T2 (Timi, 30 Nov 2026): orange, the W in the middle, "Your price. Your ride. Your safety." under
 * it. The app draws it over the phone's own splash, from the same pictures at the same size, so the W never moves and
 * only the line fades in where the phone's splash has none. Then it leaves into home (components/launch-splash.tsx).
 *
 * What the phone's own splash shows was fixed when its build was made:
 *   up to 1.0.8          the W alone
 *   1.0.9, iPhone        the W with the line under it (expo-splash-screen ios.image)
 *   1.0.9, Android 12+   the W, and the line at the bottom (withSplashBranding): drawing the line under the W would
 *                        show it in two places, so those phones keep the phone's splash as it is
 *   1.0.10 on            iPhone as 1.0.9; Android the W alone
 *
 * No phone APIs here, so the rules can be tested on their own.
 */

export type NativeSplash = "w" | "w-and-line" | "line-at-bottom";

function parts(version: string | null): [number, number, number] | null {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(version ?? "");
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function atLeast(version: [number, number, number], wanted: [number, number, number]): boolean {
  for (let i = 0; i < 3; i += 1) {
    if (version[i] !== wanted[i]) return version[i] > wanted[i];
  }
  return true;
}

/** What this phone's own splash shows. Not known on Android 12+: taken as the one the app must not draw over. */
export function nativeSplashOf(input: { os: string; apiLevel: number; version: string | null }): NativeSplash {
  const version = parts(input.version);
  if (input.os === "ios") return !version || atLeast(version, [1, 0, 9]) ? "w-and-line" : "w";
  if (input.apiLevel < 31) return "w"; // the bottom spot is Android 12's
  if (!version) return "line-at-bottom";
  return atLeast(version, [1, 0, 9]) && !atLeast(version, [1, 0, 10]) ? "line-at-bottom" : "w";
}

/** A dot breathes under the line once the launch has taken this long. */
export const SLOW_AFTER_MS = 3_000;
export const LEAVE_MS = 250;
export const LINE_FADE_MS = 200;

/* Home (or wherever the launch leads) has arrived: the splash leaves. Once per run. */
let arrived = false;
const listeners = new Set<() => void>();

export function launchArrived(): void {
  if (arrived) return;
  arrived = true;
  for (const listener of [...listeners]) listener();
}

/** Called at once when it has already arrived. */
export function onLaunchArrived(listener: () => void): () => void {
  if (arrived) {
    listener();
    return () => undefined;
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * The splash waited long enough. Someone with a login on the phone is never sent to sign in: the splash stays until the
 * launch knows where they go. No login: sign in.
 */
export function slowLaunchStep(input: { decided: boolean; checkingDriver: boolean; hasToken: boolean }): "wait" | "sign-in" {
  return input.decided || input.checkingDriver || input.hasToken ? "wait" : "sign-in";
}

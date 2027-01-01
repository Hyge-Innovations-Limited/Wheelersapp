/* Crypto → naira (1 Jan 2027): the sums the screen shows. No imports, so tests can load it alone. */

/** Naira for a coin amount at Linq's rate, rounded down to the naira (what the order says is the real figure). */
export function nairaFor(amount: number, rate: number | null | undefined): number | null {
  if (!rate || !(amount > 0)) return null;
  return Math.floor(amount * rate);
}

export const naira = (n: number) => `₦${Math.round(n).toLocaleString("en-NG")}`;

/** Still worth sending to: Linq gives 10 minutes; under 90 seconds left, start a new one instead. */
export function stillOpen(expiresAt: string, now = Date.now()): boolean {
  return Date.parse(expiresAt) - now > 90_000;
}

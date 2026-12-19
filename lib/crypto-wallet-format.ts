/** Plain helpers for ride prices in USDC (no phone code, so tests can load them). */

/** A naira price in USDC at a rate, with the partner's fee, rounded up to the cent (the same sum as the server). */
export function usdcForNaira(ngn: number, ngnPerUsd: number, feePercent: number): number {
  const cents = (ngn / ngnPerUsd) * (1 + feePercent / 100) * 100;
  return Math.ceil(Number(cents.toFixed(6))) / 100;
}

/** "4.17 USDC" (always two places, like dollars). */
export function usdcText(usdc: number): string {
  return `${usdc.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC`;
}

/** "Next rate 14:30" from the server's nextAt. */
export function rateTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-NG", { hour: "2-digit", minute: "2-digit" });
}

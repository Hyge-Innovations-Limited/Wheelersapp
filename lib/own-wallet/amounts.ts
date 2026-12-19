/**
 * Amounts in the own-key wallet: what people type and see, and the coins'
 * smallest units the networks count in. Plain functions (tests load them).
 */

export type Coin = "USDC" | "XLM" | "SOL" | "ETH";
export type Chain = "stellar" | "solana" | "base";

export const DECIMALS: Record<Chain, Partial<Record<Coin, number>>> = {
  stellar: { USDC: 7, XLM: 7 },
  solana: { USDC: 6, SOL: 9 },
  base: { USDC: 6, ETH: 18 },
};
export const NATIVE: Record<Chain, Coin> = { stellar: "XLM", solana: "SOL", base: "ETH" };
export const CHAIN_NAME: Record<Chain, string> = { stellar: "Stellar", solana: "Solana", base: "Base" };

/** "1.25" → units, or null when it is not a plain amount with at most that many places. */
export function toUnits(text: string, decimals: number): bigint | null {
  const t = text.replace(/,/g, "").trim();
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const [whole, frac = ""] = t.split(".");
  if (frac.length > decimals) return null;
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt((frac + "0".repeat(decimals)).slice(0, decimals) || "0");
}

/** Units → "1.25" (every place kept, trailing zeros dropped). */
export function fromUnits(units: bigint, decimals: number): string {
  const whole = units / 10n ** BigInt(decimals);
  const frac = (units % 10n ** BigInt(decimals)).toString().padStart(decimals, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
}

/** For people: grouped, at most 6 places (ETH and SOL need more than USDC). */
export function coinText(units: bigint | string | null, decimals: number, places = 6): string {
  if (units === null) return "—";
  const v = Number(fromUnits(BigInt(units), decimals));
  return v.toLocaleString("en-NG", { minimumFractionDigits: 0, maximumFractionDigits: places });
}

/** "Add $1.50 more to start" sum, as dollars for people. */
export function dollars(n: number): string {
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

/**
 * The most a rider can send of a coin. The chain's own coin also pays the fee
 * (and on Stellar, part of it stays locked), so "Max" of it leaves the fee.
 */
export function maxSendable(coin: Coin, chain: Chain, balance: bigint, spendableNative: bigint, fee: bigint): bigint {
  if (coin !== NATIVE[chain]) return balance;
  const room = spendableNative - fee;
  return room > 0n ? room : 0n;
}

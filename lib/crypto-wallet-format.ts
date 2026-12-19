import type { CryptoPrepared, CryptoWalletReady } from "@/lib/api";

/** The crypto wallet's plain helpers (no phone code, so tests can load them): amounts, times, and what goes to the passkey and back. */

export function base64Url(bytes: Uint8Array): string {
  const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += abc[(n >> 18) & 63] + abc[(n >> 12) & 63];
    if (i + 1 < bytes.length) out += abc[(n >> 6) & 63];
    if (i + 2 < bytes.length) out += abc[n & 63];
  }
  return out;
}

export const textOf = (v: unknown): string => (typeof v === "string" ? v : "");

/** What the phone's passkey prompt is given: the server's own options, or the same built from the challenge (servers before they sent them). */
export function passkeyOptions(prepared: CryptoPrepared, rpId: string | undefined): Record<string, unknown> {
  return (
    prepared.options ?? {
      challenge: prepared.challenge,
      rpId,
      allowCredentials: prepared.allowCredentials.map((id) => ({ id, type: "public-key" })),
      userVerification: "required",
      timeout: 120_000,
    }
  );
}

/** The passkey's answer as the server wants it (all base64url, as the phone gives them). */
export function submitBody(prepared: CryptoPrepared, answer: Record<string, unknown>) {
  const response = (answer.response ?? {}) as Record<string, unknown>;
  return {
    moveId: prepared.moveId,
    credentialId: textOf(answer.id),
    authenticatorData: textOf(response.authenticatorData),
    clientDataJSON: textOf(response.clientDataJSON),
    signature: textOf(response.signature),
  };
}

/** A coin amount for people: grouped, at most 4 places, no trailing zeros. */
export function coinAmount(amount: string | number): string {
  return Number(amount).toLocaleString("en-NG", { minimumFractionDigits: 0, maximumFractionDigits: 4 });
}

/** Naira per one coin, from what the wallet holds (null when it holds none, or no price). */
export function nairaPerCoin(wallet: CryptoWalletReady, coin: "USDC" | "XLM"): number | null {
  const c = wallet.coins.find((x) => x.coin === coin);
  const amount = Number(c?.amount ?? 0);
  return c && c.ngn != null && amount > 0 ? c.ngn / amount : null;
}

/** Sent in the last 24 hours, from the history kept here (the wallet itself enforces the real limit). */
export function sentToday(wallet: CryptoWalletReady, coin: "USDC" | "XLM", now = Date.now()): number {
  return wallet.history
    .filter((m) => m.kind === "send" && m.coin === coin && m.status !== "FAILED" && now - new Date(m.at).getTime() < 24 * 3600 * 1000)
    .reduce((sum, m) => sum + Number(m.amount ?? 0), 0);
}

/** "in 23 h" / "in 40 min" until a time. */
export function inHours(iso: string | null, now = Date.now()): string {
  if (!iso) return "soon";
  const ms = new Date(iso).getTime() - now;
  if (ms <= 60_000) return "any moment";
  const h = Math.floor(ms / 3_600_000);
  return h >= 1 ? `in ${h} h` : `in ${Math.ceil(ms / 60_000)} min`;
}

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

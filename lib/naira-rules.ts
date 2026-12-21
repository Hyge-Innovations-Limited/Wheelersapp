/**
 * The Naira box on Receive (21 Dec 2026): pay naira into the account our
 * partner gives, get USDC on Stellar. The rules and words only; no React
 * here, so it is tested in node. Only our own words reach the rider: a code
 * we know gets its line, anything else the generic one.
 */

import type { NairaOrderStep } from "./api";

export const NAIRA_TRY_AGAIN = "Something went wrong. Try again.";
export const NAIRA_OFFLINE = "You're offline. Check your connection.";
export const NAIRA_SIGN_IN = "Please sign in again.";

const NAIRA_ERROR_TEXT: Record<string, string> = {
  NOT_AVAILABLE: "Naira deposits aren't available yet.",
  VERIFY_FIRST: "Verify your identity first.",
  NEED_EMAIL: "Add your email first.",
  NIN: "Your NIN is 11 digits.",
  NIN_FAILED: "We couldn't confirm this NIN. Check it and try again.",
  NEED_NIN: "Confirm your NIN first.",
  NEED_WALLET: "Create your crypto wallet first.",
  NEED_USDC: "Switch on USDC on Stellar first.",
  NEED_START: "Your Stellar wallet starts when 1 XLM arrives.",
  COIN: "Pick USDC or XLM.",
  AMOUNT: "Enter an amount.",
  AMOUNT_LOW: "That amount is too small.",
  OVER_LIMIT: "That's more than you can add today.",
  ORDER_OPEN: "Finish your last deposit first.",
  UNAVAILABLE: "We couldn't reach our partner. Try again in a few minutes.",
  WALLET_MISMATCH: "This phone's wallet isn't the one on your account. Import your words on this phone first.",
  TOO_MANY: "Too many tries. Try again later.",
};

const OFFLINE = /network request failed|could not reach|failed to fetch|timed out|timeout|offline|internet/i;

/** The line to show for a failure on the Naira screen: always ours, never the server's raw text. */
export function nairaErrorText(error: unknown): string {
  const e = (error && typeof error === "object" ? error : {}) as { code?: unknown; status?: unknown; message?: unknown };
  const code = typeof e.code === "string" ? e.code : null;
  if (code && Object.prototype.hasOwnProperty.call(NAIRA_ERROR_TEXT, code)) return NAIRA_ERROR_TEXT[code]!;
  const status = typeof e.status === "number" ? e.status : null;
  if (status === 401) return NAIRA_SIGN_IN;
  if (status === 429) return NAIRA_ERROR_TEXT.TOO_MANY!;
  const message = error instanceof Error ? error.message : typeof e.message === "string" ? e.message : "";
  if (status === null && OFFLINE.test(message)) return NAIRA_OFFLINE;
  if (status === null && message === NAIRA_SIGN_IN) return NAIRA_SIGN_IN;
  return NAIRA_TRY_AGAIN;
}

/** When the wallet would not open for the order: no screen lock, an old build, or no words on this phone. */
export function walletUnlockText(reason: "none" | "missing" | "cancelled" | null): string {
  if (reason === "none") return "Set a screen lock (passcode, Face ID or fingerprint) on this phone first.";
  if (reason === "missing") return "Update Wheelers from the store to use your crypto wallet on this phone.";
  return "This phone doesn't hold your wallet. Import your words first.";
}

/** NIN: 11 digits, spaces allowed while typing. */
export function ninOk(text: string): boolean {
  return /^\d{11}$/.test(text.replace(/\s/g, ""));
}

/** Coins (USDC or XLM) for a naira amount at that coin's naira price, after Linq's fee; rounded down, as the server does. */
export function coinsFor(ngn: number, rate: number | null, feeNgn: number): number {
  return usdcFor(ngn, rate, feeNgn);
}

/** USDC for a naira amount at Linq's rate, after its fee; two places, rounded down so Linq never asks for more than typed. */
export function usdcFor(ngn: number, rate: number | null, feeNgn: number): number {
  if (!rate || !Number.isFinite(ngn) || ngn <= feeNgn) return 0;
  return Math.floor(((ngn - feeNgn) / rate) * 100 + 1e-9) / 100;
}

/** Naira to pay for a USDC amount: what Linq will ask, fee included. */
export function ngnFor(usdc: number, rate: number | null, feeNgn: number): number {
  if (!rate || !Number.isFinite(usdc) || usdc <= 0) return 0;
  return Math.round((usdc * rate + feeNgn) * 100) / 100;
}

/** The words for where an order stands; the coin goes in where it says USDC. */
export function orderStepText(step: NairaOrderStep, coin: string = "USDC"): { title: string; sub: string } {
  const w = ORDER_STEP_TEXT[step];
  return { title: w.title.replace("USDC", coin), sub: w.sub.replace("USDC", coin) };
}

export const ORDER_STEP_TEXT: Record<NairaOrderStep, { title: string; sub: string }> = {
  pay: { title: "Transfer to this account", sub: "Send the exact amount from any Nigerian bank." },
  received: { title: "Payment received", sub: "Your USDC is on its way." },
  sending: { title: "Sending your USDC", sub: "It lands in your Stellar wallet in a few minutes." },
  done: { title: "USDC added", sub: "It's in your Stellar wallet." },
  expired: { title: "This deposit expired", sub: "No transfer arrived in time. Start a new one." },
  failed: { title: "This deposit failed", sub: "If you paid, your naira is being sent back." },
  refunding: { title: "Refunding your naira", sub: "It goes back to the account you paid from." },
  refunded: { title: "Naira refunded", sub: "It's back in the account you paid from." },
};

/**
 * The Naira box on Receive (21 Dec 2026): pay naira into the account our
 * partner gives, get USDC on Stellar. The rules and words only; no React
 * here, so it is tested in node. Only our own words reach the rider: a code
 * we know gets its line, anything else the generic one.
 */

import type { NairaOrder, NairaOrderStep } from "./api";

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
  QUOTE_EXPIRED: "That price ran out. Here's a new one.",
  RATE_CHANGED: "The price just changed. Check the new one.",
  NOTHING_TO_FINISH: "This deposit is already finished.",
  FINISH_STEP: "Something went wrong. Try again.",
  FINISH_PENDING: "Still on its way. Try again in a moment.",
  FINISH_FAILED: "That didn't go through. Try again.",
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

/** Quick amounts on the Add with naira screen. */
export const NAIRA_CHIPS = [5_000, 10_000, 20_000, 50_000] as const;

/** Seconds a held price has left (never below 0). */
export function holdLeft(expiresAt: string, nowMs: number): number {
  const ms = new Date(expiresAt).getTime() - nowMs;
  return Number.isFinite(ms) && ms > 0 ? Math.ceil(ms / 1000) : 0;
}

/** m:ss */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const FINISHING = new Set(["NEEDED", "SWAPPED", "SHORT_SWAP"]);

/**
 * Which screen an order shows: pay (the bank account, while its time runs), adding (Linq is sending, or this
 * phone still has steps), done, or ended (expired, failed, refunds).
 */
export function nairaPhase(o: Pick<NairaOrder, "step" | "expiresAt" | "finishState">, nowMs: number): "pay" | "adding" | "done" | "ended" {
  if (o.step === "pay") return holdLeft(o.expiresAt, nowMs) > 0 ? "pay" : "ended";
  if (o.step === "received" || o.step === "sending") return "adding";
  if (o.step === "done") return o.finishState && FINISHING.has(o.finishState) ? "adding" : "done";
  return "ended";
}

/** What the rider gets, in the coin they picked (a new wallet's order is delivered as XLM and swapped). */
export function nairaGets(o: Pick<NairaOrder, "coin" | "amountUsdc" | "amountCoin" | "getCoin" | "getAmount">): { coin: string; amount: number } {
  return { coin: o.getCoin ?? o.coin, amount: o.getAmount ?? o.amountCoin ?? o.amountUsdc };
}

export const shortAddress = (a: string | null | undefined): string => (a && a.length > 10 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a ?? "");

/** Naira to the kobo, as the bank transfer must be: ₦15,820.73, or ₦15,820 when there is no kobo. */
export function ngnExact(n: number): string {
  if (!Number.isFinite(n)) return "₦0";
  const [w, k] = Math.abs(n).toFixed(2).split(".");
  const body = `${w!.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${k === "00" ? "" : `.${k}`}`;
  return `${n < 0 ? "-" : ""}₦${body}`;
}

/** What the rider gets for the naira typed, worked out on the phone the same way the server does (rounded down). */
export function getFor(ngn: number, rate: number | null): number {
  if (!rate || !Number.isFinite(ngn) || ngn <= 0) return 0;
  return Math.floor((ngn / rate) * 100 + 1e-9) / 100;
}

export type DepositTone = "processing" | "done" | "failed";

/**
 * One deposit in Activity (Timi, 21 Dec 2026): yellow and turning while the money moves, green once it is in the
 * wallet, red when it did not go through. Delivered to a started wallet counts as in (the coins are there); a new
 * wallet's XLM still to swap waits for one tap.
 */
export function depositState(o: Pick<NairaOrder, "step" | "expiresAt" | "finishState" | "route">, nowMs: number): { tone: DepositTone; label: string } {
  if (o.step === "pay") return holdLeft(o.expiresAt, nowMs) > 0 ? { tone: "processing", label: "Waiting for your transfer" } : { tone: "failed", label: "Expired" };
  if (o.step === "received" || o.step === "sending") return { tone: "processing", label: "Processing" };
  if (o.step === "done") {
    if (o.route === "OPEN" && o.finishState && FINISHING.has(o.finishState)) return { tone: "processing", label: "Tap to finish" };
    return { tone: "done", label: "Added" };
  }
  if (o.step === "refunding") return { tone: "processing", label: "Refunding your naira" };
  if (o.step === "refunded") return { tone: "failed", label: "Naira refunded" };
  return { tone: "failed", label: o.step === "expired" ? "Expired" : "Didn't go through" };
}

/** Activity checks a deposit again every few seconds while any is still moving. */
export const anyMoving = (orders: Pick<NairaOrder, "step" | "expiresAt" | "finishState" | "route">[], nowMs: number): boolean =>
  orders.some((o) => depositState(o, nowMs).tone === "processing");

/** Set when Continue leaves the Add with naira screen: the wallet opens on Activity once. */
export const openActivityNext = { current: false };

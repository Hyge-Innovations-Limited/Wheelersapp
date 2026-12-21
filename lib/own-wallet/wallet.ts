import * as Crypto from "expo-crypto";

import { getAccessTokenWithRetry } from "@/lib/access-token";
import {
  getOwnMove,
  getOwnWallet,
  keepOwnAddresses,
  ownSend,
  ownSendInfo,
  ownSwap,
  ownSwapQuote,
  ownWalletChallenge,
  type OwnChain,
  type OwnChainRow,
  type OwnCoin,
  type OwnSend,
  type OwnSwapQuote,
  type OwnWalletMe,
} from "@/lib/api";
import { tokenSubject } from "@/lib/cache-store";
import { patchCached, useCachedQuery } from "@/lib/cached-query";

import { NATIVE } from "./amounts";
import { ADDRESS_THIS, SWAP_ROUTER, USDC_TOKEN, WETH, approveData, exactInputSingleData, multicallData, signBase, signBaseCall, unwrapWethData } from "./base";
import { checkBeforeSigning, jupiterQuote } from "./jupiter";
import { addressesOf, type ChainKeys } from "./keys";
import { proveAddresses } from "./proof";
import { signPrepared, signSolana, usdcAccountOf } from "./solana";
import { signStellar, type StellarHop } from "./stellar";
import { unlock } from "./vault";

/**
 * The own-key crypto wallet's flows on the phone: set up (prove the three
 * addresses to the server), and send (ask the network's numbers, build and
 * sign here, hand the signed send to the server to pass on). The rider's own
 * coin pays each network fee.
 */

export const OWN_KEY = "own-wallet.me";

export function useOwnWallet(staleMs = 15_000) {
  return useCachedQuery<OwnWalletMe>({ key: OWN_KEY, fetcher: (accessToken) => getOwnWallet({ accessToken }), staleMs });
}

/** The signed-in account's id (whose words these are), from the login itself. */
export async function signedIn(getAccessToken: Parameters<typeof getAccessTokenWithRetry>[0]): Promise<{ accessToken: string; userId: string }> {
  const accessToken = await getAccessTokenWithRetry(getAccessToken);
  const userId = accessToken ? tokenSubject(accessToken) : null;
  if (!accessToken || !userId) throw new Error("Please sign in again.");
  return { accessToken, userId };
}

/** Tells the server this phone's three addresses, each proven by its key. */
export async function registerAddresses(accessToken: string, keys: ChainKeys): Promise<void> {
  const { code, network } = await ownWalletChallenge({ accessToken });
  await keepOwnAddresses({ accessToken, code, addresses: proveAddresses(keys, network, code) });
  const after = await getOwnWallet({ accessToken });
  patchCached(OWN_KEY, () => after);
}

/** The phone's words make the addresses the server has (false: other words, or none kept there yet). */
export function sameWallet(keys: ChainKeys, chains: OwnChainRow[] | undefined): boolean {
  if (!chains?.length) return false;
  const mine = addressesOf(keys);
  return chains.every((c) => mine[c.chain] === c.address);
}

export interface SendPlan {
  chain: OwnChain;
  coin: OwnCoin;
  to: string;
  units: bigint;
  /** The network fee, in the chain's own coin (NATIVE[chain]), paid by the rider. */
  fee: bigint;
  /** Stellar: the address has no account yet, so this XLM opens it. */
  opensAccount?: boolean;
  /** Solana: the recipient has no USDC account yet; this send opens it (its rent is in the fee). */
  opensUsdcAccount?: boolean;
  memo?: { type: "text" | "id"; value: string };
  /** What the network told us, to build with (kept until sending). */
  info: Record<string, unknown>;
}

const big = (v: unknown, fallback = 0n): bigint => {
  try {
    return typeof v === "string" || typeof v === "number" ? BigInt(v) : fallback;
  } catch {
    return fallback;
  }
};

/**
 * Asks the network for what a send needs and works out its fee. Throws a
 * plain sentence when the send cannot work (a new Stellar address needs at
 * least 1 XLM; an address that can't take USDC yet).
 */
export async function planSend(
  accessToken: string,
  input: { chain: OwnChain; coin: OwnCoin; to: string; units: bigint; memo?: SendPlan["memo"]; network: "test" | "main" },
): Promise<SendPlan> {
  const { chain, coin, to, units, network } = input;
  if (chain === "stellar") {
    const info = await ownSendInfo({ accessToken, chain, coin, to });
    const recipient = info["recipient"] as { exists?: boolean; usdcReady?: boolean } | undefined;
    const fee = big(info["baseFee"], 100n);
    if (!recipient?.exists) {
      if (coin !== "XLM") throw new Error("That address is new on Stellar and can't take USDC yet. Send it XLM first.");
      if (units < 10_000_000n) throw new Error("That address is new on Stellar: send at least 1 XLM to open it.");
      return { chain, coin, to, units, fee, opensAccount: true, memo: input.memo, info };
    }
    if (coin === "USDC" && !recipient.usdcReady) throw new Error("That address can't take USDC yet.");
    return { chain, coin, to, units, fee, memo: input.memo, info };
  }
  if (chain === "solana") {
    const toTokenAccount = coin === "USDC" ? usdcAccountOf(to, network) : undefined;
    const info = await ownSendInfo({ accessToken, chain, coin, to, toTokenAccount });
    const opens = coin === "USDC" && info["recipientTokenAccountExists"] === false;
    const fee = big(info["feeLamports"], 5000n) + (opens ? big(info["tokenAccountRent"], 2_039_280n) : 0n);
    return { chain, coin, to, units, fee, opensUsdcAccount: opens, info };
  }
  const info = await ownSendInfo({ accessToken, chain, coin, to });
  const fee = big(info["gas"]) * big(info["maxFeePerGas"]) + big(info["l1FeeUpperBound"]);
  return { chain, coin, to, units, fee, info };
}

/** Signs the plan on this phone (after Face ID / fingerprint / passcode) and hands it to the server to pass on. */
export async function signAndSendPlan(accessToken: string, userId: string, plan: SendPlan, requestId: string, network: "test" | "main", from: string): Promise<OwnSend> {
  const keys = await unlock(userId, "Confirm this send");
  // The words on this phone must be the wallet shown: never sign from another one.
  if (addressesOf(keys)[plan.chain] !== from) throw new Error("This phone holds other words than this wallet's. Enter this wallet's 12 words to send.");
  let signed: string;
  if (plan.chain === "stellar") {
    const op = plan.opensAccount
      ? { type: "createAccount" as const, to: plan.to, units: plan.units }
      : { type: "payment" as const, to: plan.to, coin: plan.coin as "XLM" | "USDC", units: plan.units };
    signed = signStellar(
      { source: keys.stellar.address, sequence: String(plan.info["sequence"]), fee: Number(plan.fee), op, network, maxTime: Math.floor(Date.now() / 1000) + 300, memo: plan.memo },
      keys.stellar.secret,
      keys.stellar.publicKey,
    ).xdr;
  } else if (plan.chain === "solana") {
    const blockhash = String(plan.info["blockhash"]);
    signed = signSolana(
      plan.coin === "SOL"
        ? { coin: "SOL", from: keys.solana.address, to: plan.to, units: plan.units, blockhash }
        : { coin: "USDC", from: keys.solana.address, to: plan.to, units: plan.units, blockhash, network, recipientAccountExists: !plan.opensUsdcAccount },
      keys.solana.secret,
    ).tx;
  } else {
    signed = signBase(
      {
        network,
        coin: plan.coin as "ETH" | "USDC",
        to: plan.to,
        units: plan.units,
        nonce: big(plan.info["nonce"]),
        gas: big(plan.info["gas"], 21_000n),
        maxFeePerGas: big(plan.info["maxFeePerGas"]),
        maxPriorityFeePerGas: big(plan.info["maxPriorityFeePerGas"]),
      },
      keys.base.privateKey,
    ).raw;
  }
  const { move } = await ownSend({ accessToken, chain: plan.chain, signed, requestId, to: plan.to });
  return followSend(accessToken, move);
}

/**
 * A swap's price now: one coin for the other on the same network. Solana's
 * comes straight from Jupiter to this phone (checked here); the others from
 * our server.
 */
export async function quoteSwap(accessToken: string, chain: OwnChain, from: OwnCoin, units: bigint, wallet: { address: string; network: "test" | "main" }): Promise<OwnSwapQuote> {
  if (chain === "solana") {
    if (wallet.network !== "main") throw new Error("Swaps on Solana work on the main network only.");
    return jupiterQuote(wallet.address, from as "SOL" | "USDC", units);
  }
  return ownSwapQuote({ accessToken, chain, from, units: units.toString() });
}

const same = (a: unknown, b: string) => typeof a === "string" && a.toLowerCase() === b.toLowerCase();

/**
 * Signs the swap on this phone (after Face ID / fingerprint / passcode) and
 * hands it to the server to pass on. Built here from the price, back into this
 * same wallet; only Solana's comes ready-made (Jupiter, fetched by this phone),
 * and is signed only if it passes the check in jupiter.ts.
 */
export async function signAndSwap(accessToken: string, userId: string, q: OwnSwapQuote, requestId: string, network: "test" | "main", from: string): Promise<OwnSend> {
  const keys = await unlock(userId, "Confirm this swap");
  if (addressesOf(keys)[q.chain] !== from) throw new Error("This phone holds other words than this wallet's. Enter this wallet's 12 words to swap.");
  const units = BigInt(q.inUnits);
  const least = BigInt(q.minOutUnits);
  const b = q.build;
  if (least <= 0n) throw new Error("That price is not valid. Get a new one.");

  if (q.chain === "stellar") {
    const { xdr } = signStellar(
      {
        source: keys.stellar.address,
        sequence: String(b["sequence"]),
        fee: Number(big(b["baseFee"], 100n)),
        op: { type: "swap", send: q.from as "XLM" | "USDC", units, least, path: (b["path"] as StellarHop[]) ?? [] },
        network,
        maxTime: Math.floor(Date.now() / 1000) + 300,
      },
      keys.stellar.secret,
      keys.stellar.publicKey,
    );
    const { move } = await ownSwap({ accessToken, chain: "stellar", signed: xdr, requestId });
    return followSend(accessToken, move);
  }

  if (q.chain === "solana") {
    if (network !== "main") throw new Error("Swaps on Solana work on the main network only.");
    const { tx } = signPrepared(checkBeforeSigning(q, keys.solana.address), keys.solana.address, keys.solana.secret);
    const { move } = await ownSwap({ accessToken, chain: "solana", signed: tx, requestId });
    return followSend(accessToken, move);
  }

  // Base: only Uniswap's router, Circle's USDC and Base's WETH, whatever the server says.
  const router = SWAP_ROUTER[network];
  const usdc = USDC_TOKEN[network];
  if (!same(b["router"], router) || !same(b["usdcToken"], usdc) || !same(b["weth"], WETH)) throw new Error("That swap is not one to sign here.");
  const me = keys.base.address;
  const nonce = big(b["nonce"]);
  const fees = { maxFeePerGas: big(b["maxFeePerGas"]), maxPriorityFeePerGas: big(b["maxPriorityFeePerGas"]) };
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 1200);
  const poolFee = Number(b["poolFee"]);
  const signed: string[] = [];
  if (q.from === "ETH") {
    const data = multicallData(deadline, [exactInputSingleData({ tokenIn: WETH, tokenOut: usdc, poolFee, recipient: me, amountIn: units, least })]);
    signed.push(signBaseCall({ network, to: router, value: units, data, nonce, gas: big(b["swapGas"], 300_000n), ...fees }, keys.base.privateKey).raw);
  } else {
    const approve = b["needsApproval"] === true;
    if (approve) {
      signed.push(signBaseCall({ network, to: usdc, value: 0n, data: approveData(router, units), nonce, gas: big(b["approveGas"], 70_000n), ...fees }, keys.base.privateKey).raw);
    }
    const data = multicallData(deadline, [
      exactInputSingleData({ tokenIn: usdc, tokenOut: WETH, poolFee, recipient: ADDRESS_THIS, amountIn: units, least }),
      unwrapWethData(least, me),
    ]);
    signed.push(signBaseCall({ network, to: router, value: 0n, data, nonce: approve ? nonce + 1n : nonce, gas: big(b["swapGas"], 300_000n), ...fees }, keys.base.privateKey).raw);
  }
  const { move } = await ownSwap({ accessToken, chain: "base", signed, requestId });
  return followSend(accessToken, move);
}

/** Stellar: switch USDC on for this account (one tap; costs a tiny XLM fee and keeps 0.5 XLM locked while USDC is on). */
export async function enableStellarUsdc(accessToken: string, userId: string, network: "test" | "main"): Promise<OwnSend> {
  const info = await ownSendInfo({ accessToken, chain: "stellar" });
  const keys = await unlock(userId, "Switch on USDC");
  return enableStellarUsdcWith(accessToken, keys, network, info);
}

/** The same with keys already unlocked (the Naira screen: one Face ID switches USDC on and makes the order). */
export async function enableStellarUsdcWith(accessToken: string, keys: ChainKeys, network: "test" | "main", known?: Record<string, unknown>): Promise<OwnSend> {
  const info = known ?? (await ownSendInfo({ accessToken, chain: "stellar" }));
  const { xdr } = signStellar(
    { source: keys.stellar.address, sequence: String(info["sequence"]), fee: Number(big(info["baseFee"], 100n)), op: { type: "enableUsdc" }, network, maxTime: Math.floor(Date.now() / 1000) + 300 },
    keys.stellar.secret,
    keys.stellar.publicKey,
  );
  const { move } = await ownSend({ accessToken, chain: "stellar", signed: xdr, requestId: Crypto.randomUUID() });
  return followSend(accessToken, move);
}

/** Asks every 2 seconds for up to 40 seconds; still on its way after that is shown as "On its way". */
export async function followSend(accessToken: string, move: OwnSend): Promise<OwnSend> {
  let current = move;
  for (let i = 0; i < 20 && current.status === "SUBMITTED"; i++) {
    await new Promise((r) => setTimeout(r, 2_000));
    current = (await getOwnMove({ accessToken, id: current.id }).catch(() => ({ move: current }))).move;
  }
  return current;
}

export { NATIVE };

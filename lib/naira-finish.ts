import * as Crypto from "expo-crypto";

import { finishNairaOrder, getNairaOrder, ownSend, ownSendInfo, ownSwap, ownSwapQuote, type NairaOrder, type OwnSend } from "@/lib/api";
import type { ChainKeys } from "@/lib/own-wallet/keys";
import { signStellar, type StellarHop } from "@/lib/own-wallet/stellar";
import { enableStellarUsdcWith, followSend } from "@/lib/own-wallet/wallet";

/**
 * The last steps of a naira deposit (v2, 21 Dec 2026), done by this phone with its own keys: switch on USDC and
 * swap the XLM that opened a new wallet, then send what is over (our margin) to Wheelers. The server says each next
 * step from the chain and checks each one against the wallet's own sends; this only signs what it is told, back
 * into this wallet or to the address the server names for the margin.
 */

const big = (v: unknown, fallback = 0n): bigint => {
  try {
    return typeof v === "string" || typeof v === "number" || typeof v === "bigint" ? BigInt(v) : fallback;
  } catch {
    return fallback;
  }
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const maxTime = () => Math.floor(Date.now() / 1000) + 300;

async function doStep(accessToken: string, keys: ChainKeys, order: NairaOrder): Promise<OwnSend> {
  const plan = order.finish!;
  const source = keys.stellar.address;
  if (plan.step === "enableUsdc") return enableStellarUsdcWith(accessToken, keys, "main");
  if (plan.step === "swap") {
    const units = BigInt(plan.sellUnits);
    const q = await ownSwapQuote({ accessToken, chain: "stellar", from: "XLM", units: plan.sellUnits });
    // At least what was shown; after a failed try, what the exchange gives now.
    const least = plan.leastUnits ? BigInt(plan.leastUnits) : big(q.minOutUnits);
    if (least <= 0n) throw new Error("No price just now.");
    const { xdr } = signStellar(
      { source, sequence: String(q.build["sequence"]), fee: Number(big(q.build["baseFee"], 100n)), op: { type: "swap", send: "XLM", units, least, path: (q.build["path"] as StellarHop[]) ?? [] }, network: "main", maxTime: maxTime() },
      keys.stellar.secret,
      keys.stellar.publicKey,
    );
    const { move } = await ownSwap({ accessToken, chain: "stellar", signed: xdr, requestId: Crypto.randomUUID() });
    return followSend(accessToken, move);
  }
  const info = await ownSendInfo({ accessToken, chain: "stellar", coin: plan.coin, to: plan.to });
  const { xdr } = signStellar(
    { source, sequence: String(info["sequence"]), fee: Number(big(info["baseFee"], 100n)), op: { type: "payment", to: plan.to, coin: plan.coin, units: BigInt(plan.units) }, network: "main", maxTime: maxTime() },
    keys.stellar.secret,
    keys.stellar.publicKey,
  );
  const { move } = await ownSend({ accessToken, chain: "stellar", signed: xdr, requestId: Crypto.randomUUID(), to: plan.to });
  return followSend(accessToken, move);
}

/** Runs every step the server gives until none is left (or a step will not go through). Returns the order as it ends. */
export async function finishNaira(accessToken: string, keys: ChainKeys, start: NairaOrder, onStep?: (step: string) => void): Promise<NairaOrder> {
  let order = start;
  let last: string | null = null;
  for (let i = 0; i < 8 && order.finish; i++) {
    const step = order.finish.step;
    // The chain can be a moment behind a step just done: look again rather than sign the same thing twice.
    if (step === last && step === "enableUsdc") {
      await wait(4_000);
      order = await getNairaOrder({ accessToken, id: order.id });
      last = null;
      continue;
    }
    onStep?.(step);
    const move = await doStep(accessToken, keys, order);
    last = step;
    for (let tries = 0; ; tries++) {
      try {
        order = await finishNairaOrder({ accessToken, id: order.id, step, moveId: move.id });
        break;
      } catch (e) {
        if ((e as { code?: string } | null)?.code !== "FINISH_PENDING" || tries >= 10) throw e;
        await wait(3_000);
      }
    }
    // A swap that failed is answered with a new try at the exchange price; anything else failing stops here.
    if (move.status === "FAILED" && step !== "swap") throw Object.assign(new Error("finish step failed"), { code: "FINISH_FAILED" });
  }
  return order;
}

import { NoAnswerError, READ_TIME_LIMIT_MS, fetchJsonOnce } from "@/lib/request-time-limit";

import { base58, fromBase64 } from "./encode";
import { USDC_MINT, tokenAccountOf } from "./solana";

/**
 * Solana swaps straight from Jupiter (Timi, 19 Dec 2026): this phone asks
 * Jupiter for the price and the ready-made swap, checks it, and signs it. Our
 * server never builds one; it only passes on what the rider signed, after the
 * same check. Main network only (Jupiter has no devnet).
 *
 * The check (readJupiterSwap, the same rules as the server's): the rider alone
 * signs and pays; nothing but Solana's own programs and one standard Jupiter swap; the
 * coins leave from and come back to the rider's own accounts; no platform fee;
 * slippage at most 0.5%; priority fee at most 200,000 lamports. What it swaps
 * and the least it gets are read from the swap itself, not from Jupiter's words.
 */

export const JUPITER_URL = "https://lite-api.jup.ag/swap/v1";
export const SWAP_SLIPPAGE_BPS = 50;
export const SOLANA_MAX_PRIORITY_LAMPORTS = 200_000n;
const MAX_COMPUTE_UNITS = 1_400_000n;
const SOLANA_BASE_FEE = 5000n;

export const WSOL = "So11111111111111111111111111111111111111112";
const SYSTEM = "11111111111111111111111111111111";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const ATA = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
export const JUPITER = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";

const u64 = (d: Uint8Array, o: number): bigint => {
  let v = 0n;
  for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(d[o + i]);
  return v;
};
const hex8 = (d: Uint8Array) => Array.from(d.subarray(0, 8), (b) => b.toString(16).padStart(2, "0")).join("");

/**
 * Every standard Jupiter v6 swap that takes an exact amount in (from the
 * program's own IDL on Solana, read 19 Dec 2026), the same table as the
 * server's: where the rider, the coin accounts in and out, the token programs
 * and the unused slots (Jupiter's own id) sit, and where the amounts are.
 *   v1: route_plan first, then in u64, quoted out u64, slippage u16, platform fee u8 (the last 19 bytes)
 *   v2: in u64, quoted out u64, slippage u16, platform fee u16, positive slippage u16, then route_plan
 * Not taken: "exact out" swaps (never asked for) and the "token ledger" ones
 * (their amount in is not in the swap, so it cannot be checked).
 */
interface Route {
  signer: number;
  source: number;
  destination: number;
  tokenPrograms: number[];
  unused: number[];
  amounts: (d: Uint8Array) => { inUnits: bigint; quotedOutUnits: bigint; slippage: number; platformFee: number } | null;
}
const v1Amounts = (d: Uint8Array) => {
  if (d.length < 8 + 4 + 19) return null;
  const t = d.length - 19;
  return { inUnits: u64(d, t), quotedOutUnits: u64(d, t + 8), slippage: d[t + 16] | (d[t + 17] << 8), platformFee: d[t + 18] };
};
const v2Amounts = (at: number) => (d: Uint8Array) => {
  if (d.length < at + 22 + 4) return null;
  return { inUnits: u64(d, at), quotedOutUnits: u64(d, at + 8), slippage: d[at + 16] | (d[at + 17] << 8), platformFee: d[at + 18] | (d[at + 19] << 8) };
};
const ROUTE_V2 = { signer: 0, source: 1, destination: 2, tokenPrograms: [5, 6], unused: [7] };
const SHARED_V2 = { signer: 1, source: 2, destination: 5, tokenPrograms: [8, 9], unused: [] as number[] };
export const ROUTES: Record<string, Route> = {
  e517cb977ae3ad2a: { signer: 1, source: 2, destination: 3, tokenPrograms: [0], unused: [4, 6], amounts: v1Amounts }, // route
  c1209b3341d69c81: { signer: 2, source: 3, destination: 6, tokenPrograms: [0], unused: [9], amounts: v1Amounts }, // shared_accounts_route
  bb64facc31c4af14: { ...ROUTE_V2, amounts: v2Amounts(8) }, // route_v2
  a0752c34dc4d5140: { ...ROUTE_V2, amounts: v2Amounts(8) }, // route_with_attestation
  d19853937cfed8e9: { ...SHARED_V2, amounts: v2Amounts(9) }, // shared_accounts_route_v2 (after the 1-byte id)
  "252ef97ec9a238ca": { ...SHARED_V2, amounts: v2Amounts(9) }, // shared_accounts_route_with_attestation
};

const NOT_OURS = "That swap is not one to sign here.";
const NO_PRICE = "Could not get a price. Try again.";
const NO_ROUTE = "No one is swapping that just now. Try a different amount.";

export interface JupiterSwap {
  from: "SOL" | "USDC";
  to: "SOL" | "USDC";
  inUnits: bigint;
  quotedOutUnits: bigint;
  minOutUnits: bigint;
  priorityLamports: bigint;
}


/** A Jupiter swap (signed or not) for this owner, or null when it is anything else. */
export function readJupiterSwap(bytes: Uint8Array, owner: string, usdcMint: string): JupiterSwap | null {
  let at = 0;
  const byte = () => {
    if (at >= bytes.length) throw new Error("short");
    return bytes[at++];
  };
  const take = (n: number) => {
    if (at + n > bytes.length) throw new Error("short");
    const out = bytes.subarray(at, at + n);
    at += n;
    return out;
  };
  const shortVec = () => {
    let len = 0;
    for (let shift = 0; shift < 21; shift += 7) {
      const b = byte();
      len |= (b & 0x7f) << shift;
      if (!(b & 0x80)) return len;
    }
    throw new Error("bad length");
  };
  try {
    if (shortVec() !== 1) return null;
    take(64);
    let first = byte();
    const versioned = Boolean(first & 0x80);
    if (versioned) {
      if ((first & 0x7f) !== 0) return null;
      first = byte();
    }
    if (first !== 1) return null; // the rider alone signs
    byte();
    byte();
    const keyCount = shortVec();
    if (keyCount < 2 || keyCount > 64) return null;
    const keys = Array.from({ length: keyCount }, () => base58(take(32)));
    if (keys[0] !== owner) return null; // and pays
    take(32); // recent blockhash
    const ixCount = shortVec();
    if (ixCount < 1 || ixCount > 16) return null;
    const ixs: { program: string; a: (string | null)[]; d: Uint8Array }[] = [];
    for (let i = 0; i < ixCount; i++) {
      const p = byte();
      if (p >= keyCount) return null;
      // An account from a lookup table is not known here (null): never one the rules below need.
      const a = Array.from(take(shortVec()), (k) => (k < keyCount ? keys[k] : versioned ? null : undefined));
      if (a.includes(undefined)) return null;
      ixs.push({ program: keys[p], a: a as (string | null)[], d: take(shortVec()) });
    }
    if (versioned) {
      const tables = shortVec();
      if (tables > 8) return null;
      for (let t = 0; t < tables; t++) {
        take(32);
        take(shortVec());
        take(shortVec());
      }
    }
    if (at !== bytes.length) return null;

    const usdcAccount = tokenAccountOf(owner, usdcMint);
    const solAccount = tokenAccountOf(owner, WSOL);
    const mine = (x: string | null | undefined) => x === usdcAccount || x === solAccount;
    let limit: bigint | null = null;
    let price: bigint | null = null;
    let wrapped = 0n;
    let swap: Omit<JupiterSwap, "priorityLamports"> | null = null;
    for (const { program, a, d } of ixs) {
      if (program === COMPUTE_BUDGET) {
        if (d.length === 5 && d[0] === 2 && limit === null) limit = BigInt(d[1] | (d[2] << 8) | (d[3] << 16)) + (BigInt(d[4]) << 24n);
        else if (d.length === 9 && d[0] === 3 && price === null) price = u64(d, 1);
        else return null;
        continue;
      }
      if (program === ATA) {
        if (d.length > 1 || (d.length === 1 && d[0] > 1) || a[0] !== owner || a[2] !== owner || !mine(a[1])) return null;
        continue;
      }
      if (program === SYSTEM) {
        if (d.length !== 12 || d[0] !== 2 || d[1] || d[2] || d[3] || a[0] !== owner || a[1] !== solAccount) return null;
        wrapped += u64(d, 4);
        continue;
      }
      if (program === TOKEN) {
        if (d.length === 1 && d[0] === 17 && a[0] === solAccount) continue; // sync the wrapped SOL
        if (d.length === 1 && d[0] === 9 && a[0] === solAccount && a[1] === owner && a[2] === owner) continue; // unwrap, back to the rider
        return null;
      }
      if (program === JUPITER && !swap) {
        const r = d.length >= 8 ? ROUTES[hex8(d)] : undefined;
        if (!r || a[r.signer] !== owner || r.tokenPrograms.some((i) => a[i] !== TOKEN) || r.unused.some((i) => a[i] !== JUPITER)) return null;
        const source = a[r.source];
        const destination = a[r.destination];
        if (!mine(source) || !mine(destination) || source === destination) return null;
        const m = r.amounts(d);
        if (!m || m.platformFee !== 0 || m.slippage > SWAP_SLIPPAGE_BPS) return null;
        const from = source === usdcAccount ? "USDC" : "SOL";
        swap = { from, to: from === "USDC" ? "SOL" : "USDC", inUnits: m.inUnits, quotedOutUnits: m.quotedOutUnits, minOutUnits: (m.quotedOutUnits * BigInt(10_000 - m.slippage)) / 10_000n };
        continue;
      }
      return null;
    }
    if (!swap || swap.inUnits <= 0n || swap.minOutUnits <= 0n) return null;
    if (swap.from === "SOL" ? wrapped > swap.inUnits : wrapped !== 0n) return null;
    const units = limit ?? MAX_COMPUTE_UNITS;
    if (units > MAX_COMPUTE_UNITS) return null;
    const priorityLamports = (units * (price ?? 0n) + 999_999n) / 1_000_000n;
    if (priorityLamports > SOLANA_MAX_PRIORITY_LAMPORTS) return null;
    return { ...swap, priorityLamports };
  } catch {
    return null;
  }
}

/** The same shape as the server's swap quotes (OwnSwapQuote), so the swap screen treats all three chains alike. */
export interface JupiterQuote {
  chain: "solana";
  from: "SOL" | "USDC";
  to: "SOL" | "USDC";
  inUnits: string;
  outUnits: string;
  minOutUnits: string;
  feeUnits: string;
  build: { tx: string };
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const bytesOf = (text: string): Uint8Array | null => {
  try {
    return fromBase64(text);
  } catch {
    return null;
  }
};

async function ask(fetchFn: FetchLike, url: string, init: RequestInit): Promise<{ status: number; body: any }> {
  try {
    const { response, payload } = await fetchJsonOnce(fetchFn, url, init, READ_TIME_LIMIT_MS);
    return { status: response.status, body: payload };
  } catch (e) {
    if (e instanceof NoAnswerError) throw e;
    throw new Error(NO_PRICE);
  }
}

/** Jupiter's price and swap for this rider, checked. Throws with words for the rider when there is none. */
export async function jupiterQuote(owner: string, from: "SOL" | "USDC", units: bigint, fetchFn: FetchLike = fetch, base = JUPITER_URL): Promise<JupiterQuote> {
  const usdcMint = USDC_MINT.main;
  const inputMint = from === "SOL" ? WSOL : usdcMint;
  const outputMint = from === "SOL" ? usdcMint : WSOL;
  const q = await ask(fetchFn, `${base}/quote?inputMint=${inputMint}&outputMint=${outputMint}&amount=${units}&slippageBps=${SWAP_SLIPPAGE_BPS}&restrictIntermediateTokens=true`, { method: "GET" });
  if (q.status === 400) throw new Error(NO_ROUTE);
  if (q.status !== 200 || !q.body?.outAmount) throw new Error(NO_PRICE);
  if (q.body.inputMint !== inputMint || q.body.outputMint !== outputMint || String(q.body.inAmount) !== units.toString()) throw new Error(NO_ROUTE);
  const s = await ask(fetchFn, `${base}/swap`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      quoteResponse: q.body,
      userPublicKey: owner,
      wrapAndUnwrapSol: true,
      dynamicComputeUnitLimit: true,
      prioritizationFeeLamports: { priorityLevelWithMaxLamports: { maxLamports: Number(SOLANA_MAX_PRIORITY_LAMPORTS), priorityLevel: "medium" } },
    }),
  });
  const tx = typeof s.body?.swapTransaction === "string" ? s.body.swapTransaction : null;
  if (s.status !== 200 || !tx) throw new Error(NO_PRICE);
  const bytes = bytesOf(tx);
  const r = bytes ? readJupiterSwap(bytes, owner, usdcMint) : null;
  if (!r || r.from !== from || r.inUnits !== units) throw new Error(NOT_OURS);
  return {
    chain: "solana",
    from,
    to: r.to,
    inUnits: r.inUnits.toString(),
    outUnits: r.quotedOutUnits.toString(),
    minOutUnits: r.minOutUnits.toString(),
    feeUnits: (SOLANA_BASE_FEE + r.priorityLamports).toString(),
    build: { tx },
  };
}

/** Checks the swap once more right before signing: the one the rider saw, for this wallet. */
export function checkBeforeSigning(q: { from: string; inUnits: string; minOutUnits: string; build: Record<string, unknown> }, owner: string): string {
  const tx = String(q.build["tx"] ?? "");
  const bytes = tx ? bytesOf(tx) : null;
  const r = bytes ? readJupiterSwap(bytes, owner, USDC_MINT.main) : null;
  if (!r || r.from !== q.from || r.inUnits.toString() !== q.inUnits || r.minOutUnits.toString() !== q.minOutUnits) throw new Error(NOT_OURS);
  return tx;
}

import { secp256k1 } from "@noble/curves/secp256k1";
import { keccak_256 } from "@noble/hashes/sha3";

import { concat, FEE_TOO_HIGH, fromHex, hex, utf8 } from "./encode";

/**
 * Building and signing a Base send on the phone (an EIP-1559 transaction,
 * RLP written by hand). The server passes it on only if it is an ETH send or
 * a USDC transfer() from the rider, on our chain id; or a Uniswap swap back to
 * the rider (with, for USDC → ETH, an approval of exactly that amount).
 */

export const USDC_TOKEN = { test: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", main: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" } as const;
export const CHAIN_ID = { test: 84532, main: 8453 } as const;
/** Uniswap v3 SwapRouter02 on Base, and Base's WETH: the only swap contracts this phone signs for. */
export const SWAP_ROUTER = { test: "0x94cC0AaC535CCDB3C01d6787D6413C739ae12bc4", main: "0x2626664c2603336E57B271c5C0b26F421741e481" } as const;
export const WETH = "0x4200000000000000000000000000000000000006";

type Rlp = Uint8Array | Rlp[];

function intBytes(n: bigint): Uint8Array {
  if (n < 0n) throw new Error("negative");
  if (n === 0n) return new Uint8Array(0);
  let h = n.toString(16);
  if (h.length % 2) h = `0${h}`;
  return fromHex(h);
}

function length(len: number, offset: number): Uint8Array {
  if (len < 56) return Uint8Array.of(offset + len);
  const l = intBytes(BigInt(len));
  return concat(Uint8Array.of(offset + 55 + l.length), l);
}

export function rlp(item: Rlp): Uint8Array {
  if (item instanceof Uint8Array) {
    if (item.length === 1 && item[0] < 0x80) return item;
    return concat(length(item.length, 0x80), item);
  }
  const body = concat(...item.map(rlp));
  return concat(length(body.length, 0xc0), body);
}

export interface BaseSend {
  network: "test" | "main";
  coin: "ETH" | "USDC";
  to: string;
  units: bigint;
  nonce: bigint;
  gas: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
}

const pad32 = (b: Uint8Array) => concat(new Uint8Array(32 - b.length), b);

/** transfer(to, amount) on the USDC contract. */
export function usdcTransferData(to: string, units: bigint): Uint8Array {
  return concat(fromHex("a9059cbb"), pad32(fromHex(to)), pad32(intBytes(units)));
}

/** Any Base transaction: where it goes, the ETH it carries, and the call. */
export interface BaseCall {
  network: "test" | "main";
  to: string;
  value: bigint;
  data: Uint8Array;
  nonce: bigint;
  gas: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
}

function callFields(c: BaseCall): Rlp[] {
  return [
    intBytes(BigInt(CHAIN_ID[c.network])),
    intBytes(c.nonce),
    intBytes(c.maxPriorityFeePerGas),
    intBytes(c.maxFeePerGas),
    intBytes(c.gas),
    fromHex(c.to),
    intBytes(c.value),
    c.data,
    [], // no access list
  ];
}

/** Signs any Base transaction (0x hex, as the network takes it) and its id. */
/**
 * The most this phone lets a Base move cost, whatever it is told: 1,000,000 gas at
 * 5 gwei (0.005 ETH; a swap usually costs well under 0.0001 ETH).
 */
export const BASE_MAX_GAS = 1_000_000n;
export const BASE_MAX_FEE_PER_GAS = 5_000_000_000n;

export function signBaseCall(c: BaseCall, privateKey: Uint8Array): { raw: string; id: string } {
  if (c.gas <= 0n || c.gas > BASE_MAX_GAS || c.maxFeePerGas <= 0n || c.maxFeePerGas > BASE_MAX_FEE_PER_GAS || c.maxPriorityFeePerGas < 0n || c.maxPriorityFeePerGas > c.maxFeePerGas) {
    throw new Error(FEE_TOO_HIGH);
  }
  const unsigned = concat(Uint8Array.of(2), rlp(callFields(c)));
  const sig = secp256k1.sign(keccak_256(unsigned), privateKey);
  const signed = concat(Uint8Array.of(2), rlp([...callFields(c), intBytes(BigInt(sig.recovery)), intBytes(sig.r), intBytes(sig.s)]));
  return { raw: `0x${hex(signed)}`, id: `0x${hex(keccak_256(signed))}` };
}

/** The signed transaction (0x hex, as the network takes it) and its id. */
export function signBase(s: BaseSend, privateKey: Uint8Array): { raw: string; id: string } {
  const usdc = s.coin === "USDC";
  return signBaseCall(
    {
      network: s.network,
      to: usdc ? USDC_TOKEN[s.network] : s.to,
      value: usdc ? 0n : s.units,
      data: usdc ? usdcTransferData(s.to, s.units) : new Uint8Array(0),
      nonce: s.nonce,
      gas: s.gas,
      maxFeePerGas: s.maxFeePerGas,
      maxPriorityFeePerGas: s.maxPriorityFeePerGas,
    },
    privateKey,
  );
}

/* ── Uniswap v3 (SwapRouter02) calls, ABI-encoded by hand ─────────────── */

const selector = (signature: string) => keccak_256(utf8(signature)).slice(0, 4);
const word = (n: bigint) => pad32(intBytes(n));
const addressWord = (a: string) => pad32(fromHex(a));
/** Uniswap's "this router": USDC → ETH swaps into the router, which unwraps the ETH to the rider. */
export const ADDRESS_THIS = "0x0000000000000000000000000000000000000002";

/** approve(spender, amount) on a token. */
export function approveData(spender: string, units: bigint): Uint8Array {
  return concat(selector("approve(address,uint256)"), addressWord(spender), word(units));
}

export interface SingleSwap {
  tokenIn: string;
  tokenOut: string;
  poolFee: number;
  recipient: string;
  amountIn: bigint;
  least: bigint;
}

export function exactInputSingleData(p: SingleSwap): Uint8Array {
  return concat(
    selector("exactInputSingle((address,address,uint24,address,uint256,uint256,uint160))"),
    addressWord(p.tokenIn),
    addressWord(p.tokenOut),
    word(BigInt(p.poolFee)),
    addressWord(p.recipient),
    word(p.amountIn),
    word(p.least),
    word(0n), // no price limit
  );
}

export function unwrapWethData(least: bigint, recipient: string): Uint8Array {
  return concat(selector("unwrapWETH9(uint256,address)"), word(least), addressWord(recipient));
}

/** multicall(deadline, calls): every call runs, or none does. */
export function multicallData(deadline: bigint, calls: Uint8Array[]): Uint8Array {
  const padTo32 = (b: Uint8Array) => concat(b, new Uint8Array((32 - (b.length % 32)) % 32));
  const bodies = calls.map((c) => concat(word(BigInt(c.length)), padTo32(c)));
  const offsets: Uint8Array[] = [];
  let at = 32 * calls.length;
  for (const b of bodies) {
    offsets.push(word(BigInt(at)));
    at += b.length;
  }
  return concat(selector("multicall(uint256,bytes[])"), word(deadline), word(64n), word(BigInt(calls.length)), ...offsets, ...bodies);
}

/** EIP-191 personal_sign (MetaMask's): 65 bytes r ‖ s ‖ v, as 0x hex. */
export function signBaseMessage(text: string, privateKey: Uint8Array): string {
  const msg = utf8(text);
  const digest = keccak_256(concat(utf8(`\x19Ethereum Signed Message:\n${msg.length}`), msg));
  const sig = secp256k1.sign(digest, privateKey);
  return `0x${hex(pad32(intBytes(sig.r)))}${hex(pad32(intBytes(sig.s)))}${(27 + sig.recovery).toString(16)}`;
}

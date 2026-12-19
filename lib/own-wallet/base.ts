import { secp256k1 } from "@noble/curves/secp256k1";
import { keccak_256 } from "@noble/hashes/sha3";

import { concat, fromHex, hex, utf8 } from "./encode";

/**
 * Building and signing a Base send on the phone (an EIP-1559 transaction,
 * RLP written by hand). The server passes it on only if it is an ETH send or
 * a USDC transfer() from the rider, on our chain id; never an approval or any
 * other contract call.
 */

export const USDC_TOKEN = { test: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", main: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" } as const;
export const CHAIN_ID = { test: 84532, main: 8453 } as const;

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

function fields(s: BaseSend): Rlp[] {
  const usdc = s.coin === "USDC";
  return [
    intBytes(BigInt(CHAIN_ID[s.network])),
    intBytes(s.nonce),
    intBytes(s.maxPriorityFeePerGas),
    intBytes(s.maxFeePerGas),
    intBytes(s.gas),
    fromHex(usdc ? USDC_TOKEN[s.network] : s.to),
    intBytes(usdc ? 0n : s.units),
    usdc ? usdcTransferData(s.to, s.units) : new Uint8Array(0),
    [], // no access list
  ];
}

/** The signed transaction (0x hex, as the network takes it) and its id. */
export function signBase(s: BaseSend, privateKey: Uint8Array): { raw: string; id: string } {
  const unsigned = concat(Uint8Array.of(2), rlp(fields(s)));
  const sig = secp256k1.sign(keccak_256(unsigned), privateKey);
  const signed = concat(Uint8Array.of(2), rlp([...fields(s), intBytes(BigInt(sig.recovery)), intBytes(sig.r), intBytes(sig.s)]));
  return { raw: `0x${hex(signed)}`, id: `0x${hex(keccak_256(signed))}` };
}

/** EIP-191 personal_sign (MetaMask's): 65 bytes r ‖ s ‖ v, as 0x hex. */
export function signBaseMessage(text: string, privateKey: Uint8Array): string {
  const msg = utf8(text);
  const digest = keccak_256(concat(utf8(`\x19Ethereum Signed Message:\n${msg.length}`), msg));
  const sig = secp256k1.sign(digest, privateKey);
  return `0x${hex(pad32(intBytes(sig.r)))}${hex(pad32(intBytes(sig.s)))}${(27 + sig.recovery).toString(16)}`;
}

import { ed25519 } from "@noble/curves/ed25519";
import { sha256 } from "@noble/hashes/sha2";

import { base64, concat, stellarKey, utf8 } from "./encode";

/**
 * Building and signing a Stellar send on the phone (XDR written by hand: three
 * kinds only, so no 400 KB library). The server reads the same bytes back and
 * passes them on only if they are one of these, from the rider's own address.
 *   payment        XLM or USDC to an account that exists
 *   createAccount  XLM to an address that has no account yet (at least 1 XLM)
 *   changeTrust    switch USDC on (Circle's USDC only)
 */

export const PASSPHRASE = { test: "Test SDF Network ; September 2015", main: "Public Global Stellar Network ; September 2015" } as const;
export const USDC_ISSUER = {
  test: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  main: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
} as const;
const MAX_INT64 = 9223372036854775807n;

class Xdr {
  private parts: Uint8Array[] = [];
  u32(n: number) {
    const v = n >>> 0;
    this.parts.push(Uint8Array.of((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff));
    return this;
  }
  /** Big-endian 64 bits, written byte by byte (no DataView BigInt methods needed). */
  u64(n: bigint) {
    const b = new Uint8Array(8);
    let v = BigInt.asUintN(64, n);
    for (let i = 7; i >= 0; i--) {
      b[i] = Number(v & 0xffn);
      v >>= 8n;
    }
    this.parts.push(b);
    return this;
  }
  i64(n: bigint) {
    if (n < 0n || n > MAX_INT64) throw new Error("That amount is out of range.");
    return this.u64(n);
  }
  fixed(bytes: Uint8Array) {
    this.parts.push(bytes);
    return this;
  }
  varBytes(bytes: Uint8Array) {
    this.u32(bytes.length);
    this.parts.push(bytes);
    const pad = (4 - (bytes.length % 4)) % 4;
    if (pad) this.parts.push(new Uint8Array(pad));
    return this;
  }
  bytes() {
    return concat(...this.parts);
  }
}

const key32 = (address: string): Uint8Array => {
  const k = stellarKey(address);
  if (!k) throw new Error("That is not a Stellar address.");
  return k;
};
/** MuxedAccount / AccountID of an ed25519 key: type 0, then the key. */
const account = (x: Xdr, address: string) => x.u32(0).fixed(key32(address));
const usdcAsset = (x: Xdr, network: "test" | "main") => x.u32(1).fixed(utf8("USDC")).u32(0).fixed(key32(USDC_ISSUER[network]));

export type StellarOp =
  | { type: "payment"; to: string; coin: "XLM" | "USDC"; units: bigint }
  | { type: "createAccount"; to: string; units: bigint }
  | { type: "enableUsdc" };

export interface StellarTx {
  source: string;
  /** The account's sequence now; the transaction uses the next one. */
  sequence: string;
  fee: number;
  op: StellarOp;
  network: "test" | "main";
  /** Time limit: the network refuses it after this (seconds since 1970). */
  maxTime: number;
  memo?: { type: "text"; value: string } | { type: "id"; value: string };
}

function txBody(t: StellarTx): Uint8Array {
  const x = new Xdr();
  account(x, t.source);
  x.u32(t.fee);
  x.i64(BigInt(t.sequence) + 1n);
  x.u32(1).u64(0n).u64(BigInt(t.maxTime)); // time bounds
  if (!t.memo) x.u32(0);
  else if (t.memo.type === "text") {
    const m = utf8(t.memo.value);
    if (m.length > 28) throw new Error("The memo is too long (28 letters at most).");
    x.u32(1).varBytes(m);
  } else {
    if (!/^\d{1,20}$/.test(t.memo.value) || BigInt(t.memo.value) > 18446744073709551615n) throw new Error("That memo must be a number.");
    x.u32(2).u64(BigInt(t.memo.value));
  }
  x.u32(1); // one operation
  x.u32(0); // no operation source: the transaction's
  const op = t.op;
  if (op.type === "createAccount") {
    x.u32(0);
    account(x, op.to);
    x.i64(op.units);
  } else if (op.type === "payment") {
    x.u32(1);
    account(x, op.to);
    if (op.coin === "XLM") x.u32(0);
    else usdcAsset(x, t.network);
    x.i64(op.units);
  } else {
    x.u32(6);
    usdcAsset(x, t.network);
    x.i64(MAX_INT64);
  }
  x.u32(0); // ext
  return x.bytes();
}

/** The transaction's id: what is signed, and what explorers show. */
export function stellarTxHash(t: StellarTx): Uint8Array {
  const network = sha256(utf8(PASSPHRASE[t.network]));
  return sha256(concat(network, new Xdr().u32(2).bytes(), txBody(t)));
}

/** The signed transaction, as the network takes it (base64 XDR). */
export function signStellar(t: StellarTx, secret: Uint8Array, publicKey: Uint8Array): { xdr: string; hash: Uint8Array } {
  const hash = stellarTxHash(t);
  const signature = ed25519.sign(hash, secret);
  const x = new Xdr().u32(2).fixed(txBody(t)).u32(1).fixed(publicKey.slice(28, 32)).varBytes(signature);
  return { xdr: base64(x.bytes()), hash };
}

/** SEP-53: how a Stellar wallet signs a message (Freighter's signMessage). */
export function signStellarMessage(message: string, secret: Uint8Array): Uint8Array {
  return ed25519.sign(sha256(concat(utf8("Stellar Signed Message:\n"), utf8(message))), secret);
}

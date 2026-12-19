import { ed25519 } from "@noble/curves/ed25519";
import { sha256 } from "@noble/hashes/sha2";

import { base58, base64, concat, fromBase58, fromBase64, utf8 } from "./encode";

/**
 * Building and signing a Solana send on the phone (a legacy transaction,
 * written by hand: two kinds only). The server reads it back and passes it
 * on only if it is one of these, paid and signed by the rider alone:
 *   SOL   System transfer
 *   USDC  transferChecked from the rider's USDC account, first opening the
 *         recipient's USDC account if it is not there yet (the rider pays for it)
 */

export const USDC_MINT = { test: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU", main: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" } as const;
const SYSTEM = "11111111111111111111111111111111";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const ATA = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";

const key = (address: string): Uint8Array => {
  const k = fromBase58(address);
  if (!k || k.length !== 32) throw new Error("That is not a Solana address.");
  return k;
};

function onCurve(bytes: Uint8Array): boolean {
  try {
    ed25519.ExtendedPoint.fromHex(bytes);
    return true;
  } catch {
    return false;
  }
}

/** Someone's account for a token on Solana (their "associated token account"): always the same address for the same person and token. */
export function tokenAccountOf(owner: string, mint: string): string {
  const seeds = concat(key(owner), key(TOKEN), key(mint));
  for (let bump = 255; bump >= 0; bump--) {
    const h = sha256(concat(seeds, Uint8Array.of(bump), key(ATA), utf8("ProgramDerivedAddress")));
    if (!onCurve(h)) return base58(h);
  }
  throw new Error("No token account address for that owner.");
}

/** Someone's USDC account on Solana. */
export function usdcAccountOf(owner: string, network: "test" | "main"): string {
  return tokenAccountOf(owner, USDC_MINT[network]);
}

const shortVec = (n: number): Uint8Array => {
  const out: number[] = [];
  let v = n;
  for (;;) {
    const b = v & 0x7f;
    v >>= 7;
    if (v === 0) {
      out.push(b);
      return Uint8Array.from(out);
    }
    out.push(b | 0x80);
  }
};

const u64le = (n: bigint): Uint8Array => {
  if (n < 0n || n > 18446744073709551615n) throw new Error("That amount is out of range.");
  const b = new Uint8Array(8);
  let v = n;
  for (let i = 0; i < 8; i++) {
    b[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return b;
};

type Meta = { address: string; signer: boolean; writable: boolean };
type Ix = { program: string; accounts: Meta[]; data: Uint8Array };

/** A legacy message: header, keys (payer first; then writable, then read-only), blockhash, instructions. */
function message(payer: string, blockhash: string, ixs: Ix[]): Uint8Array {
  const metas = new Map<string, Meta>();
  const add = (m: Meta) => {
    const was = metas.get(m.address);
    metas.set(m.address, was ? { address: m.address, signer: was.signer || m.signer, writable: was.writable || m.writable } : m);
  };
  add({ address: payer, signer: true, writable: true });
  for (const ix of ixs) {
    ix.accounts.forEach(add);
    add({ address: ix.program, signer: false, writable: false });
  }
  const all = [...metas.values()];
  if (all.filter((m) => m.signer).length !== 1) throw new Error("Only your wallet signs a send.");
  const rest = all.filter((m) => m.address !== payer);
  const ordered = [metas.get(payer)!, ...rest.filter((m) => m.writable), ...rest.filter((m) => !m.writable)];
  const index = new Map(ordered.map((m, i) => [m.address, i]));
  const readonlyUnsigned = ordered.filter((m) => !m.signer && !m.writable).length;
  const parts: Uint8Array[] = [Uint8Array.of(1, 0, readonlyUnsigned), shortVec(ordered.length), ...ordered.map((m) => key(m.address)), key(blockhash), shortVec(ixs.length)];
  for (const ix of ixs) {
    parts.push(Uint8Array.of(index.get(ix.program)!), shortVec(ix.accounts.length), Uint8Array.from(ix.accounts.map((a) => index.get(a.address)!)), shortVec(ix.data.length), ix.data);
  }
  return concat(...parts);
}

export type SolanaSend =
  | { coin: "SOL"; from: string; to: string; units: bigint; blockhash: string }
  | { coin: "USDC"; from: string; to: string; units: bigint; blockhash: string; network: "test" | "main"; recipientAccountExists: boolean };

function instructions(s: SolanaSend): Ix[] {
  if (s.coin === "SOL") {
    return [{
      program: SYSTEM,
      accounts: [{ address: s.from, signer: true, writable: true }, { address: s.to, signer: false, writable: true }],
      data: concat(Uint8Array.of(2, 0, 0, 0), u64le(s.units)),
    }];
  }
  const mint = USDC_MINT[s.network];
  const mine = usdcAccountOf(s.from, s.network);
  const theirs = usdcAccountOf(s.to, s.network);
  const ixs: Ix[] = [];
  if (!s.recipientAccountExists) {
    ixs.push({
      program: ATA,
      accounts: [
        { address: s.from, signer: true, writable: true },
        { address: theirs, signer: false, writable: true },
        { address: s.to, signer: false, writable: false },
        { address: mint, signer: false, writable: false },
        { address: SYSTEM, signer: false, writable: false },
        { address: TOKEN, signer: false, writable: false },
      ],
      data: Uint8Array.of(1), // create if not there
    });
  }
  ixs.push({
    program: TOKEN,
    accounts: [
      { address: mine, signer: false, writable: true },
      { address: mint, signer: false, writable: false },
      { address: theirs, signer: false, writable: true },
      { address: s.from, signer: true, writable: false },
    ],
    data: concat(Uint8Array.of(12), u64le(s.units), Uint8Array.of(6)),
  });
  return ixs;
}

/** The signed transaction (base64, as the network takes it) and its id (the signature, as explorers show it). */
export function signSolana(s: SolanaSend, secret: Uint8Array): { tx: string; id: string } {
  const msg = message(s.from, s.blockhash, instructions(s));
  const signature = ed25519.sign(msg, secret);
  return { tx: base64(concat(shortVec(1), signature, msg)), id: base58(signature) };
}

/** Phantom's signMessage: the message bytes themselves. */
export function signSolanaMessage(text: string, secret: Uint8Array): Uint8Array {
  return ed25519.sign(utf8(text), secret);
}

/**
 * Signs a transaction built elsewhere (a Jupiter swap, fetched by this phone
 * and checked by readJupiterSwap first). Only if this wallet is the one signer
 * and pays the fee.
 */
export function signPrepared(unsignedBase64: string, from: string, secret: Uint8Array): { tx: string; id: string } {
  const bytes = fromBase64(unsignedBase64);
  if (bytes[0] !== 1) throw new Error("That swap is not one to sign here.");
  const msg = bytes.subarray(65);
  const h = msg[0] & 0x80 ? 1 : 0;
  if (h && (msg[0] & 0x7f) !== 0) throw new Error("That swap is not one to sign here.");
  const required = msg[h];
  const payer = base58(msg.subarray(h + 4, h + 36));
  if (required !== 1 || msg[h + 3] < 1 || payer !== from) throw new Error("That swap is not one to sign here.");
  const signature = ed25519.sign(msg, secret);
  return { tx: base64(concat(Uint8Array.of(1), signature, msg)), id: base58(signature) };
}

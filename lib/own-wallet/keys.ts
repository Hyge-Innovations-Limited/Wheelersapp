import { ed25519 } from "@noble/curves/ed25519";
import { secp256k1 } from "@noble/curves/secp256k1";
import { hmac } from "@noble/hashes/hmac";
import { sha512 } from "@noble/hashes/sha2";
import { keccak_256 } from "@noble/hashes/sha3";
import { HDKey } from "@scure/bip32";
import { generateMnemonic, mnemonicToSeed, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";

import { base58, checksumAddress, concat, stellarAddress, utf8 } from "./encode";

/**
 * One set of 12 words makes the rider's three wallets, on the paths the big
 * wallet apps use, so the same words open the same coins there:
 *   Stellar m/44'/148'/0'      (SEP-5, Freighter)
 *   Solana  m/44'/501'/0'/0'   (Phantom)
 *   Base    m/44'/60'/0'/0/0   (MetaMask)
 * Random numbers come from the phone's secure generator (crypto.getRandomValues,
 * set up first thing in index.js).
 */

export type ChainName = "stellar" | "solana" | "base";
export const CHAINS: ChainName[] = ["stellar", "solana", "base"];

export interface ChainKeys {
  stellar: { secret: Uint8Array; publicKey: Uint8Array; address: string };
  solana: { secret: Uint8Array; publicKey: Uint8Array; address: string };
  base: { privateKey: Uint8Array; address: string };
}

/** Twelve new words. */
export function newWords(): string {
  return generateMnemonic(wordlist, 128);
}

/** Words as typed: lower case, single spaces. */
export function tidyWords(text: string): string {
  return text.trim().toLowerCase().split(/\s+/).filter(Boolean).join(" ");
}

/** True for 12 or 24 real words with a right checksum (Freighter makes 24, Phantom and MetaMask 12). */
export function wordsOk(text: string): boolean {
  const words = tidyWords(text);
  const count = words.split(" ").length;
  return (count === 12 || count === 24) && validateMnemonic(words, wordlist);
}

/** SLIP-10 for ed25519: every step hardened. */
function slip10(seed: Uint8Array, path: number[]): Uint8Array {
  let I = hmac(sha512, utf8("ed25519 seed"), seed);
  let key = I.slice(0, 32);
  let chain = I.slice(32);
  for (const index of path) {
    const i = (index | 0x80000000) >>> 0;
    const data = concat(Uint8Array.of(0), key, Uint8Array.of((i >>> 24) & 0xff, (i >>> 16) & 0xff, (i >>> 8) & 0xff, i & 0xff));
    I = hmac(sha512, chain, data);
    key = I.slice(0, 32);
    chain = I.slice(32);
  }
  return key;
}

export function baseAddressOf(privateKey: Uint8Array): string {
  const pub = secp256k1.getPublicKey(privateKey, false);
  return checksumAddress(keccak_256(pub.subarray(1)).subarray(12));
}

/** The three wallets from the words (about a second on a phone: the words are stretched 2,048 times). */
export async function keysFrom(words: string): Promise<ChainKeys> {
  const tidy = tidyWords(words);
  if (!wordsOk(tidy)) throw new Error("Those words are not right. Check each one.");
  const seed = await mnemonicToSeed(tidy);
  const stellarSecret = slip10(seed, [44, 148, 0]);
  const solanaSecret = slip10(seed, [44, 501, 0, 0]);
  const evm = HDKey.fromMasterSeed(seed).derive("m/44'/60'/0'/0/0");
  if (!evm.privateKey) throw new Error("Those words could not make a Base wallet.");
  const stellarPub = ed25519.getPublicKey(stellarSecret);
  const solanaPub = ed25519.getPublicKey(solanaSecret);
  return {
    stellar: { secret: stellarSecret, publicKey: stellarPub, address: stellarAddress(stellarPub) },
    solana: { secret: solanaSecret, publicKey: solanaPub, address: base58(solanaPub) },
    base: { privateKey: evm.privateKey, address: baseAddressOf(evm.privateKey) },
  };
}

export function addressesOf(keys: ChainKeys): Record<ChainName, string> {
  return { stellar: keys.stellar.address, solana: keys.solana.address, base: keys.base.address };
}

/** Three word positions (1 to 12) to type back, all different, in order. */
export function wordsToCheck(count: number, random: () => number = Math.random): number[] {
  const picked = new Set<number>();
  while (picked.size < 3) picked.add(1 + Math.floor(random() * count));
  return [...picked].sort((a, b) => a - b);
}

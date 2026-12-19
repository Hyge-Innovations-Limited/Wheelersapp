import { keccak_256 } from "@noble/hashes/sha3";

/**
 * Byte helpers for the own-key wallet (no Buffer: the app has none). Plain
 * functions, so tests load them in Node.
 */

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

export function hex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

export function fromHex(text: string): Uint8Array {
  const clean = text.startsWith("0x") ? text.slice(2) : text;
  if (clean.length % 2 || /[^0-9a-fA-F]/.test(clean)) throw new Error("not hex");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function base64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63] : "=";
    out += i + 2 < bytes.length ? B64[n & 63] : "=";
  }
  return out;
}

export function fromBase64(text: string): Uint8Array {
  const clean = text.replace(/=+$/, "");
  if (!/^[A-Za-z0-9+/]*$/.test(clean)) throw new Error("Not base64.");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0;
  let value = 0;
  let at = 0;
  for (const ch of clean) {
    value = ((value << 6) | B64.indexOf(ch)) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[at++] = (value >> bits) & 0xff;
    }
  }
  return out.subarray(0, at);
}

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function base58(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = "";
  while (n > 0n) {
    out = B58[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = "1" + out;
  }
  return out;
}

export function fromBase58(text: string): Uint8Array | null {
  let n = 0n;
  for (const c of text) {
    const v = B58.indexOf(c);
    if (v < 0) return null;
    n = n * 58n + BigInt(v);
  }
  const bytes: number[] = [];
  while (n > 0n) {
    bytes.unshift(Number(n & 0xffn));
    n >>= 8n;
  }
  for (const c of text) {
    if (c !== "1") break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}

/* Stellar's addresses (StrKey): a version byte, the key, a CRC16, in base32. */

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function crc16(bytes: Uint8Array): number {
  let crc = 0;
  for (const b of bytes) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

function base32(bytes: Uint8Array): string {
  let out = "";
  let bits = 0;
  let value = 0;
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

function fromBase32(text: string): Uint8Array | null {
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const c of text) {
    const v = B32.indexOf(c);
    if (v < 0) return null;
    value = (value << 5) | v;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Uint8Array.from(out);
}

const G_VERSION = 6 << 3; // "G…": an account's public key

export function stellarAddress(publicKey: Uint8Array): string {
  const body = concat(Uint8Array.of(G_VERSION), publicKey);
  const crc = crc16(body);
  return base32(concat(body, Uint8Array.of(crc & 0xff, crc >> 8)));
}

/** The 32-byte key of a G… address, or null when it is not one (wrong letter, length or checksum). */
export function stellarKey(address: string): Uint8Array | null {
  if (!/^G[A-Z2-7]{55}$/.test(address)) return null;
  const raw = fromBase32(address);
  if (!raw || raw.length !== 35 || raw[0] !== G_VERSION) return null;
  const crc = crc16(raw.subarray(0, 33));
  if (raw[33] !== (crc & 0xff) || raw[34] !== crc >> 8) return null;
  return raw.slice(1, 33);
}

/* Base (Ethereum) addresses: the last 20 bytes of keccak(public key), written with EIP-55's checksum. */

export function checksumAddress(address20: Uint8Array | string): string {
  const lower = typeof address20 === "string" ? address20.toLowerCase().replace(/^0x/, "") : hex(address20);
  const h = hex(keccak_256(utf8(lower)));
  let out = "0x";
  for (let i = 0; i < 40; i++) out += parseInt(h[i], 16) >= 8 ? lower[i].toUpperCase() : lower[i];
  return out;
}

/** A Base address written with its checksum, or null (a mixed-case one with a wrong checksum is refused). */
export function baseAddress(text: string): string | null {
  const t = text.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(t)) return null;
  const right = checksumAddress(t);
  const body = t.slice(2);
  const oneCase = body === body.toLowerCase() || body === body.toUpperCase();
  return oneCase || right === t ? right : null;
}

/** A Solana address: 32 bytes in base58, written the one way. */
export function solanaAddress(text: string): string | null {
  const t = text.trim();
  const bytes = fromBase58(t);
  return bytes && bytes.length === 32 && base58(bytes) === t ? t : null;
}

/** Said when the network fee given is beyond what this phone ever signs (stellar.ts, base.ts). */
export const FEE_TOO_HIGH = "The network fee is too high right now. Try again later.";

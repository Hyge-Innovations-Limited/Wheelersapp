import { signBaseMessage } from "./base";
import { base64 } from "./encode";
import type { ChainKeys, ChainName } from "./keys";
import { signSolanaMessage } from "./solana";
import { signStellarMessage } from "./stellar";

/**
 * Proving the three addresses are this phone's: each key signs a one-time code
 * from the server. The text is the server's (apps/api-gateway/src/own-wallet/proof.ts),
 * word for word; it cannot move any coins.
 */

const LABEL: Record<ChainName, string> = { stellar: "Stellar", solana: "Solana", base: "Base" };

export function proofMessage(chain: ChainName, network: "test" | "main", address: string, code: string): string {
  return [
    "Wheelers wallet",
    `I own this ${LABEL[chain]} address. This does not move any coins.`,
    `Address: ${address}`,
    `Network: ${network}`,
    `Code: ${code}`,
  ].join("\n");
}

export function proveAddresses(keys: ChainKeys, network: "test" | "main", code: string) {
  const s = keys.stellar.address;
  const o = keys.solana.address;
  const b = keys.base.address;
  return [
    { chain: "stellar" as const, address: s, signature: base64(signStellarMessage(proofMessage("stellar", network, s, code), keys.stellar.secret)) },
    { chain: "solana" as const, address: o, signature: base64(signSolanaMessage(proofMessage("solana", network, o, code), keys.solana.secret)) },
    { chain: "base" as const, address: b, signature: signBaseMessage(proofMessage("base", network, b, code), keys.base.privateKey) },
  ];
}

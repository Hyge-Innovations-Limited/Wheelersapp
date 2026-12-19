import * as Crypto from "expo-crypto";
import { Platform } from "react-native";

import {
  createCryptoWallet,
  getCryptoMove,
  getCryptoWallet,
  prepareCryptoMove,
  submitCryptoMove,
  type CryptoMove,
  type CryptoPrepareInput,
  type CryptoPrepared,
  type CryptoWalletMe,
  type CryptoWalletReady,
} from "@/lib/api";
import { patchCached, useCachedQuery } from "@/lib/cached-query";
import { addPasskeyForThisPhone } from "@/lib/passkey-account";
import { base64Url, passkeyOptions, submitBody, textOf } from "@/lib/crypto-wallet-format";
import { PasskeyCancelled, passkeysAvailable, signWithPasskey } from "@/lib/passkeys";

export { coinAmount, inHours, nairaPerCoin, sentToday } from "@/lib/crypto-wallet-format";

/**
 * The crypto wallet (riders only, 19 Dec 2026): a wallet contract on Stellar
 * that only the rider's passkeys can move. Every move goes:
 *   prepare (the server builds it and says what to sign)
 *   → the phone signs it (Face ID or a fingerprint)
 *   → submit (Wheelers sends it and pays the fee)
 *   → followed until the network says it went through.
 */

export const CRYPTO_KEY = "crypto-wallet.me";

/** The wallet, kept on the phone and fetched again quietly (lib/cached-query.ts). */
export function useCryptoWallet(staleMs = 15_000) {
  return useCachedQuery<CryptoWalletMe>({
    key: CRYPTO_KEY,
    fetcher: (accessToken) => getCryptoWallet({ accessToken }),
    staleMs,
  });
}

export function readyWallet(me: CryptoWalletMe | null): CryptoWalletReady | null {
  return me?.enabled && me.wallet?.status === "READY" ? (me.wallet as CryptoWalletReady) : null;
}

/** What the phone's own unlock is called on the button. */
export function unlockName(): string {
  return Platform.OS === "ios" ? "Face ID" : "fingerprint";
}

/** Thrown when the passkey prompt was closed: nothing to show. */
export { PasskeyCancelled };

/**
 * Make the wallet. Its first phone is the passkey on this phone: with none on
 * the account yet, one is made now; with some, the phone shows which one it
 * holds (one Face ID, nothing is signed for the server). `fresh` makes a new
 * passkey here even when the account has others (they may all be on other phones).
 */
export async function createWallet(accessToken: string, me: CryptoWalletMe, fresh = false): Promise<CryptoWalletMe> {
  if (!me.enabled) throw new Error("The crypto wallet is not on for you yet.");
  if (!passkeysAvailable()) throw new Error("Your crypto wallet needs a passkey, and this phone can't use one in this version of Wheelers yet.");
  let credentialId = "";
  if (fresh || me.passkeys.length === 0 || !me.rpId) {
    credentialId = await addPasskeyForThisPhone(accessToken);
  } else {
    const answer = await signWithPasskey({
      challenge: base64Url(Crypto.getRandomBytes(32)),
      rpId: me.rpId,
      allowCredentials: me.passkeys.map((p) => ({ id: p.credentialId, type: "public-key" })),
      userVerification: "required",
      timeout: 120_000,
    });
    credentialId = textOf(answer.id);
  }
  if (!credentialId) throw new Error("The passkey could not be read. Try again.");
  const after = await createCryptoWallet({ accessToken, credentialId });
  patchCached(CRYPTO_KEY, () => after);
  return after;
}

/** Step one of a move: the server checks it and builds it. Errors here mean nothing was started. */
export function prepareMove(accessToken: string, input: CryptoPrepareInput): Promise<CryptoPrepared> {
  return prepareCryptoMove({ accessToken, ...input });
}

/**
 * Step two: the phone signs what the server built, the server sends it, and
 * this follows it until it went through or did not (about 5 to 10 seconds).
 * A closed prompt throws PasskeyCancelled and nothing is sent.
 */
export async function signAndSend(accessToken: string, prepared: CryptoPrepared, rpId: string | undefined): Promise<CryptoMove> {
  const answer = await signWithPasskey(passkeyOptions(prepared, rpId));
  const { move } = await submitCryptoMove({ accessToken, ...submitBody(prepared, answer) });
  return followMove(accessToken, move);
}

/** Asks every 2 seconds for up to 40 seconds; still on its way after that is shown as "On its way". */
export async function followMove(accessToken: string, move: CryptoMove): Promise<CryptoMove> {
  let current = move;
  for (let i = 0; i < 20 && (current.status === "SUBMITTED" || current.status === "SUBMITTING"); i++) {
    await new Promise((r) => setTimeout(r, 2_000));
    current = (await getCryptoMove({ accessToken, id: current.id }).catch(() => ({ move: current }))).move;
  }
  return current;
}

import * as Crypto from "expo-crypto";
import { useEffect } from "react";
import { Platform } from "react-native";

import {
  createCryptoWallet,
  getCryptoMove,
  getCryptoWallet,
  getOwnUsdcRate,
  prepareCryptoMove,
  submitCryptoMove,
  type CryptoMove,
  type CryptoPrepareInput,
  type CryptoPrepared,
  type CryptoWalletMe,
  type CryptoWalletReady,
  type UsdcRate,
} from "@/lib/api";
import { patchCached, useCachedQuery } from "@/lib/cached-query";
import { addPasskeyForThisPhone } from "@/lib/passkey-account";
import { base64Url, passkeyOptions, submitBody, textOf } from "@/lib/crypto-wallet-format";
import { PasskeyCancelled, passkeysAvailable, signWithPasskey } from "@/lib/passkeys";

export { coinAmount, inHours, nairaPerCoin, rateTime, sentToday, usdcForNaira, usdcText } from "@/lib/crypto-wallet-format";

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

/**
 * The rate ride prices are shown at in USDC, for riders whose crypto wallet
 * is made. It changes on the hour and at half past; asked again every 5
 * minutes at most. Null: show naira only.
 */
export function useUsdcRate(): { ngnPerUsd: number; feePercent: number; nextAt: string } | null {
  // The own-key wallet's rate (the passkey wallet is not deployed and is being removed).
  const q = useCachedQuery<UsdcRate>({ key: "own-wallet.rate", fetcher: (accessToken) => getOwnUsdcRate({ accessToken }), staleMs: 5 * 60_000 });
  const r = q.data;
  // A new rate comes on the hour and at half past: ask then, even with the screen left open.
  const nextAt = r?.enabled ? r.nextAt : null;
  const refresh = q.refresh;
  useEffect(() => {
    if (!nextAt) return;
    const wait = Math.max(5_000, new Date(nextAt).getTime() - Date.now() + 5_000);
    const timer = setTimeout(() => void refresh(), Math.min(wait, 31 * 60_000));
    return () => clearTimeout(timer);
  }, [nextAt, refresh]);
  if (!r?.enabled || !r.show || !r.ngnPerUsd) return null;
  // A rate from a half hour that has ended is not shown as if it were now.
  if (Date.now() > new Date(r.nextAt).getTime() + 5 * 60_000) return null;
  return { ngnPerUsd: r.ngnPerUsd, feePercent: r.feePercent, nextAt: r.nextAt };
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

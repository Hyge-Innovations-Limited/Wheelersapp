import * as SecureStore from "expo-secure-store";
import { AppState } from "react-native";

import { confirmOwnerForWallet } from "@/lib/biometrics";

import { keysFrom, tidyWords, wordsOk, type ChainKeys } from "./keys";

/**
 * Where the 12 words live: this phone's secure store (the iPhone keychain /
 * Android keystore), this device only (never in a cloud backup), one entry per
 * Wheelers account. Read only after Face ID, a fingerprint or the phone's
 * passcode. Never sent anywhere, never logged.
 *
 * After an unlock, the keys stay in memory for two minutes, so a send right
 * after opening the wallet does not ask twice; then they are dropped, and
 * at once when the app goes to the background or the rider signs out.
 */

const STORE = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const wordsKey = (userId: string) => `own-wallet.words.${userId}`.replace(/[^A-Za-z0-9._-]/g, "_");
const backedKey = (userId: string) => `own-wallet.backed.${userId}`.replace(/[^A-Za-z0-9._-]/g, "_");
const KEEP_MS = 2 * 60_000;

let unlocked: { userId: string; keys: ChainKeys; words: string; timer: ReturnType<typeof setTimeout> } | null = null;

export class WalletLocked extends Error {
  constructor(readonly reason: "cancelled" | "none" | "missing") {
    super(
      reason === "none"
        ? "Set a screen lock (passcode, Face ID or fingerprint) on this phone first."
        : reason === "missing"
          ? "Update Wheelers from the store to use a crypto wallet on this phone."
          : "Not unlocked.",
    );
  }
}

export function forget() {
  if (unlocked) clearTimeout(unlocked.timer);
  unlocked = null;
}

// The phone left in a pocket or handed over with Wheelers in the background: the next send asks again.
AppState.addEventListener("change", (state) => {
  if (state === "background") forget();
});

function keep(userId: string, words: string, keys: ChainKeys) {
  forget();
  unlocked = { userId, keys, words, timer: setTimeout(forget, KEEP_MS) };
}

/** True when this phone holds words for this account (does not read them). */
export async function hasWords(userId: string): Promise<boolean> {
  try {
    // The backup mark is kept with the words: reading it never brings the words out (they come out after an unlock).
    return (await SecureStore.getItemAsync(backedKey(userId), STORE)) !== null;
  } catch {
    return false;
  }
}

/** The rider typed 3 words back: sending opens. */
export async function isBackedUp(userId: string): Promise<boolean> {
  try {
    return (await SecureStore.getItemAsync(backedKey(userId), STORE)) === "yes";
  } catch {
    return false;
  }
}

export async function markBackedUp(userId: string): Promise<void> {
  await SecureStore.setItemAsync(backedKey(userId), "yes", STORE);
}

async function ask(reason: string) {
  const answer = await confirmOwnerForWallet(reason);
  if (answer !== "ok") throw new WalletLocked(answer);
}

/** Keeps new or imported words on this phone (after an unlock), and their keys for two minutes. */
export async function saveWords(userId: string, words: string, backedUp: boolean): Promise<ChainKeys> {
  const tidy = tidyWords(words);
  if (!wordsOk(tidy)) throw new Error("Those words are not right. Check each one.");
  await ask("Keep your crypto wallet on this phone");
  const keys = await keysFrom(tidy);
  await SecureStore.setItemAsync(wordsKey(userId), tidy, STORE);
  await SecureStore.setItemAsync(backedKey(userId), backedUp ? "yes" : "no", STORE);
  keep(userId, tidy, keys);
  return keys;
}

/** The keys, after Face ID / fingerprint / passcode (or straight away within two minutes of the last unlock). */
export async function unlock(userId: string, reason = "Unlock your crypto wallet"): Promise<ChainKeys> {
  if (unlocked?.userId === userId) return unlocked.keys;
  await ask(reason);
  const words = await SecureStore.getItemAsync(wordsKey(userId), STORE);
  if (!words) throw new Error("This phone does not hold your wallet's words. Import them first.");
  const keys = await keysFrom(words);
  keep(userId, words, keys);
  return keys;
}

/** The words themselves, to write down: always asks, even within the two minutes. */
export async function revealWords(userId: string): Promise<string> {
  await ask("Show your 12 words");
  const words = await SecureStore.getItemAsync(wordsKey(userId), STORE);
  if (!words) throw new Error("This phone does not hold your wallet's words.");
  return words;
}

/** Takes the words off this phone (the coins stay where they are; the words bring them back). */
export async function removeWords(userId: string): Promise<void> {
  await ask("Remove your crypto wallet from this phone");
  await SecureStore.deleteItemAsync(wordsKey(userId), STORE);
  await SecureStore.deleteItemAsync(backedKey(userId), STORE);
  forget();
}

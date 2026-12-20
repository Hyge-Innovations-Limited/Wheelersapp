import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";

import { WordsGrid } from "@/components/own-wallet-bits";
import { RBack, RButton, RCard, RInput, RScreen, RText, rider } from "@/components/rider/kit";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { toUserMessage } from "@/lib/error-messages";
import { newWords, tidyWords, wordsToCheck } from "@/lib/own-wallet/keys";
import { markBackedUp, revealWords, saveWords, unlock, WalletLocked } from "@/lib/own-wallet/vault";
import { registerAddresses, signedIn } from "@/lib/own-wallet/wallet";

const { colors } = rider;

/**
 * Make the crypto wallet: 12 new words, shown once, then 3 typed back.
 *   (no param)  new words → write down → type 3 back (or Later: sending stays off) → kept on this phone → addresses proven to the server
 *   ?check=1    the words already on this phone, shown again after Face ID → type 3 back → sending opens
 *   ?finish=1   the words are on this phone but the server has no addresses yet: prove them now
 */
export default function CryptoCreateScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ check?: string; finish?: string }>();
  const checkOnly = params.check === "1";
  const finishOnly = params.finish === "1";
  const { getAccessToken } = useAuth();
  const [words, setWords] = useState<string | null>(() => (checkOnly || finishOnly ? null : newWords()));
  const [step, setStep] = useState<"show" | "check">("show");
  const [typed, setTyped] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = useMemo(() => (words ? words.split(" ") : []), [words]);
  const asked = useMemo(() => (list.length ? wordsToCheck(list.length) : []), [list.length]);

  const fail = (e: unknown) => {
    if (e instanceof WalletLocked && e.reason === "cancelled") return;
    // The identity check is on and not passed yet: verify first (the words stay on this phone).
    if (e instanceof ApiError && e.code === "VERIFY_FIRST") {
      router.replace("/crypto-verify" as Href);
      return;
    }
    setError(toUserMessage(e));
  };

  // Writing them down later: the words come out again only after Face ID.
  useEffect(() => {
    if (!checkOnly) return;
    void (async () => {
      try {
        const { userId } = await signedIn(getAccessToken);
        setWords(await revealWords(userId));
      } catch (e) {
        fail(e);
      }
    })();
  }, [checkOnly, getAccessToken]);

  const finish = async () => {
    setBusy(true);
    setError(null);
    try {
      const { accessToken, userId } = await signedIn(getAccessToken);
      await registerAddresses(accessToken, await unlock(userId, "Set up your crypto wallet"));
      router.back();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const keep = async (backedUp: boolean) => {
    if (!words) return;
    setBusy(true);
    setError(null);
    try {
      const { accessToken, userId } = await signedIn(getAccessToken);
      if (checkOnly) {
        await markBackedUp(userId);
      } else {
        const keys = await saveWords(userId, words, backedUp);
        await registerAddresses(accessToken, keys);
      }
      router.back();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const allRight = asked.length === 3 && asked.every((n) => tidyWords(typed[n] ?? "") === list[n - 1]);

  const header = (title: string) => (
    <View style={styles.header}>
      <RBack />
      <RText accessibilityRole="header" style={styles.flex} variant="title">{title}</RText>
    </View>
  );

  if (finishOnly) {
    return (
      <RScreen contentStyle={styles.container} scroll>
        {header("Finish setting up")}
        <RText color={colors.muted}>Your 12 words are on this phone. One more step links your wallet to Wheelers.</RText>
        {error ? <RText color={colors.danger} variant="small">{error}</RText> : null}
        <RButton loading={busy} onPress={() => void finish()} title="Finish" />
      </RScreen>
    );
  }

  if (!words) {
    return (
      <RScreen contentStyle={styles.container} scroll>
        {header("Your 12 words")}
        {error ? <RText color={colors.danger} variant="small">{error}</RText> : <RText color={colors.muted}>Unlock to see them.</RText>}
      </RScreen>
    );
  }

  if (step === "check") {
    return (
      <RScreen contentStyle={styles.container} scroll>
        {header("Check your words")}
        <RText color={colors.muted}>Type these words from your list.</RText>
        {asked.map((n) => (
          <RInput
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect={false}
            key={n}
            label={`Word ${n}`}
            onChangeText={(t) => setTyped((was) => ({ ...was, [n]: t }))}
            spellCheck={false}
            value={typed[n] ?? ""}
          />
        ))}
        {error ? <RText color={colors.danger} variant="small">{error}</RText> : null}
        <RButton disabled={!allRight} loading={busy} onPress={() => void keep(true)} title="Done" />
        <RButton disabled={busy} onPress={() => setStep("show")} title="See the words again" variant="ghost" />
      </RScreen>
    );
  }

  return (
    <RScreen contentStyle={styles.container} scroll>
      {header("Your 12 words")}
      <RCard>
        <WordsGrid words={words} />
      </RCard>
      <View style={styles.warn}>
        <Ionicons color={colors.orangeText} name="warning-outline" size={20} />
        <RText style={styles.flex} variant="small">Write them on paper, in order. Anyone with them can take your coins. Wheelers never asks for them.</RText>
      </View>
      {error ? <RText color={colors.danger} variant="small">{error}</RText> : null}
      <RButton onPress={() => setStep("check")} title="I wrote them down" />
      {checkOnly ? null : <RButton loading={busy} onPress={() => void keep(false)} title="Later (sending stays off)" variant="ghost" />}
    </RScreen>
  );
}

const styles = StyleSheet.create({
  container: { gap: 14, paddingTop: 12, paddingBottom: 32 },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  flex: { flex: 1, minWidth: 0 },
  warn: { flexDirection: "row", gap: 10, alignItems: "flex-start", backgroundColor: colors.orangeSoft, borderRadius: 16, padding: 14 },
});

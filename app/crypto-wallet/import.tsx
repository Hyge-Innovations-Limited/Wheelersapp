import { useRouter, type Href } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { RBack, RButton, RInput, RScreen, RText, rider } from "@/components/rider/kit";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { toUserMessage } from "@/lib/error-messages";
import { tidyWords, wordsOk } from "@/lib/own-wallet/keys";
import { saveWords, WalletLocked } from "@/lib/own-wallet/vault";
import { registerAddresses, signedIn, useOwnWallet } from "@/lib/own-wallet/wallet";

const { colors } = rider;

/**
 * Bring a wallet in with its words: 12 or 24, from Wheelers on another phone,
 * Freighter, Phantom or MetaMask (the same paths, so the same coins).
 */
export default function CryptoImportScreen() {
  const router = useRouter();
  const { getAccessToken } = useAuth();
  const me = useOwnWallet().data;
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const count = tidyWords(text) ? tidyWords(text).split(" ").length : 0;
  const ok = wordsOk(text);
  const replacing = me?.enabled && me.wallet;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const { accessToken, userId } = await signedIn(getAccessToken);
      const keys = await saveWords(userId, text, true);
      await registerAddresses(accessToken, keys);
      router.back();
    } catch (e) {
      // The identity check is on and not passed yet: verify first.
      if (e instanceof ApiError && e.code === "VERIFY_FIRST") router.replace("/crypto-verify" as Href);
      else if (!(e instanceof WalletLocked && e.reason === "cancelled")) setError(toUserMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <RScreen contentStyle={styles.container} scroll>
      <View style={styles.header}>
        <RBack />
        <RText accessibilityRole="header" style={styles.flex} variant="title">Your 12 words</RText>
      </View>
      <RInput
        autoCapitalize="none"
        autoComplete="off"
        autoCorrect={false}
        hint={count && !ok ? `${count} words. Check each one.` : "Words in order, with spaces."}
        label="Words"
        multiline
        onChangeText={setText}
        spellCheck={false}
        value={text}
      />
      {replacing ? <RText color={colors.muted} variant="small">This replaces the wallet shown now. Its coins stay with its own words.</RText> : null}
      {error ? <RText color={colors.danger} variant="small">{error}</RText> : null}
      <RButton disabled={!ok} loading={busy} onPress={() => void save()} title="Continue" />
    </RScreen>
  );
}

const styles = StyleSheet.create({
  container: { gap: 14, paddingTop: 12, paddingBottom: 32 },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  flex: { flex: 1, minWidth: 0 },
});

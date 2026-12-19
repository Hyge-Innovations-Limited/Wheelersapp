import { useRouter } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { WordsGrid } from "@/components/own-wallet-bits";
import { RBack, RButton, RCard, RScreen, RText, rider } from "@/components/rider/kit";
import { useAuth } from "@/lib/auth";
import { toUserMessage } from "@/lib/error-messages";
import { removeWords, revealWords, WalletLocked } from "@/lib/own-wallet/vault";
import { signedIn } from "@/lib/own-wallet/wallet";

const { colors } = rider;

/** Show my 12 words (Face ID first, every time), and take the wallet off this phone. */
export default function CryptoSettingsScreen() {
  const router = useRouter();
  const { getAccessToken } = useAuth();
  const [words, setWords] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (job: (userId: string) => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      const { userId } = await signedIn(getAccessToken);
      await job(userId);
    } catch (e) {
      if (!(e instanceof WalletLocked && e.reason === "cancelled")) setError(toUserMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <RScreen contentStyle={styles.container} scroll>
      <View style={styles.header}>
        <RBack />
        <RText accessibilityRole="header" style={styles.flex} variant="title">Wallet settings</RText>
      </View>

      <RCard style={styles.card}>
        <RText variant="bodyBold">Your 12 words</RText>
        {words ? (
          <>
            <WordsGrid words={words} />
            <RButton onPress={() => setWords(null)} size="md" title="Hide" variant="ghost" />
          </>
        ) : (
          <RButton disabled={busy} onPress={() => void run(async (id) => setWords(await revealWords(id)))} size="md" title="Show my words" variant="dark" />
        )}
      </RCard>

      <RCard style={styles.card}>
        <RText variant="bodyBold">Remove from this phone</RText>
        <RText color={colors.muted} variant="small">Your coins stay. You need your 12 words to send again.</RText>
        {confirmRemove ? (
          <RButton
            loading={busy}
            onPress={() => void run(async (id) => {
              await removeWords(id);
              router.back();
            })}
            size="md"
            title="Yes, remove"
            variant="dark"
          />
        ) : (
          <RButton onPress={() => setConfirmRemove(true)} size="md" title="Remove" variant="ghost" />
        )}
      </RCard>
      {error ? <RText color={colors.danger} variant="small">{error}</RText> : null}
    </RScreen>
  );
}

const styles = StyleSheet.create({
  container: { gap: 14, paddingTop: 12, paddingBottom: 32 },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  flex: { flex: 1, minWidth: 0 },
  card: { gap: 10 },
});

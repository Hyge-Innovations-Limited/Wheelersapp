import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { RBack, RButton, RCard, RScreen, RText, rider } from "@/components/rider/kit";
import { getAccessTokenWithRetry } from "@/lib/access-token";
import { useAuth } from "@/lib/auth";
import { inHours, PasskeyCancelled, prepareMove, readyWallet, signAndSend, unlockName, useCryptoWallet } from "@/lib/crypto-wallet";
import { toUserMessage } from "@/lib/error-messages";

const { colors } = rider;

/**
 * A new version of the wallet's code. Only the rider's passkey can approve
 * it, and it takes effect 48 hours after they do; they can cancel until then.
 * The address, the coins and the phones stay the same.
 */
export default function CryptoUpdateScreen() {
  const router = useRouter();
  const { getAccessToken } = useAuth();
  const query = useCryptoWallet();
  const me = query.data;
  const wallet = readyWallet(me);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pending = wallet?.update.pending ?? null;

  const run = async (kind: "upgrade" | "cancel-upgrade") => {
    if (!me?.enabled) return;
    setBusy(true);
    setError(null);
    try {
      const accessToken = await getAccessTokenWithRetry(getAccessToken);
      if (!accessToken) throw new Error("Please sign in again.");
      const move = await signAndSend(accessToken, await prepareMove(accessToken, { kind }), me.rpId);
      if (move.status === "FAILED") throw new Error("That did not go through. Nothing changed.");
      await query.refresh();
    } catch (e) {
      if (!(e instanceof PasskeyCancelled)) setError(toUserMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <RScreen contentStyle={styles.container} scroll>
      <View style={styles.header}>
        <RBack />
        <RText accessibilityRole="header" style={styles.flex} variant="title">Update wallet</RText>
      </View>

      {!wallet ? <RText color={colors.muted}>Your wallet is not ready yet.</RText> : (
        <>
          <View style={styles.versions}>
            <RCard style={styles.version}>
              <RText color={colors.muted} variant="small">Now</RText>
              <RText variant="figure">{`v${wallet.version}`}</RText>
            </RCard>
            <Ionicons color={colors.muted} name="arrow-forward" size={20} />
            <RCard style={[styles.version, styles.next]}>
              <RText color={colors.muted} variant="small">New</RText>
              <RText variant="figure">{`v${wallet.version + 1}`}</RText>
            </RCard>
          </View>
          <RCard>
            <Point text="Same address, same coins" />
            <Point text={`Only your ${unlockName()} can approve it`} />
            <Point last text={pending ? `Takes effect ${inHours(pending.readyAt)}. You can cancel until then.` : "Takes effect 48 hours after you approve. You can cancel until then."} />
          </RCard>
          {error ? <RText color={colors.danger} variant="small">{error}</RText> : null}
          {pending ? (
            <RButton loading={busy} onPress={() => void run("cancel-upgrade")} title={`Cancel update with ${unlockName()}`} variant="danger" />
          ) : wallet.update.available ? (
            <>
              <RButton loading={busy} onPress={() => void run("upgrade")} title={`Update with ${unlockName()}`} />
              <RButton disabled={busy} onPress={() => router.back()} title="Not now" variant="ghost" />
            </>
          ) : (
            <RText color={colors.muted} style={styles.center}>Your wallet is up to date.</RText>
          )}
        </>
      )}
    </RScreen>
  );
}

function Point({ text, last }: { text: string; last?: boolean }) {
  return (
    <View style={[styles.point, last ? null : styles.divider]}>
      <Ionicons color={colors.green} name="checkmark" size={18} />
      <RText style={styles.flex} variant="body">{text}</RText>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 14, paddingTop: 12, paddingBottom: 32 },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  flex: { flex: 1, minWidth: 0 },
  center: { textAlign: "center" },
  versions: { flexDirection: "row", alignItems: "center", gap: 10 },
  version: { flex: 1, alignItems: "center", gap: 2 },
  next: { borderColor: colors.orange, backgroundColor: colors.orangeSoft },
  point: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10 },
  divider: { borderBottomWidth: 1, borderBottomColor: colors.line },
});

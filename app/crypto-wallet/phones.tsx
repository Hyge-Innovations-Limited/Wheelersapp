import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { Alert, StyleSheet, View } from "react-native";

import { RBack, RButton, RCard, RLink, RPill, RScreen, RText, rider } from "@/components/rider/kit";
import { getAccessTokenWithRetry } from "@/lib/access-token";
import type { CryptoPhone, CryptoPrepareInput } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { inHours, PasskeyCancelled, prepareMove, readyWallet, signAndSend, unlockName, useCryptoWallet } from "@/lib/crypto-wallet";
import { toUserMessage } from "@/lib/error-messages";

const { colors } = rider;

/**
 * The phones (passkeys) that can move the wallet's coins. A new one waits 24
 * hours before it can sign, and any phone already on the wallet can cancel it
 * until then; the same for a removal. The last phone cannot be removed.
 */
export default function CryptoPhonesScreen() {
  const { getAccessToken } = useAuth();
  const query = useCryptoWallet();
  const me = query.data;
  const wallet = readyWallet(me);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const run = async (key: string, input: CryptoPrepareInput, doneNote: string) => {
    if (!me?.enabled) return;
    setBusy(key);
    setError(null);
    setNote(null);
    try {
      const accessToken = await getAccessTokenWithRetry(getAccessToken);
      if (!accessToken) throw new Error("Please sign in again.");
      const prepared = await prepareMove(accessToken, input);
      const move = await signAndSend(accessToken, prepared, me.rpId);
      if (move.status === "FAILED") throw new Error("That did not go through. Nothing changed.");
      setNote(doneNote);
      await query.refresh();
    } catch (e) {
      if (!(e instanceof PasskeyCancelled)) setError(toUserMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const active = wallet?.phones.filter((p) => p.status === "ACTIVE").length ?? 0;
  const onWallet = new Set(wallet?.phones.map((p) => p.credentialId) ?? []);
  const others = me?.enabled ? me.passkeys.filter((p) => !onWallet.has(p.credentialId)) : [];

  const remove = (p: CryptoPhone) =>
    Alert.alert("Remove this phone?", "It stops signing 24 hours from now. You can cancel until then.", [
      { text: "Keep", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: () => void run(p.credentialId, { kind: "remove-phone", credentialId: p.credentialId }, "Removal started. It stops signing in 24 hours.") },
    ]);

  return (
    <RScreen contentStyle={styles.container} scroll>
      <View style={styles.header}>
        <RBack />
        <RText accessibilityRole="header" style={styles.flex} variant="title">Phones</RText>
      </View>
      <RText color={colors.muted} variant="small">{`These phones can move your coins with ${unlockName()}.`}</RText>

      {wallet ? (
        <RCard>
          {wallet.phones.map((p, i) => (
            <View key={p.credentialId} style={[styles.row, i < wallet.phones.length - 1 ? styles.divider : null]}>
              <Ionicons color={colors.ink} name="phone-portrait-outline" size={22} />
              <View style={styles.flex}>
                <RText variant="bodyBold">{p.deviceName ?? "Phone"}</RText>
                <RText color={colors.muted} variant="small">
                  {p.status === "ADDING" ? `Can sign ${inHours(p.readyAt)}` : p.status === "REMOVING" ? `Stops signing ${inHours(p.readyAt)}` : "Can sign"}
                </RText>
              </View>
              {p.status === "ACTIVE" ? (
                active > 1 ? <RLink color={colors.danger} disabled={busy !== null} onPress={() => remove(p)} title="Remove" /> : <RPill label="Active" tone="green" />
              ) : p.changeId != null ? (
                <RButton
                  loading={busy === p.credentialId}
                  onPress={() => void run(p.credentialId, { kind: "cancel-change", changeId: p.changeId! }, "Cancelled.")}
                  size="md"
                  title="Cancel"
                  variant="ghost"
                />
              ) : null}
            </View>
          ))}
        </RCard>
      ) : (
        <RText color={colors.muted}>Your wallet is not ready yet.</RText>
      )}

      <RText color={colors.muted} variant="small">A new phone waits 24 hours. Didn&apos;t add it? Tap Cancel.</RText>
      {note ? <RText color={colors.green} variant="smallBold">{note}</RText> : null}
      {error ? <RText color={colors.danger} variant="small">{error}</RText> : null}

      {wallet ? (
        <RCard style={styles.add}>
          <RText variant="bodyBold">Add a phone</RText>
          {others.length === 0 ? (
            <RText color={colors.muted} variant="small">On the new phone, sign in to Wheelers and turn on a passkey in Security. It then shows here to add.</RText>
          ) : (
            others.map((p) => (
              <View key={p.credentialId} style={styles.row}>
                <Ionicons color={colors.ink} name="key-outline" size={20} />
                <RText style={styles.flex} variant="body">{`${p.deviceName ?? "Phone"} passkey`}</RText>
                <RButton
                  disabled={busy !== null && busy !== p.credentialId}
                  loading={busy === p.credentialId}
                  onPress={() => void run(p.credentialId, { kind: "add-phone", credentialId: p.credentialId }, "Added. It can sign in 24 hours.")}
                  size="md"
                  title="Add"
                />
              </View>
            ))
          )}
        </RCard>
      ) : null}
    </RScreen>
  );
}

const styles = StyleSheet.create({
  container: { gap: 12, paddingTop: 12, paddingBottom: 32 },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  flex: { flex: 1, minWidth: 0 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10 },
  divider: { borderBottomWidth: 1, borderBottomColor: colors.line },
  add: { gap: 6 },
});

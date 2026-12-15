import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import * as Crypto from "expo-crypto";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { RBack, RButton, RCard, RInput, RLink, RScreen, RText, rider } from "@/components/rider/kit";
import { coinText, shortAddress, useStellarWallet } from "@/components/stellar-wallet-bits";
import { getAccessTokenWithRetry } from "@/lib/access-token";
import { checkStellarSend, stellarSend, type StellarCoin } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { toUserMessage } from "@/lib/error-messages";
import { useStellarConfirm } from "@/lib/stellar-confirm";

const { colors } = rider;

/**
 * Send USDC, NGNC or XLM to any Stellar address, with a memo when the other
 * side asks for one (an exchange does). Checked by the server first, then
 * confirmed with the passkey (or the PIN). The network fee is 0.00001 XLM,
 * from the wallet's XLM; Wheelers takes nothing. One request id per send: the
 * same send asked twice is still one send.
 */
export default function StellarSendScreen() {
  const router = useRouter();
  const { getAccessToken } = useAuth();
  const wallet = useStellarWallet();
  const confirm = useStellarConfirm();
  const [coin, setCoin] = useState<StellarCoin>("USDC");
  const [destination, setDestination] = useState("");
  const [memo, setMemo] = useState("");
  const [amount, setAmount] = useState("");
  const [requestId] = useState(() => Crypto.randomUUID());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const spendable = wallet.data?.account?.balances.find((b) => b.coin === coin)?.spendable ?? "0";
  const limit = wallet.data?.limit ?? null;
  const clean = amount.replace(/,/g, "").trim();
  const send = { asset: coin, amount: clean, destination: destination.trim(), memo: memo.trim() || undefined, requestId };
  const ready = /^G[A-Z2-7]{55}$/.test(send.destination) && Number(clean) > 0;

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const accessToken = await getAccessTokenWithRetry(getAccessToken);
      if (!accessToken) throw new Error("Please sign in again.");
      // Nobody confirms a send that cannot go.
      await checkStellarSend({ accessToken, ...send });
      let approval = await confirm.ask({ kind: "send", ...send });
      if (!approval) return;
      for (;;) {
        try {
          const { move } = await stellarSend({ accessToken, approval, ...send });
          confirm.done();
          setDone(move.status === "CONFIRMED" ? `Sent ${coinText(move.amount, coin)} ${coin}` : `${coinText(move.amount, coin)} ${coin} is on its way.`);
          void wallet.refresh();
          return;
        } catch (e) {
          const retry = await confirm.again(e);
          if (!retry) throw e;
          approval = retry;
        }
      }
    } catch (e) {
      confirm.done();
      setError(toUserMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <RScreen contentStyle={styles.container} scroll>
      <View style={styles.header}>
        <RBack />
        <RText accessibilityRole="header" style={styles.flex} variant="title">{`Send ${coin}`}</RText>
      </View>

      {done ? (
        <>
          <RCard style={styles.doneCard}>
            <Ionicons color={colors.green} name="checkmark-circle" size={36} />
            <RText style={styles.center} variant="heading">{done}</RText>
            <RText color={colors.muted} variant="small">{`To ${shortAddress(send.destination, 6)}`}</RText>
          </RCard>
          <RButton onPress={() => router.back()} title="Done" />
        </>
      ) : (
        <>
          <View accessibilityRole="tablist" style={styles.tabs}>
            {(["USDC", "NGNC", "XLM"] as const).map((c) => (
              <Pressable accessibilityRole="tab" accessibilityState={{ selected: c === coin }} key={c} onPress={() => setCoin(c)} style={[styles.tab, c === coin ? styles.tabOn : null]}>
                <RText color={c === coin ? colors.ink : colors.muted} variant="smallBold">{c}</RText>
              </Pressable>
            ))}
          </View>
          <RInput
            autoCapitalize="characters"
            autoCorrect={false}
            label="To · Stellar address"
            onChangeText={setDestination}
            placeholder="G…"
            value={destination}
          />
          <RLink color={colors.orangeText} onPress={() => void Clipboard.getStringAsync().then((t) => setDestination(t.trim()))} title="Paste" />
          <RInput autoCorrect={false} label="Memo" labelNote="if the other side asks for one" onChangeText={setMemo} value={memo} />
          <RInput
            hint={`${coinText(spendable, coin)} available${coin === "XLM" ? " · 3 XLM stays" : ""}`}
            inputMode="decimal"
            keyboardType="decimal-pad"
            label="Amount"
            onChangeText={setAmount}
            placeholder="0"
            value={amount}
          />
          <RLink color={colors.orangeText} onPress={() => setAmount(spendable)} title="Max" />
          <RCard>
            <View style={[styles.line, styles.divider]}>
              <RText color={colors.muted} variant="small">Network fee</RText>
              <RText variant="smallBold">0.00001 XLM</RText>
            </View>
            <View style={styles.line}>
              <RText color={colors.muted} variant="small">Left today</RText>
              <RText variant="smallBold">{limit ? `$${Math.floor(limit.leftUsd)} of $${limit.dailyUsd}` : "—"}</RText>
            </View>
          </RCard>
          {error ? <RText color={colors.danger} variant="small">{error}</RText> : null}
          <RButton disabled={!ready} loading={busy} onPress={() => void run()} title={ready ? `Send ${coinText(clean, coin)} ${coin}` : "Send"} />
        </>
      )}
      {confirm.sheet}
    </RScreen>
  );
}

const styles = StyleSheet.create({
  container: { gap: 12, paddingTop: 12, paddingBottom: 32 },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  flex: { flex: 1, minWidth: 0 },
  center: { textAlign: "center" },
  tabs: { flexDirection: "row", backgroundColor: colors.line, borderRadius: 12, padding: 3 },
  tab: { flex: 1, alignItems: "center", paddingVertical: 8, borderRadius: 10 },
  tabOn: { backgroundColor: colors.card },
  line: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 9 },
  divider: { borderBottomWidth: 1, borderBottomColor: colors.line },
  doneCard: { alignItems: "center", gap: 8, paddingVertical: 24 },
});

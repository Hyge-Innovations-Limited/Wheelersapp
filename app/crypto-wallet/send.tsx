import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import * as Crypto from "expo-crypto";
import { useRouter } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Linking, Pressable, StyleSheet, View } from "react-native";

import { RBack, RButton, RCard, RInput, RLink, RScreen, RText, rider } from "@/components/rider/kit";
import { nairaText, shortAddress } from "@/components/stellar-wallet-bits";
import { getAccessTokenWithRetry } from "@/lib/access-token";
import type { CryptoCoin, CryptoMove, CryptoPrepared } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  coinAmount, nairaPerCoin, PasskeyCancelled, prepareMove, readyWallet, sentToday, signAndSend, unlockName, useCryptoWallet,
} from "@/lib/crypto-wallet";
import { toUserMessage } from "@/lib/error-messages";

const { colors } = rider;

/** A Stellar address: G… (an account) or C… (a contract, like another wallet). */
const ADDRESS = /^[GC][A-Z2-7]{55}$/;

/**
 * Send USDC or XLM. The server checks it first (balance, today's limit) and
 * builds it; the rider sees exactly what goes where, then confirms with Face
 * ID or a fingerprint. Wheelers pays the network fee. One request id per
 * send: asked twice, it is still one send.
 */
export default function CryptoSendScreen() {
  const router = useRouter();
  const { getAccessToken } = useAuth();
  const query = useCryptoWallet();
  const me = query.data;
  const wallet = readyWallet(me);
  const [coin, setCoin] = useState<CryptoCoin>("USDC");
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [requestId, setRequestId] = useState(() => Crypto.randomUUID());
  const [prepared, setPrepared] = useState<CryptoPrepared | null>(null);
  const [done, setDone] = useState<CryptoMove | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const have = wallet?.coins.find((c) => c.coin === coin)?.amount ?? "0";
  const clean = amount.replace(/,/g, "").trim();
  const address = to.trim();
  const ready = ADDRESS.test(address) && /^\d+(\.\d{1,7})?$/.test(clean) && Number(clean) > 0;
  const rate = wallet ? nairaPerCoin(wallet, coin) : null;
  const ngnOf = (a: string | null) => (rate != null && a ? nairaText(Number(a) * rate) : null);
  const limit = wallet ? Number(wallet.dailyLimit[coin]) : 0;
  const left = wallet ? Math.max(0, limit - sentToday(wallet, coin)) : 0;

  const token = async () => {
    const accessToken = await getAccessTokenWithRetry(getAccessToken);
    if (!accessToken) throw new Error("Please sign in again.");
    return accessToken;
  };

  const review = async () => {
    setBusy(true);
    setError(null);
    try {
      setPrepared(await prepareMove(await token(), { kind: "send", coin, amount: clean, to: address, requestId }));
    } catch (e) {
      setError(toUserMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!prepared || !me?.enabled) return;
    setBusy(true);
    setError(null);
    try {
      const move = await signAndSend(await token(), prepared, me.rpId);
      setDone(move);
      void query.refresh();
    } catch (e) {
      if (e instanceof PasskeyCancelled) return;
      setError(toUserMessage(e));
      // Whatever went wrong, this send is finished: a new try is a new send.
      setPrepared(null);
      setRequestId(Crypto.randomUUID());
    } finally {
      setBusy(false);
    }
  };

  const header = (title: string, back = true) => (
    <View style={styles.header}>
      {back ? <RBack /> : null}
      <RText accessibilityRole="header" style={styles.flex} variant="title">{title}</RText>
    </View>
  );

  if (done) {
    const onItsWay = done.status !== "SUCCESS";
    const failed = done.status === "FAILED";
    return (
      <RScreen contentStyle={styles.container} scroll>
        {header(failed ? "Not sent" : onItsWay ? "On its way" : "Sent", false)}
        <RCard style={styles.doneCard}>
          {onItsWay && !failed ? <ActivityIndicator color={colors.orange} /> : (
            <Ionicons color={failed ? colors.danger : colors.green} name={failed ? "close-circle" : "checkmark-circle"} size={40} />
          )}
          <RText style={styles.center} variant="heading">
            {failed ? "Your coins have not moved." : `${coinAmount(done.amount ?? "0")} ${done.coin} to ${shortAddress(done.to ?? "", 4)}`}
          </RText>
        </RCard>
        {!failed ? (
          <RCard>
            {ngnOf(done.amount) ? <Line label="Value" value={ngnOf(done.amount)!} /> : null}
            <Line label="Fee" value="Free" />
            <Line label="Balance now" last value={nairaText(readyWallet(query.data)?.totalNgn)} />
          </RCard>
        ) : null}
        {done.tx ? <RLink color={colors.orangeText} onPress={() => void Linking.openURL(done.tx!)} title="View on Stellar" /> : null}
        <RButton onPress={() => router.back()} title="Done" />
      </RScreen>
    );
  }

  if (prepared) {
    return (
      <RScreen contentStyle={styles.container} scroll>
        {header("Confirm", false)}
        <RCard style={styles.sendingCard} tone="ink">
          <RText color={colors.onInkMuted} variant="small">You&apos;re sending</RText>
          <RText adjustsFontSizeToFit numberOfLines={1} style={styles.big}>{`${coinAmount(prepared.amount ?? "0")} ${prepared.coin}`}</RText>
          {ngnOf(prepared.amount) ? <RText color={colors.onInkMuted} variant="small">{`≈ ${ngnOf(prepared.amount)}`}</RText> : null}
        </RCard>
        <RCard>
          <Line label="To" value={shortAddress(prepared.to ?? "", 6)} />
          <Line label="Network" value="Stellar" />
          <Line label="Fee" last value="Free" />
        </RCard>
        <RText color={colors.muted} style={styles.center} variant="small">Sent coins can&apos;t be brought back.</RText>
        {error ? <RText color={colors.danger} variant="small">{error}</RText> : null}
        <RButton loading={busy} onPress={() => void confirm()} title={`Confirm with ${unlockName()}`} />
        <RButton disabled={busy} onPress={() => setPrepared(null)} title="Cancel" variant="ghost" />
      </RScreen>
    );
  }

  return (
    <RScreen contentStyle={styles.container} scroll>
      {header("Send")}
      {!wallet ? <RText color={colors.muted}>Your wallet is not ready yet.</RText> : (
        <>
          <View accessibilityRole="tablist" style={styles.tabs}>
            {(["USDC", "XLM"] as const).map((c) => {
              const amountHere = wallet.coins.find((x) => x.coin === c)?.amount ?? "0";
              return (
                <Pressable accessibilityRole="tab" accessibilityState={{ selected: c === coin }} key={c} onPress={() => setCoin(c)} style={[styles.tab, c === coin ? styles.tabOn : null]}>
                  <RText color={c === coin ? colors.ink : colors.muted} variant="smallBold">{`${c} · ${coinAmount(amountHere)}`}</RText>
                </Pressable>
              );
            })}
          </View>
          <RInput
            autoCapitalize="characters"
            autoCorrect={false}
            label="To"
            onChangeText={setTo}
            placeholder="A Stellar address, G… or C…"
            value={to}
          />
          <RLink color={colors.orangeText} onPress={() => void Clipboard.getStringAsync().then((t) => setTo(t.trim()))} title="Paste" />
          <RInput
            hint={ngnOf(clean) ? `≈ ${ngnOf(clean)}` : `${coinAmount(have)} ${coin} in your wallet`}
            inputMode="decimal"
            keyboardType="decimal-pad"
            label={`Amount · ${coin}`}
            onChangeText={setAmount}
            placeholder="0"
            value={amount}
          />
          <RLink color={colors.orangeText} onPress={() => setAmount(have)} title="Max" />
          <RCard>
            <Line label="Fee" value="Free" />
            <Line label="Left today" last value={`${coinAmount(left)} of ${coinAmount(limit)} ${coin}`} />
          </RCard>
          {error ? <RText color={colors.danger} variant="small">{error}</RText> : null}
          <RButton disabled={!ready} loading={busy} onPress={() => void review()} title="Continue" />
        </>
      )}
    </RScreen>
  );
}

function Line({ label, value, last }: { label: string; value: string; last?: boolean }) {
  return (
    <View style={[styles.line, last ? null : styles.divider]}>
      <RText color={colors.muted} variant="small">{label}</RText>
      <RText style={styles.mono} variant="smallBold">{value}</RText>
    </View>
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
  line: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 9, gap: 12 },
  divider: { borderBottomWidth: 1, borderBottomColor: colors.line },
  mono: { fontVariant: ["tabular-nums"] },
  sendingCard: { padding: 20, borderRadius: 24, gap: 4, alignItems: "center" },
  big: { fontFamily: rider.fonts.display, fontSize: 40, lineHeight: 44, color: colors.orange, fontVariant: ["tabular-nums"] },
  doneCard: { alignItems: "center", gap: 10, paddingVertical: 24 },
});

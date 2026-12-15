import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from "react-native";

import { RBack, RButton, RCard, RLink, RScreen, RText, rider } from "@/components/rider/kit";
import { CoinDot, coinText, stellarColors, useStellarWallet } from "@/components/stellar-wallet-bits";
import { getAccessTokenWithRetry } from "@/lib/access-token";
import { ApiError, quoteStellarSwap, stellarSwap, type StellarCoin, type StellarSwapQuote } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { toUserMessage } from "@/lib/error-messages";
import { useStellarConfirm } from "@/lib/stellar-confirm";

const { colors } = rider;
const COINS: StellarCoin[] = ["USDC", "NGNC", "XLM"];
const next = (c: StellarCoin, not: StellarCoin) => {
  const order = COINS.filter((x) => x !== not);
  return order[(order.indexOf(c) + 1) % order.length]!;
};

/**
 * Swap between USDC, NGNC and XLM at Stellar's market price. The price is
 * asked for as the amount is typed (held 60 s); Stellar refuses a swap that
 * would give less than 1% under it. No Wheelers fee. Confirmed with the
 * passkey (or the PIN).
 */
export default function StellarSwapScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ from?: string }>();
  const { getAccessToken } = useAuth();
  const wallet = useStellarWallet();
  const confirm = useStellarConfirm();
  const [from, setFrom] = useState<StellarCoin>(params.from === "XLM" ? "XLM" : "USDC");
  const [to, setTo] = useState<StellarCoin>(params.from === "XLM" ? "USDC" : "NGNC");
  const [amount, setAmount] = useState("");
  const [quote, setQuote] = useState<StellarSwapQuote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const asked = useRef(0);
  // Bumped when a price ran out: asks for a new one.
  const [round, setRound] = useState(0);

  const balances = wallet.data?.account?.balances ?? [];
  const spendable = balances.find((b) => b.coin === from)?.spendable ?? "0";
  const limit = wallet.data?.limit ?? null;
  const clean = amount.replace(/,/g, "").trim();

  // The price for what is typed, a moment after typing stops.
  useEffect(() => {
    setQuote(null);
    setError(null);
    if (!(Number(clean) > 0)) return;
    const id = ++asked.current;
    const timer = setTimeout(() => {
      void (async () => {
        setQuoting(true);
        try {
          const accessToken = await getAccessTokenWithRetry(getAccessToken);
          if (!accessToken) throw new Error("Please sign in again.");
          const q = await quoteStellarSwap({ accessToken, from, to, amount: clean });
          if (id === asked.current) setQuote(q);
        } catch (e) {
          if (id === asked.current) setError(toUserMessage(e));
        } finally {
          if (id === asked.current) setQuoting(false);
        }
      })();
    }, 600);
    return () => clearTimeout(timer);
  }, [clean, from, getAccessToken, round, to]);

  const flip = () => {
    setFrom(to);
    setTo(from);
  };

  const run = async () => {
    if (!quote) return;
    setBusy(true);
    setError(null);
    try {
      let approval = await confirm.ask({ kind: "swap", quoteId: quote.quoteId });
      if (!approval) return;
      const accessToken = await getAccessTokenWithRetry(getAccessToken);
      if (!accessToken) throw new Error("Please sign in again.");
      for (;;) {
        try {
          const { move } = await stellarSwap({ accessToken, quoteId: quote.quoteId, approval });
          confirm.done();
          setDone(move.status === "CONFIRMED"
            ? `Swapped: +${coinText(move.toAmount ?? quote.destAmount, quote.to)} ${quote.to}`
            : "Your swap is on its way.");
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
      if (e instanceof ApiError && (e.code === "QUOTE_EXPIRED" || e.code === "PRICE_MOVED")) setRound((r) => r + 1);
    } finally {
      setBusy(false);
    }
  };

  return (
    <RScreen contentStyle={styles.container} scroll>
      <View style={styles.header}>
        <RBack />
        <RText accessibilityRole="header" style={styles.flex} variant="title">Swap</RText>
      </View>

      {done ? (
        <>
          <RCard style={styles.doneCard}>
            <Ionicons color={colors.green} name="checkmark-circle" size={36} />
            <RText style={styles.center} variant="heading">{done}</RText>
          </RCard>
          <RButton onPress={() => router.back()} title="Done" />
        </>
      ) : (
        <>
          <RCard>
            <RText color={colors.muted} variant="small">{`You give · ${coinText(spendable, from)} available`}</RText>
            <View style={styles.swapRow}>
              <TextInput
                accessibilityLabel="Amount to give"
                inputMode="decimal"
                keyboardType="decimal-pad"
                onChangeText={setAmount}
                placeholder="0"
                placeholderTextColor="#8C837A"
                style={styles.amountInput}
                value={amount}
              />
              <CoinPicker coin={from} onPress={() => setFrom(next(from, to))} />
            </View>
            <RLink color={colors.orangeText} onPress={() => setAmount(spendable)} title="Max" />
          </RCard>
          <Pressable accessibilityLabel="Swap the two coins" accessibilityRole="button" onPress={flip} style={styles.flip}>
            <Ionicons color={colors.cream} name="swap-vertical" size={18} />
          </Pressable>
          <RCard>
            <RText color={colors.muted} variant="small">You get about</RText>
            <View style={styles.swapRow}>
              <RText adjustsFontSizeToFit numberOfLines={1} style={styles.amountOut}>
                {quote ? coinText(quote.destAmount, to) : quoting ? "…" : "0"}
              </RText>
              <CoinPicker coin={to} onPress={() => setTo(next(to, from))} />
            </View>
          </RCard>

          {quoting && !quote ? <ActivityIndicator color={colors.orange} /> : null}
          {quote ? (
            <RCard>
              <Line label="Market rate" value={`1 ${from} = ${coinText(quote.rate, to)} ${to}`} />
              <Line label="At least" value={`${coinText(quote.destMin, to)} ${to}`} />
              <Line label="Wheelers fee" value="None" last />
            </RCard>
          ) : null}
          {limit ? <RText color={colors.muted} style={styles.center} variant="small">{`Left today: $${Math.floor(limit.leftUsd)} of $${limit.dailyUsd}`}</RText> : null}
          {error ? <RText color={colors.danger} variant="small">{error}</RText> : null}
          <RButton disabled={!quote} loading={busy} onPress={() => void run()} style={styles.crypto} title="Swap" />
        </>
      )}
      {confirm.sheet}
    </RScreen>
  );
}

function CoinPicker({ coin, onPress }: { coin: StellarCoin; onPress: () => void }) {
  return (
    <Pressable accessibilityHint="Changes the coin" accessibilityLabel={coin} accessibilityRole="button" onPress={onPress} style={styles.pill}>
      <CoinDot coin={coin} size={22} />
      <RText variant="bodyBold">{coin}</RText>
      <Ionicons color={colors.muted} name="chevron-down" size={14} />
    </Pressable>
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
  swapRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, marginVertical: 4 },
  amountInput: { flex: 1, minWidth: 0, fontFamily: rider.fonts.display, fontSize: 28, color: colors.ink, paddingVertical: 4, fontVariant: ["tabular-nums"] },
  amountOut: { flex: 1, minWidth: 0, fontFamily: rider.fonts.display, fontSize: 28, lineHeight: 34, color: colors.ink, fontVariant: ["tabular-nums"] },
  pill: { flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1.5, borderColor: colors.line, borderRadius: 999, paddingVertical: 5, paddingLeft: 5, paddingRight: 10, minHeight: 44 },
  flip: { alignSelf: "center", width: 40, height: 40, borderRadius: 20, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", marginVertical: -18, zIndex: 1 },
  line: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 9, gap: 12 },
  divider: { borderBottomWidth: 1, borderBottomColor: colors.line },
  mono: { fontVariant: ["tabular-nums"], flexShrink: 1, textAlign: "right" },
  crypto: { backgroundColor: stellarColors.crypto },
  doneCard: { alignItems: "center", gap: 8, paddingVertical: 24 },
});

import { Ionicons } from "@expo/vector-icons";
import { useRouter, type Href } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Linking, Pressable, StyleSheet, Switch, View } from "react-native";
import QRCodeStyled from "react-native-qrcode-styled";

import { RButton, RCard, RText, rider } from "@/components/rider/kit";
import { useCopy } from "@/components/stellar-bits";
import {
  AddressCard, CoinDot, COIN_LOOK, coinText, moveLine, moveStatus, nairaText, stellarColors, useStellarWallet,
} from "@/components/stellar-wallet-bits";
import { getAccessTokenWithRetry } from "@/lib/access-token";
import { openStellarWallet, setStellarTakeRides, type StellarCoin } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { patchCached } from "@/lib/cached-query";
import { toUserMessage } from "@/lib/error-messages";

const { colors } = rider;

/**
 * The Stellar wallet (mainnet): the person's own Stellar account. Until it is
 * open: "Open your Stellar wallet", then the address to send 3 XLM to. Open:
 * what it is worth, Deposit, Swap, Send, each coin, the history. A driver
 * also has "Take Stellar rides". The Stellar screen, and the Stellar tab of
 * the rider's Wallet.
 */
export function StellarWalletBody({ driver = false }: { driver?: boolean }) {
  const router = useRouter();
  const { getAccessToken } = useAuth();
  const wallet = useStellarWallet();
  const { copied, copy } = useCopy();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savingRides, setSavingRides] = useState(false);

  const data = wallet.data;
  const account = data?.account ?? null;
  const state = account?.state ?? null;
  const waiting = state === "waiting" || state === "short" || state === "opening";

  // Waiting for XLM to land: look again every 5 seconds while this screen is open.
  const refresh = wallet.refresh;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void refresh(), 5_000);
    return () => clearInterval(timer);
  }, [refresh, waiting]);

  const open = async () => {
    setOpening(true);
    setError(null);
    try {
      const accessToken = await getAccessTokenWithRetry(getAccessToken);
      if (!accessToken) throw new Error("Please sign in again.");
      const me = await openStellarWallet({ accessToken });
      patchCached("stellar-wallet.me", () => me);
    } catch (e) {
      setError(toUserMessage(e));
    } finally {
      setOpening(false);
    }
  };

  const toggleRides = async (on: boolean) => {
    setSavingRides(true);
    setError(null);
    try {
      const accessToken = await getAccessTokenWithRetry(getAccessToken);
      if (!accessToken) throw new Error("Please sign in again.");
      await setStellarTakeRides({ accessToken, on });
      patchCached("stellar-wallet.me", (d) => {
        const me = d as typeof data;
        return me?.account ? { ...me, account: { ...me.account, takeRides: on } } : me;
      });
    } catch (e) {
      setError(toUserMessage(e));
    } finally {
      setSavingRides(false);
    }
  };

  const coins = account?.balances ?? [];
  const amountOf = (coin: StellarCoin) => coins.find((b) => b.coin === coin)?.amount ?? "0";
  const xlmFree = Number(coins.find((b) => b.coin === "XLM")?.spendable ?? 0);
  const noStable = Number(amountOf("USDC")) === 0 && Number(amountOf("NGNC")) === 0;

  return (
    <View style={styles.body}>
      {wallet.loading && !data ? <ActivityIndicator color={colors.orange} style={styles.loading} /> : null}
      {data && !data.enabled ? <RText color={colors.muted}>The Stellar wallet is not on for you yet.</RText> : null}
      {error ? <RText color={colors.danger} variant="small">{error}</RText> : null}

      {data?.enabled && !account ? (
        <>
          <View style={styles.hero}>
            <View style={styles.coinsRow}>{(["USDC", "NGNC", "XLM"] as const).map((c) => <CoinDot coin={c} key={c} />)}</View>
            <RText style={styles.center} variant="heading">Open your Stellar wallet</RText>
            <RText color={colors.muted} style={styles.center} variant="small">
              Your own Stellar account for USDC and NGNC. Swap them and pay rides, with your passkey confirming each move.
            </RText>
          </View>
          <RCard style={styles.lines}>
            <Line label="Network" value="Stellar mainnet" />
            <Line label="To open" value={`Send ${data.openWithXlm ?? 3} XLM`} />
            <Line label="Deposits" value="Free" last />
          </RCard>
          <RButton loading={opening} onPress={() => void open()} style={styles.crypto} title="Get my Stellar address" />
        </>
      ) : null}

      {account && waiting ? (
        <>
          <RText style={styles.center} variant="heading">
            {state === "opening" ? "Setting up USDC and NGNC…" : state === "short" ? `Send ${account.needXlm} more XLM` : `Send ${data?.openWithXlm ?? 3} XLM to open it`}
          </RText>
          {state !== "opening" ? (
            <RText color={colors.muted} style={styles.center} variant="small">
              From an exchange or another Stellar wallet. Stellar keeps 2 XLM as the account&apos;s reserve; the rest pays its fees.
            </RText>
          ) : null}
          <View style={styles.qrBox}>
            <QRCodeStyled color={colors.ink} data={account.publicKey} padding={10} pieceSize={5} />
          </View>
          <AddressCard address={account.publicKey} copied={copied === "address"} onCopy={() => void copy(account.publicKey, "address")} />
          <RCard>
            <RText color={colors.muted} style={styles.center} variant="small">
              {state === "opening" ? "Your XLM is here. This takes a few seconds." : "Waiting for your first XLM…"}
            </RText>
          </RCard>
          <RButton onPress={() => router.push("/stellar-wallet/buy" as Href)} title="Where to buy XLM ›" variant="ghost" />
        </>
      ) : null}

      {account && state === "open" ? (
        <>
          <RCard style={styles.balance} tone="ink">
            <RText color={colors.onInkMuted} variant="small">Worth</RText>
            <RText adjustsFontSizeToFit numberOfLines={1} style={styles.worth}>{nairaText(account.worthNgn)}</RText>
            <RText color={colors.onInkMuted} numberOfLines={2} variant="small">
              {(["USDC", "NGNC", "XLM"] as const).map((c) => `${coinText(amountOf(c), c)} ${c}`).join(" · ")}
            </RText>
          </RCard>

          <View style={styles.actions}>
            <Action icon="arrow-down" label="Deposit" onPress={() => router.push("/stellar-wallet/deposit" as Href)} />
            <Action icon="swap-horizontal" label="Swap" onPress={() => router.push("/stellar-wallet/swap" as Href)} />
            <Action icon="arrow-up" label="Send" onPress={() => router.push("/stellar-wallet/send" as Href)} />
          </View>

          {noStable && xlmFree > 0 ? (
            <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: "/stellar-wallet/buy", params: { want: "coins" } } as never)}>
              <RCard style={[styles.rowCard, styles.cryptoCard]}>
                <Ionicons color={stellarColors.crypto} name="swap-horizontal" size={20} />
                <View style={styles.flex}>
                  <RText variant="bodyBold">Add USDC or NGNC</RText>
                  <RText color={colors.muted} variant="small">{`${coinText(xlmFree, "XLM")} XLM free to swap`}</RText>
                </View>
                <Ionicons color={colors.muted} name="chevron-forward" size={18} />
              </RCard>
            </Pressable>
          ) : null}

          {driver ? (
            <RCard style={styles.rowCard}>
              <View style={styles.flex}>
                <RText variant="bodyBold">Take Stellar rides</RText>
                <RText color={colors.muted} variant="small">Riders can pay you in USDC or NGNC</RText>
              </View>
              <Switch
                accessibilityLabel="Take Stellar rides"
                disabled={savingRides}
                onValueChange={(on) => void toggleRides(on)}
                thumbColor="#FFFFFF"
                trackColor={{ true: colors.green, false: colors.line }}
                value={account.takeRides}
              />
            </RCard>
          ) : null}

          <RCard>
            {coins.map((b, i) => (
              <View key={b.coin} style={[styles.coinRow, i < coins.length - 1 ? styles.divider : null]}>
                <CoinDot coin={b.coin} />
                <View style={styles.flex}>
                  <RText variant="bodyBold">{b.coin}</RText>
                  <RText color={colors.muted} variant="small">{COIN_LOOK[b.coin].name}</RText>
                </View>
                <View style={styles.right}>
                  <RText style={styles.mono} variant="bodyBold">{coinText(b.amount, b.coin)}</RText>
                  <RText color={colors.muted} variant="small">{nairaText(b.ngn)}</RText>
                </View>
              </View>
            ))}
          </RCard>

          <AddressCard address={account.publicKey} copied={copied === "address"} explorerUrl={account.explorerUrl} onCopy={() => void copy(account.publicKey, "address")} />

          {data?.limit ? (
            <RText color={colors.muted} style={styles.center} variant="small">
              {`Left today: $${Math.floor(data.limit.leftUsd)} of $${data.limit.dailyUsd}`}
            </RText>
          ) : null}

          <RCard>
            <RText variant="bodyBold">{driver ? "Activity" : "History"}</RText>
            {(data?.history ?? []).length === 0 ? <RText color={colors.muted} variant="small">Nothing yet.</RText> : null}
            {(data?.history ?? []).map((m, i, all) => {
              const line = moveLine(m);
              const status = moveStatus(m);
              return (
                <Pressable
                  accessibilityRole={m.explorerUrl ? "link" : undefined}
                  disabled={!m.explorerUrl}
                  key={m.id}
                  onPress={() => m.explorerUrl && void Linking.openURL(m.explorerUrl)}
                  style={[styles.moveRow, i < all.length - 1 ? styles.divider : null]}>
                  <View style={[styles.moveIcon, line.incoming ? styles.iconIn : styles.iconOut]}>
                    <Ionicons color={line.incoming ? colors.green : colors.ink} name={line.icon} size={16} />
                  </View>
                  <View style={styles.flex}>
                    <RText numberOfLines={1} variant="bodyBold">{line.title}</RText>
                    <RText color={m.status === "FAILED" ? colors.danger : colors.muted} numberOfLines={1} variant="small">
                      {status ?? new Date(m.createdAt).toLocaleDateString("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                    </RText>
                  </View>
                  <RText color={m.status === "FAILED" ? colors.muted : line.incoming ? colors.green : colors.ink} style={styles.mono} variant="smallBold">
                    {line.amount}
                  </RText>
                </Pressable>
              );
            })}
          </RCard>
        </>
      ) : null}
    </View>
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

function Action({ icon, label, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityLabel={label} accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.action, pressed ? styles.pressed : null]}>
      <Ionicons color={colors.ink} name={icon} size={20} />
      <RText variant="smallBold">{label}</RText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { gap: 14, paddingTop: 12, paddingBottom: 32 },
  body: { gap: 14 },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  flex: { flex: 1, minWidth: 0 },
  loading: { marginTop: 32 },
  center: { textAlign: "center" },
  hero: { gap: 8, padding: 18, borderRadius: 20, borderWidth: 1.5, borderColor: stellarColors.crypto, backgroundColor: stellarColors.cryptoSoft },
  coinsRow: { flexDirection: "row", justifyContent: "center", gap: 6 },
  lines: { paddingVertical: 4 },
  line: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 10, gap: 12 },
  divider: { borderBottomWidth: 1, borderBottomColor: colors.line },
  crypto: { backgroundColor: stellarColors.crypto },
  qrBox: { alignSelf: "center", backgroundColor: colors.card, borderRadius: 16, padding: 6, borderWidth: 1, borderColor: colors.line },
  balance: { padding: 20, borderRadius: 22, gap: 4 },
  worth: { fontFamily: rider.fonts.display, fontSize: 40, lineHeight: 44, color: colors.orange, fontVariant: ["tabular-nums"] },
  actions: { flexDirection: "row", gap: 10 },
  action: { flex: 1, alignItems: "center", gap: 4, paddingVertical: 12, borderRadius: 14, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.card },
  pressed: { opacity: 0.72 },
  rowCard: { flexDirection: "row", alignItems: "center", gap: 12 },
  cryptoCard: { borderColor: stellarColors.crypto, backgroundColor: stellarColors.cryptoSoft },
  coinRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10 },
  right: { alignItems: "flex-end", flexShrink: 0 },
  mono: { fontVariant: ["tabular-nums"] },
  moveRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 9 },
  moveIcon: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  iconIn: { backgroundColor: colors.greenSoft },
  iconOut: { backgroundColor: "#F5F2ED" },
});

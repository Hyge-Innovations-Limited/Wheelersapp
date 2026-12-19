import { Ionicons } from "@expo/vector-icons";
import { useRouter, type Href } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Linking, Pressable, StyleSheet, View } from "react-native";

import { RButton, RCard, RLink, RPill, RText, rider } from "@/components/rider/kit";
import { CoinDot, nairaText, shortAddress } from "@/components/stellar-wallet-bits";
import { getAccessTokenWithRetry } from "@/lib/access-token";
import type { CryptoMove, CryptoWalletMe } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { coinAmount, createWallet, inHours, PasskeyCancelled, rateTime, readyWallet, unlockName, useCryptoWallet, useUsdcRate } from "@/lib/crypto-wallet";
import { toUserMessage } from "@/lib/error-messages";

const { colors } = rider;

const COIN_NAME = { USDC: "Dollar coin", XLM: "Stellar" } as const;

/**
 * The Crypto tab of the rider's Wallet. First time: "Create with Face ID".
 * Then: the balance as one naira figure, Receive and Send, each coin, the
 * phones that can sign, a waiting update, and the history.
 */
export function CryptoWalletBody() {
  const router = useRouter();
  const { getAccessToken } = useAuth();
  const query = useCryptoWallet();
  const me = query.data;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [triedOnce, setTriedOnce] = useState(false);
  const rate = useUsdcRate();

  const status = me?.enabled ? (me.wallet?.status ?? null) : null;
  const wallet = readyWallet(me);

  // Being made (about 5 seconds): look again every 3 seconds while this is open.
  const refresh = query.refresh;
  useEffect(() => {
    if (status !== "CREATING") return;
    const timer = setInterval(() => void refresh(), 3_000);
    return () => clearInterval(timer);
  }, [refresh, status]);

  const create = async (fresh: boolean) => {
    if (!me) return;
    setBusy(true);
    setError(null);
    try {
      const accessToken = await getAccessTokenWithRetry(getAccessToken);
      if (!accessToken) throw new Error("Please sign in again.");
      await createWallet(accessToken, me as CryptoWalletMe, fresh);
    } catch (e) {
      setTriedOnce(true);
      if (!(e instanceof PasskeyCancelled)) setError(toUserMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (query.loading && !me) return <ActivityIndicator color={colors.orange} style={styles.loading} />;
  if (!me?.enabled) return null;

  if (!me.wallet || status === "FAILED") {
    return (
      <View style={styles.body}>
        <RCard style={styles.hero} tone="ink">
          <View style={styles.coinsRow}>
            <CoinDot coin="USDC" size={36} />
            <CoinDot coin="XLM" size={36} />
          </View>
          <RText color={colors.cream} variant="heading">Your crypto wallet</RText>
          <RText color={colors.onInkMuted} variant="small">{`Only your ${unlockName()} can move these coins. Wheelers can't.`}</RText>
          <RButton
            loading={busy}
            onPress={() => void create(false)}
            title={status === "FAILED" ? "Try again" : `Create with ${unlockName()}`}
          />
          {triedOnce && me.passkeys.length > 0 ? (
            <RLink color={colors.onInkSoft} onPress={() => void create(true)} title="Use a new passkey on this phone" />
          ) : null}
        </RCard>
        {status === "FAILED" ? <RText color={colors.danger} variant="small">Your wallet could not be made just now.</RText> : null}
        {error ? <RText color={colors.danger} variant="small">{error}</RText> : null}
        <RText color={colors.muted} variant="small">Lose every phone and your Apple or Google account, and these coins are gone.</RText>
        <RCard>
          <RText variant="label">YOU CAN HOLD</RText>
          {(["USDC", "XLM"] as const).map((c, i) => (
            <View key={c} style={[styles.coinRow, i === 0 ? styles.divider : null]}>
              <CoinDot coin={c} />
              <View style={styles.flex}>
                <RText variant="bodyBold">{c}</RText>
                <RText color={colors.muted} variant="small">{COIN_NAME[c]}</RText>
              </View>
            </View>
          ))}
        </RCard>
      </View>
    );
  }

  if (!wallet) {
    return (
      <RCard style={styles.making}>
        <ActivityIndicator color={colors.orange} />
        <RText variant="bodyBold">Making your wallet…</RText>
        <RText color={colors.muted} variant="small">A few seconds. Wheelers pays the fee.</RText>
      </RCard>
    );
  }

  const signing = wallet.phones.filter((p) => p.status !== "ADDING").length;
  const waitingPhone = wallet.phones.find((p) => p.status === "ADDING");

  return (
    <View style={styles.body}>
      <RCard style={styles.balance} tone="ink">
        <View style={styles.balanceHead}>
          <RText color={colors.onInkMuted} variant="small">Balance</RText>
          {me.network === "testnet" ? <RPill label="Testnet" tone="soft" /> : null}
        </View>
        <RText adjustsFontSizeToFit numberOfLines={1} style={styles.worth}>{nairaText(wallet.totalNgn)}</RText>
        <View style={styles.actions}>
          <RButton onPress={() => router.push("/crypto-wallet/receive" as Href)} size="md" style={styles.flex} title="Receive" />
          <RButton onPress={() => router.push("/crypto-wallet/send" as Href)} size="md" style={styles.flex} title="Send" variant="onInk" />
        </View>
      </RCard>

      <RCard>
        {wallet.coins.map((c, i) => (
          <View key={c.coin} style={[styles.coinRow, i < wallet.coins.length - 1 ? styles.divider : null]}>
            <CoinDot coin={c.coin} />
            <View style={styles.flex}>
              <RText variant="bodyBold">{c.coin}</RText>
              <RText color={colors.muted} variant="small">{COIN_NAME[c.coin]}</RText>
            </View>
            <View style={styles.right}>
              <RText style={styles.mono} variant="bodyBold">{coinAmount(c.amount)}</RText>
              <RText color={colors.muted} variant="small">{nairaText(c.ngn)}</RText>
            </View>
          </View>
        ))}
      </RCard>

      {wallet.update.pending ? (
        <Row icon="sync" onPress={() => router.push("/crypto-wallet/update" as Href)} sub={`Updates ${inHours(wallet.update.pending.readyAt)}. Same address, same coins`} title="Wallet update approved" />
      ) : wallet.update.available ? (
        <Row icon="sparkles-outline" onPress={() => router.push("/crypto-wallet/update" as Href)} strong sub="Same address, same coins" title="Wallet update ready" />
      ) : null}

      {rate ? (
        <RCard style={styles.rateCard}>
          <View style={styles.flex}>
            <RText variant="bodyBold">Rides in USDC</RText>
            <RText color={colors.muted} variant="small">{`${rate.feePercent}% fee · next rate ${rateTime(rate.nextAt)}`}</RText>
          </View>
          <RText style={styles.mono} variant="bodyBold">{`₦${rate.ngnPerUsd.toLocaleString("en-NG", { maximumFractionDigits: 2 })} / $1`}</RText>
        </RCard>
      ) : null}

      <Row
        icon="phone-portrait-outline"
        onPress={() => router.push("/crypto-wallet/phones" as Href)}
        sub={waitingPhone ? `A new phone can sign ${inHours(waitingPhone.readyAt)}` : undefined}
        title="Phones that can sign"
        value={String(signing)}
      />

      <RCard>
        <RText variant="label">RECENT</RText>
        {wallet.history.length === 0 ? <RText color={colors.muted} variant="small">Nothing yet.</RText> : null}
        {wallet.history.map((m, i, all) => (
          <HistoryRow key={m.id} last={i === all.length - 1} move={m} />
        ))}
      </RCard>

      <RLink color={colors.muted} onPress={() => void Linking.openURL(wallet.explorer)} title={`${shortAddress(wallet.address, 6)} · View on stellar.expert`} />
    </View>
  );
}

function Row({ icon, title, sub, value, strong, onPress }: { icon: keyof typeof Ionicons.glyphMap; title: string; sub?: string; value?: string; strong?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityLabel={title} accessibilityRole="button" onPress={onPress} style={({ pressed }) => (pressed ? styles.pressed : null)}>
      <RCard style={[styles.rowCard, strong ? styles.strong : null]}>
        <Ionicons color={strong ? colors.orangeText : colors.ink} name={icon} size={20} />
        <View style={styles.flex}>
          <RText variant="bodyBold">{title}</RText>
          {sub ? <RText color={colors.muted} variant="small">{sub}</RText> : null}
        </View>
        {value ? <RText variant="bodyBold">{value}</RText> : null}
        <Ionicons color={colors.muted} name="chevron-forward" size={18} />
      </RCard>
    </Pressable>
  );
}

function historyLine(m: CryptoMove): { title: string; sub: string | null; amount: string | null; icon: keyof typeof Ionicons.glyphMap } {
  switch (m.kind) {
    case "create": return { title: "Wallet made", sub: "Fee paid by Wheelers", amount: null, icon: "wallet-outline" };
    case "send": return { title: m.to ? `Sent to ${shortAddress(m.to)}` : "Sent", sub: null, amount: m.amount && m.coin ? `−${coinAmount(m.amount)} ${m.coin}` : null, icon: "arrow-up" };
    case "add-phone": return { title: "Phone added", sub: "Can sign 24 hours later", amount: null, icon: "phone-portrait-outline" };
    case "remove-phone": return { title: "Phone removal started", sub: "Stops 24 hours later", amount: null, icon: "phone-portrait-outline" };
    case "upgrade": return { title: "Update approved", sub: "Takes effect 48 hours later", amount: null, icon: "sync" };
    case "apply-upgrade": return { title: "Wallet updated", sub: null, amount: null, icon: "sync" };
    default: return { title: "Wallet change", sub: null, amount: null, icon: "ellipse-outline" };
  }
}

function HistoryRow({ move, last }: { move: CryptoMove; last: boolean }) {
  const line = historyLine(move);
  const when = new Date(move.at).toLocaleDateString("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const status = move.status === "SUBMITTED" ? "On its way" : move.status === "FAILED" ? "Did not go through. Nothing moved." : null;
  return (
    <Pressable
      accessibilityRole={move.tx ? "link" : undefined}
      disabled={!move.tx}
      onPress={() => move.tx && void Linking.openURL(move.tx)}
      style={[styles.moveRow, last ? null : styles.divider]}>
      <View style={styles.moveIcon}>
        <Ionicons color={colors.ink} name={line.icon} size={16} />
      </View>
      <View style={styles.flex}>
        <RText numberOfLines={1} variant="bodyBold">{line.title}</RText>
        <RText color={move.status === "FAILED" ? colors.danger : colors.muted} numberOfLines={1} variant="small">
          {status ?? (line.sub ? `${when} · ${line.sub}` : when)}
        </RText>
      </View>
      {line.amount ? <RText style={styles.mono} variant="smallBold">{line.amount}</RText> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  body: { gap: 14 },
  loading: { marginTop: 32 },
  flex: { flex: 1, minWidth: 0 },
  hero: { padding: 20, borderRadius: 24, gap: 10 },
  coinsRow: { flexDirection: "row", gap: 6 },
  making: { alignItems: "center", gap: 8, paddingVertical: 28 },
  balance: { padding: 20, borderRadius: 24, gap: 6 },
  balanceHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  worth: { fontFamily: rider.fonts.display, fontSize: 44, lineHeight: 47, letterSpacing: -1.5, color: colors.orange, fontVariant: ["tabular-nums"] },
  actions: { flexDirection: "row", gap: 10, marginTop: 10 },
  coinRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10 },
  divider: { borderBottomWidth: 1, borderBottomColor: colors.line },
  right: { alignItems: "flex-end", flexShrink: 0 },
  mono: { fontVariant: ["tabular-nums"] },
  rowCard: { flexDirection: "row", alignItems: "center", gap: 12 },
  rateCard: { flexDirection: "row", alignItems: "center", gap: 12 },
  strong: { borderColor: colors.orange, backgroundColor: colors.orangeSoft },
  pressed: { opacity: 0.72 },
  moveRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 9 },
  moveIcon: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: colors.tint },
});

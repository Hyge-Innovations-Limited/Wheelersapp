import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Linking, Pressable, StyleSheet, View } from "react-native";

import { ChainDot, OwnCoinDot, usePhoneWords } from "@/components/own-wallet-bits";
import { RButton, RCard, RPill, RText, rider } from "@/components/rider/kit";
import { nairaText, shortAddress } from "@/components/stellar-wallet-bits";
import type { OwnChainRow, OwnSend } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { rateTime, useUsdcRate } from "@/lib/crypto-wallet";
import { toUserMessage } from "@/lib/error-messages";
import { CHAIN_NAME, coinText, DECIMALS, dollars } from "@/lib/own-wallet/amounts";
import { WalletLocked } from "@/lib/own-wallet/vault";
import { enableStellarUsdc, signedIn, useOwnWallet } from "@/lib/own-wallet/wallet";

const { colors } = rider;

/**
 * The Crypto tab of the rider's Wallet (own keys, 19 Dec 2026). First time:
 * Create or Import. Then: one naira figure, Receive and Send, the coins on
 * Stellar, Solana and Base, the $3 first deposit, and the history. The words
 * stay on this phone; the rider's own coins pay network fees.
 */
export function CryptoWalletBody() {
  const router = useRouter();
  const { getAccessToken } = useAuth();
  const query = useOwnWallet();
  const me = query.data;
  const { phone, reloadPhone } = usePhoneWords();
  const rate = useUsdcRate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Back from creating, importing or sending: read both again.
  const refresh = query.refresh;
  useFocusEffect(
    useCallback(() => {
      void reloadPhone();
      void refresh();
    }, [refresh, reloadPhone]),
  );

  if (query.loading && !me) return <ActivityIndicator color={colors.orange} style={styles.loading} />;
  if (!me?.enabled) return null;
  const wallet = me.wallet;

  if (!wallet) {
    return (
      <View style={styles.body}>
        <RCard style={styles.hero} tone="ink">
          <View style={styles.coinsRow}>
            {(["USDC", "XLM", "SOL", "ETH"] as const).map((c) => <OwnCoinDot coin={c} key={c} size={34} />)}
          </View>
          <RText color={colors.cream} variant="heading">Your crypto wallet</RText>
          <RText color={colors.onInkMuted} variant="small">Only you hold the keys. Wheelers can&apos;t move your coins.</RText>
          {phone?.words ? (
            <RButton onPress={() => router.push("/crypto-wallet/create?finish=1" as Href)} title="Finish setting up" />
          ) : (
            <>
              <RButton onPress={() => router.push("/crypto-wallet/create" as Href)} title="Create wallet" />
              <RButton onPress={() => router.push("/crypto-wallet/import" as Href)} title="I have 12 words" variant="onInk" />
            </>
          )}
        </RCard>
        <RText color={colors.muted} variant="small">Lose this phone and your 12 words, and these coins are gone.</RText>
      </View>
    );
  }

  const canSend = wallet.started && Boolean(phone?.words) && Boolean(phone?.backedUp);
  const stellar = wallet.chains.find((c) => c.chain === "stellar");
  const needsUsdc = stellar?.exists === true && stellar.usdcReady === false;

  const switchOnUsdc = async () => {
    setBusy(true);
    setError(null);
    try {
      const { accessToken, userId } = await signedIn(getAccessToken);
      const move = await enableStellarUsdc(accessToken, userId, me.network);
      if (move.status === "FAILED") setError("USDC could not be switched on. Try again.");
      void refresh();
    } catch (e) {
      if (!(e instanceof WalletLocked && e.reason === "cancelled")) setError(toUserMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.body}>
      <RCard style={styles.balance} tone="ink">
        <View style={styles.balanceHead}>
          <RText color={colors.onInkMuted} variant="small">Balance</RText>
          {me.network === "test" ? <RPill label="Testnet" tone="soft" /> : null}
        </View>
        <RText adjustsFontSizeToFit numberOfLines={1} style={styles.worth}>{nairaText(wallet.totalNgn)}</RText>
        <View style={styles.actions}>
          <RButton onPress={() => router.push("/crypto-wallet/receive" as Href)} size="md" style={styles.flex} title="Receive" />
          <RButton disabled={!canSend} onPress={() => router.push("/crypto-wallet/send" as Href)} size="md" style={styles.flex} title="Send" variant="onInk" />
        </View>
      </RCard>

      {!wallet.started ? (
        <RCard style={styles.notice}>
          <Ionicons color={colors.orangeText} name="arrow-down-circle-outline" size={22} />
          <View style={styles.flex}>
            <RText variant="bodyBold">{`First deposit: at least ${dollars(me.minFirstDepositUsd)}`}</RText>
            <RText color={colors.muted} variant="small">
              {wallet.addMoreUsd != null && wallet.addMoreUsd < me.minFirstDepositUsd ? `Add ${dollars(wallet.addMoreUsd)} more to start.` : "It pays your network fees."}
            </RText>
          </View>
        </RCard>
      ) : null}

      {phone && !phone.words ? (
        <Row icon="key-outline" onPress={() => router.push("/crypto-wallet/import" as Href)} strong sub="To send from this phone" title="Enter your 12 words" />
      ) : phone && !phone.backedUp ? (
        <Row icon="create-outline" onPress={() => router.push("/crypto-wallet/create?check=1" as Href)} strong sub="Sending opens after this" title="Write down your 12 words" />
      ) : null}

      {needsUsdc ? (
        <RCard style={styles.notice}>
          <OwnCoinDot chain="stellar" coin="USDC" />
          <View style={styles.flex}>
            <RText variant="bodyBold">Switch on USDC on Stellar</RText>
            <RText color={colors.muted} variant="small">Keeps 0.5 XLM aside while it&apos;s on.</RText>
          </View>
          <RButton disabled={!phone?.words} loading={busy} onPress={() => void switchOnUsdc()} size="md" title="Switch on" />
        </RCard>
      ) : null}
      {error ? <RText color={colors.danger} variant="small">{error}</RText> : null}

      {wallet.chains.map((c) => <ChainCard chain={c} key={c.chain} />)}

      {rate ? (
        <RCard style={styles.rateCard}>
          <View style={styles.flex}>
            <RText variant="bodyBold">Rides in USDC</RText>
            <RText color={colors.muted} variant="small">{`${rate.feePercent}% fee · next rate ${rateTime(rate.nextAt)}`}</RText>
          </View>
          <RText style={styles.mono} variant="bodyBold">{`₦${rate.ngnPerUsd.toLocaleString("en-NG", { maximumFractionDigits: 2 })} / $1`}</RText>
        </RCard>
      ) : null}

      {phone?.words ? <Row icon="settings-outline" onPress={() => router.push("/crypto-wallet/settings" as Href)} title="Wallet settings" /> : null}

      <RCard>
        <RText variant="label">RECENT</RText>
        {wallet.history.length === 0 ? <RText color={colors.muted} variant="small">Nothing yet.</RText> : null}
        {wallet.history.map((m, i, all) => <HistoryRow key={m.id} last={i === all.length - 1} move={m} />)}
      </RCard>
    </View>
  );
}

function ChainCard({ chain }: { chain: OwnChainRow }) {
  return (
    <RCard>
      <View style={styles.chainHead}>
        <ChainDot chain={chain.chain} />
        <RText style={styles.flex} variant="bodyBold">{CHAIN_NAME[chain.chain]}</RText>
        <RText color={colors.muted} variant="small">{chain.read ? shortAddress(chain.address, 4) : "Not read just now"}</RText>
      </View>
      {chain.coins.map((c, i) => (
        <View key={c.coin} style={[styles.coinRow, i === 0 ? styles.dividerTop : null]}>
          <OwnCoinDot chain={chain.chain} coin={c.coin} />
          <RText style={styles.flex} variant="bodyBold">{c.coin}</RText>
          <View style={styles.right}>
            <RText style={styles.mono} variant="bodyBold">{coinText(c.units, c.decimals)}</RText>
            <RText color={colors.muted} variant="small">{nairaText(c.ngn)}</RText>
          </View>
        </View>
      ))}
    </RCard>
  );
}

function Row({ icon, title, sub, strong, onPress }: { icon: keyof typeof Ionicons.glyphMap; title: string; sub?: string; strong?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityLabel={title} accessibilityRole="button" onPress={onPress} style={({ pressed }) => (pressed ? styles.pressed : null)}>
      <RCard style={[styles.rowCard, strong ? styles.strong : null]}>
        <Ionicons color={strong ? colors.orangeText : colors.ink} name={icon} size={20} />
        <View style={styles.flex}>
          <RText variant="bodyBold">{title}</RText>
          {sub ? <RText color={colors.muted} variant="small">{sub}</RText> : null}
        </View>
        <Ionicons color={colors.muted} name="chevron-forward" size={18} />
      </RCard>
    </Pressable>
  );
}

function HistoryRow({ move, last }: { move: OwnSend; last: boolean }) {
  const when = new Date(move.at).toLocaleDateString("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const usdcOn = move.kind === "enable-usdc";
  const status = move.status === "SUBMITTED" ? "On its way" : move.status === "FAILED" ? "Did not go through" : null;
  const decimals = DECIMALS[move.chain]?.[move.coin] ?? 6;
  return (
    <Pressable
      accessibilityRole={move.link ? "link" : undefined}
      disabled={!move.link}
      onPress={() => move.link && void Linking.openURL(move.link)}
      style={[styles.moveRow, last ? null : styles.divider]}>
      <View style={styles.moveIcon}>
        <Ionicons color={colors.ink} name={usdcOn ? "toggle-outline" : "arrow-up"} size={16} />
      </View>
      <View style={styles.flex}>
        <RText numberOfLines={1} variant="bodyBold">{usdcOn ? "USDC switched on" : `Sent to ${shortAddress(move.to)}`}</RText>
        <RText color={move.status === "FAILED" ? colors.danger : colors.muted} numberOfLines={1} variant="small">
          {status ?? `${when} · ${CHAIN_NAME[move.chain]}`}
        </RText>
      </View>
      {usdcOn ? null : <RText style={styles.mono} variant="smallBold">{`−${coinText(move.units, decimals)} ${move.coin}`}</RText>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  body: { gap: 14 },
  loading: { marginTop: 32 },
  flex: { flex: 1, minWidth: 0 },
  hero: { padding: 20, borderRadius: 24, gap: 10 },
  coinsRow: { flexDirection: "row", gap: 6 },
  balance: { padding: 20, borderRadius: 24, gap: 6 },
  balanceHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  worth: { fontFamily: rider.fonts.display, fontSize: 44, lineHeight: 47, letterSpacing: -1.5, color: colors.orange, fontVariant: ["tabular-nums"] },
  actions: { flexDirection: "row", gap: 10, marginTop: 10 },
  notice: { flexDirection: "row", alignItems: "center", gap: 12 },
  chainHead: { flexDirection: "row", alignItems: "center", gap: 10, paddingBottom: 6 },
  coinRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10 },
  dividerTop: { borderTopWidth: 1, borderTopColor: colors.line },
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

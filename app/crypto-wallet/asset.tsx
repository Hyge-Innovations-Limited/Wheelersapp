import { useLocalSearchParams, useRouter, type Href } from "expo-router";
import { StyleSheet, View } from "react-native";

import { ActionCircle, ChainDot, MoveRow, OwnCoinDot, UsdcStack, usePhoneWords } from "@/components/own-wallet-bits";
import { RBack, RCard, RScreen, RText, rider } from "@/components/rider/kit";
import { nairaText } from "@/components/stellar-wallet-bits";
import { CHAIN_NAME, type Chain, type Coin } from "@/lib/own-wallet/amounts";
import { amountFor, assetsOf, COIN_NAME, HOME, movesFor, ngnPerCoin } from "@/lib/own-wallet/assets";
import { useOwnWallet } from "@/lib/own-wallet/wallet";
import { useCashout } from "@/lib/cashout";

const { colors } = rider;
const COINS: Coin[] = ["USDC", "XLM", "SOL", "ETH"];
const CHAINS: Chain[] = ["stellar", "solana", "base"];

/**
 * One coin (MetaMask's asset page, Timi 19 Dec 2026): how much, its naira,
 * Send / Receive / Swap already set to this coin, where it sits (USDC: each
 * network), and its own activity.
 */
export default function CryptoAssetScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ coin?: string; chain?: string }>();
  const coin = (COINS.includes(params.coin as Coin) ? params.coin : "USDC") as Coin;
  const only = CHAINS.includes(params.chain as Chain) ? (params.chain as Chain) : undefined;
  const me = useOwnWallet().data;
  const wallet = me?.enabled ? me.wallet : null;
  const { phone } = usePhoneWords();
  const asset = wallet ? assetsOf(wallet.chains, only ?? "all").find((a) => a.coin === coin) : undefined;
  const canSend = Boolean(wallet?.started && phone?.words && phone?.backedUp);
  const canCash = Boolean(phone?.words && phone?.backedUp);
  // Where Send / Swap start: the network asked for, this coin's own, or (USDC) the network holding the most.
  const main: Chain =
    only ?? (coin === "USDC" ? ([...(asset?.holdings ?? [])].sort((a, b) => (b.ngn ?? 0) - (a.ngn ?? 0))[0]?.chain ?? "base") : HOME[coin]);
  const perCoin = wallet ? ngnPerCoin(wallet.chains, coin) : null;
  const moves = wallet ? movesFor(wallet.history, coin, only) : [];
  const go = (path: string) => router.push(path as Href);
  // Crypto → naira (1 Jan 2027): Stellar USDC and XLM only.
  const cash = useCashout().data;
  const cashOn = cash?.enabled === true && (coin === "USDC" || coin === "XLM") && (only === undefined || only === "stellar");
  const swapToNaira = cashOn && cash?.enabled === true && Boolean(cash.wallet) && main === "stellar";

  return (
    <RScreen contentStyle={styles.container} scroll>
      <View style={styles.header}>
        <RBack />
        <RText accessibilityRole="header" numberOfLines={1} style={styles.flex} variant="title">{COIN_NAME[coin]}</RText>
      </View>

      {!wallet || !asset ? <RText color={colors.muted}>Your wallet is not ready yet.</RText> : (
        <>
          <View style={styles.hero}>
            {coin === "USDC" && !only ? <UsdcStack size={56} /> : <OwnCoinDot chain={coin === "USDC" ? only : undefined} coin={coin} size={56} />}
            <RText adjustsFontSizeToFit numberOfLines={1} style={styles.amount}>{`${asset.amount ?? "—"} ${coin}`}</RText>
            <RText color={colors.muted} variant="bodyBold">{nairaText(asset.ngn)}</RText>
            {perCoin ? <RText color={colors.muted} variant="small">{`1 ${coin} ≈ ${nairaText(perCoin)}`}</RText> : null}
          </View>

          <View style={styles.actions}>
            <ActionCircle disabled={!canSend} icon="arrow-up" label="Send" onPress={() => go(`/crypto-wallet/send?coin=${coin}&chain=${main}`)} />
            <ActionCircle icon="arrow-down" label="Receive" onPress={() => go(coin === "USDC" && !only ? "/crypto-wallet/receive" : `/crypto-wallet/receive?chain=${main}`)} />
            <ActionCircle
              disabled={!(canSend || (swapToNaira && canCash))}
              icon="swap-horizontal"
              label="Swap"
              onPress={() => go(!canSend ? `/crypto-wallet/cashout?to=wallet&coin=${coin}` : `/crypto-wallet/${swapToNaira ? "cashout" : "swap"}?from=${coin}&chain=${main}`)}
            />
            {cashOn ? <ActionCircle disabled={!canCash} icon="cash-outline" label="Withdraw" onPress={() => go(`/crypto-wallet/cashout?to=bank&coin=${coin}`)} /> : null}
          </View>

          {coin === "USDC" && !only ? (
            <View style={styles.section}>
              <RText variant="label">NETWORKS</RText>
              <RCard style={styles.list}>
                {asset.holdings.map((h, i) => (
                  <View key={h.chain} style={[styles.row, i === asset.holdings.length - 1 ? null : styles.divider]}>
                    <ChainDot chain={h.chain} size={30} />
                    <View style={styles.flex}>
                      <RText variant="bodyBold">{CHAIN_NAME[h.chain]}</RText>
                      {h.chain === "stellar" && h.usdcReady === false ? <RText color={colors.muted} variant="small">Not switched on</RText> : null}
                    </View>
                    <View style={styles.right}>
                      <RText style={styles.mono} variant="bodyBold">{h.units === null ? "—" : amountFor(h.units, h.decimals)}</RText>
                      <RText color={colors.muted} variant="small">{nairaText(h.ngn)}</RText>
                    </View>
                  </View>
                ))}
              </RCard>
            </View>
          ) : null}

          <View style={styles.section}>
            <RText variant="label">ACTIVITY</RText>
            <RCard style={styles.list}>
              {moves.length === 0 ? <RText color={colors.muted} style={styles.empty} variant="small">Nothing yet.</RText> : null}
              {moves.map((m, i) => <MoveRow key={m.id} last={i === moves.length - 1} move={m} />)}
            </RCard>
          </View>
        </>
      )}
    </RScreen>
  );
}

const styles = StyleSheet.create({
  container: { gap: 18, paddingTop: 12, paddingBottom: 32 },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  flex: { flex: 1, minWidth: 0 },
  hero: { alignItems: "center", gap: 4, paddingTop: 6 },
  amount: { fontFamily: rider.fonts.display, fontSize: 34, lineHeight: 38, letterSpacing: -1, color: colors.ink, fontVariant: ["tabular-nums"], marginTop: 8 },
  actions: { flexDirection: "row", justifyContent: "space-evenly" },
  section: { gap: 8 },
  list: { paddingVertical: 4 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 60, paddingVertical: 8 },
  divider: { borderBottomWidth: 1, borderBottomColor: colors.line },
  right: { alignItems: "flex-end", flexShrink: 0 },
  mono: { fontVariant: ["tabular-nums"] },
  empty: { paddingVertical: 12 },
});

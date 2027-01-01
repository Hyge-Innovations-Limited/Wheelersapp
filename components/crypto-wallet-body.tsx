import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";

import { NairaDepositRow } from "@/components/naira-activity";
import { MoveRow, NetworkPill, OwnCoinDot, TokenRow, usePhoneWords } from "@/components/own-wallet-bits";
import { RButton, RCard, RPill, RText, rider } from "@/components/rider/kit";
import { nairaText } from "@/components/stellar-wallet-bits";
import { useAuth } from "@/lib/auth";
import { useCryptoKyc } from "@/lib/crypto-kyc";
import { cryptoGate, notPassedText } from "@/lib/crypto-kyc-rules";
import { useUsdcRate } from "@/lib/crypto-wallet";
import { toUserMessage } from "@/lib/error-messages";
import { useCashout } from "@/lib/cashout";
import { anyMoving, nairaGets, openActivityNext, useNairaDeposit } from "@/lib/naira-deposit";
import { dollars } from "@/lib/own-wallet/amounts";
import { assetsOf, movesFor, totalNgn, type NetworkFilter } from "@/lib/own-wallet/assets";
import { WalletLocked } from "@/lib/own-wallet/vault";
import { enableStellarUsdc, signedIn, useOwnWallet } from "@/lib/own-wallet/wallet";

const { colors } = rider;

/**
 * The Crypto tab of the rider's Wallet (own keys, 19 Dec 2026), MetaMask style:
 * one naira figure for all networks (or the one picked), Add money / Cash out big and Send / Swap small
 * (design B, Timi 1 Jan 2027), then Coins (USDC is one row however many networks it sits on) and Activity.
 * Tap a coin for its own page. First time: Create or Import. The words stay
 * on this phone; the rider's own coins pay network fees.
 */
export function CryptoWalletBody() {
  const router = useRouter();
  const { getAccessToken } = useAuth();
  const query = useOwnWallet();
  const me = query.data;
  const kyc = useCryptoKyc();
  const { phone, reloadPhone } = usePhoneWords();
  const rate = useUsdcRate();
  // A naira deposit delivered with steps left for this phone (a new wallet's swap): shown until it is finished.
  const nairaQuery = useNairaDeposit();
  // Crypto → naira (1 Jan 2027, testers first): Withdraw to a bank, and Swap can go into the Wheelers wallet.
  const cash = useCashout().data;
  const cashOn = cash?.enabled === true;
  const swapToNaira = cashOn && Boolean(cash.wallet);
  const finishing = nairaQuery.data?.enabled ? nairaQuery.data.finishing ?? null : null;
  // Only once the money has really arrived (older servers also list unpaid ones): nothing to show for a tap alone.
  const deposits = (nairaQuery.data?.enabled ? nairaQuery.data.recent ?? [] : []).filter((o) => o.step !== "pay" && o.step !== "expired");
  const [nowMs, setNowMs] = useState(Date.now());
  const moving = anyMoving(deposits, nowMs);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<NetworkFilter>("all");
  const [view, setView] = useState<"tokens" | "activity">("tokens");

  // A deposit still moving: look again every 8 s, so its ring turns green the moment it lands.
  const refreshDeposits = nairaQuery.refresh;
  useEffect(() => {
    if (!moving) return;
    const t = setInterval(() => {
      setNowMs(Date.now());
      void refreshDeposits?.();
    }, 8_000);
    return () => clearInterval(t);
  }, [moving, refreshDeposits]);

  // Back from creating, importing or sending: read both again.
  const refresh = query.refresh;
  const refreshKyc = kyc.refresh;
  const refreshNaira = nairaQuery.refresh;
  useFocusEffect(
    useCallback(() => {
      void reloadPhone();
      void refresh();
      void refreshKyc();
      void refreshNaira?.();
      // Back from Add with naira: show where the deposit stands.
      if (openActivityNext.current) {
        openActivityNext.current = false;
        setView("activity");
      }
    }, [refresh, refreshKyc, refreshNaira, reloadPhone]),
  );

  if (query.loading && !me) return <ActivityIndicator color={colors.orange} style={styles.loading} />;
  if (!me?.enabled) return null;
  const wallet = me.wallet;

  // Before a wallet: the identity check first, when it is on (Timi, 20 Dec 2026). A wallet already made is never locked.
  // Not readable (an older server, no signal): Create as before; the server still asks for the check if it is on.
  const gate = cryptoGate(kyc.data ?? (kyc.error ? { enabled: false } : null), Boolean(wallet));
  if (!wallet && gate === "loading") return <ActivityIndicator color={colors.orange} style={styles.loading} />;
  if (!wallet && gate !== "create") {
    const k = kyc.data?.enabled ? kyc.data : null;
    const verify = () => router.push("/crypto-verify" as Href);
    return (
      <View style={styles.body}>
        <RCard style={styles.hero} tone="ink">
          <Ionicons color={colors.orange} name={gate === "checking" ? "time-outline" : gate === "verify" ? "shield-checkmark-outline" : "alert-circle-outline"} size={34} />
          <RText color={colors.cream} variant="heading">
            {gate === "verify" ? "Verify to use crypto" : gate === "checking" ? "Verifying your details" : "We couldn't verify you"}
          </RText>
          <RText color={colors.onInkMuted} variant="small">
            {gate === "verify"
              ? "Takes about 2 minutes. Have your BVN ready."
              : gate === "checking"
                ? "This usually takes under 5 minutes. We'll notify you when it's done."
                : k ? notPassedText(k) : "Your details could not be confirmed."}
          </RText>
          {gate === "verify" ? <RButton onPress={verify} title="Verify now" /> : null}
          {gate === "checking" ? <RButton onPress={verify} title="See progress" variant="onInk" /> : null}
          {gate === "failed" ? <RButton disabled={!k?.attemptsLeft} onPress={verify} title={k?.attemptsLeft ? "Try again" : "Try again tomorrow"} /> : null}
        </RCard>
        {gate === "verify" ? <RText color={colors.muted} variant="small">Once you&apos;re verified, you can create your crypto wallet.</RText> : null}
      </View>
    );
  }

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
  // Cash out needs only the words on this phone: it may go before the first $3 deposit (Timi, 1 Jan 2027).
  const canCash = Boolean(phone?.words) && Boolean(phone?.backedUp);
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

  const assets = assetsOf(wallet.chains, filter);
  const moves = movesFor(wallet.history, undefined, filter === "all" ? undefined : filter);
  const open = (path: string) => router.push(path as Href);
  // Naira deposits (Stellar) sit with the moves, newest first.
  const showDeposits = filter === "all" || filter === "stellar";
  const activity = [
    ...(showDeposits ? deposits.map((order) => ({ kind: "naira" as const, at: Date.parse(order.createdAt), order })) : []),
    ...moves.map((move) => ({ kind: "move" as const, at: Date.parse(move.at), move })),
  ].sort((a, b) => b.at - a.at);

  // What the wallet holds, in coins ("1.31 USDC · 1.6 XLM"), under the naira figure.
  const held = assets
    .filter((a) => a.amount !== null && Number(a.amount.replace(/,/g, "")) > 0)
    .map((a) => `${a.amount} ${a.coin}`)
    .join(" · ");
  const usdcSub = rate ? `· ₦${Math.round(rate.ngnPerUsd).toLocaleString("en-NG")} per $1` : null;

  return (
    <View style={styles.body}>
      <RCard style={styles.balance} tone="ink">
        <View style={styles.balanceHead}>
          <NetworkPill onChange={setFilter} onInk value={filter} />
          <View style={styles.flex} />
          {me.network === "test" ? <RPill label="Testnet" tone="soft" /> : null}
          {phone?.words ? (
            <Pressable accessibilityLabel="Wallet settings" accessibilityRole="button" hitSlop={10} onPress={() => open("/crypto-wallet/settings")}>
              <Ionicons color={colors.cream} name="settings-outline" size={22} />
            </Pressable>
          ) : null}
        </View>
        <RText adjustsFontSizeToFit numberOfLines={1} style={styles.worth}>{nairaText(totalNgn(assets))}</RText>
        {held ? <RText color={colors.onInkMuted} numberOfLines={1} style={styles.center} variant="small">{held}</RText> : null}
        {/* Naira first (Timi, 1 Jan 2027, design B): Add money and Cash out big; Send and Swap small under them. */}
        <View style={styles.bigRow}>
          <RButton
            icon={<Ionicons color={colors.ink} name="add" size={20} />}
            onPress={() => open(`/crypto-wallet/receive${filter === "all" ? "" : `?chain=${filter}`}`)}
            size="md"
            style={styles.flex}
            title="Add money"
          />
          {cashOn ? (
            <RButton
              disabled={!canCash}
              icon={<Ionicons color={colors.cream} name="arrow-up" size={20} />}
              onPress={() => open("/crypto-wallet/cashout?to=bank")}
              size="md"
              style={styles.flex}
              title="Cash out"
              variant="onInk"
            />
          ) : null}
        </View>
        <View style={styles.smallRow}>
          <SmallAction disabled={!canSend} icon="arrow-forward" label="Send" onPress={() => open(`/crypto-wallet/send${filter === "all" ? "" : `?chain=${filter}`}`)} />
          <SmallAction
            disabled={!(canSend || (swapToNaira && canCash && (filter === "all" || filter === "stellar")))}
            icon="swap-horizontal"
            label="Swap"
            onPress={() =>
              open(
                // Before the first $3 only naira is open, so straight there; after it, Crypto or Naira.
                !canSend ? "/crypto-wallet/cashout?to=wallet" : `/crypto-wallet/${swapToNaira && (filter === "all" || filter === "stellar") ? "cashout" : "swap"}${filter === "all" ? "" : `?chain=${filter}`}`,
              )
            }
          />
        </View>
      </RCard>

      {!wallet.started ? (
        <RText color={colors.muted} style={styles.center} variant="small">
          {wallet.addMoreUsd != null && wallet.addMoreUsd < me.minFirstDepositUsd
            ? `Add ${dollars(wallet.addMoreUsd)} more to send and swap coins`
            : `First deposit: at least ${dollars(me.minFirstDepositUsd)}`}
        </RText>
      ) : null}

      {phone && !phone.words ? (
        <Row icon="key-outline" onPress={() => open("/crypto-wallet/import")} strong sub="To send from this phone" title="Enter your 12 words" />
      ) : phone && !phone.backedUp ? (
        <Row icon="create-outline" onPress={() => open("/crypto-wallet/create?check=1")} strong sub="Sending opens after this" title="Write down your 12 words" />
      ) : null}

      {finishing ? (
        <Row icon="arrow-down-circle-outline" onPress={() => open("/crypto-wallet/naira")} strong sub="One more tap with Face ID" title={`Finish adding your ${nairaGets(finishing).coin}`} />
      ) : null}

      {needsUsdc && (filter === "all" || filter === "stellar") ? (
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

      <View accessibilityRole="tablist" style={styles.tabs}>
        {(["tokens", "activity"] as const).map((t) => (
          <Pressable accessibilityRole="tab" accessibilityState={{ selected: view === t }} key={t} onPress={() => setView(t)} style={[styles.tab, view === t ? styles.tabOn : null]}>
            <RText color={view === t ? colors.ink : colors.muted} variant="bodyBold">{t === "tokens" ? "Coins" : "Activity"}</RText>
          </Pressable>
        ))}
      </View>

      {view === "tokens" ? (
        <View style={styles.list}>
          {assets.map((a, i) => (
            <TokenRow asset={a} extra={a.coin === "USDC" ? usdcSub : null} filter={filter} key={a.coin} last={i === assets.length - 1} onPress={() => open(`/crypto-wallet/asset?coin=${a.coin}${filter === "all" ? "" : `&chain=${filter}`}`)} />
          ))}
          {wallet.chains.some((c) => !c.read) ? <RText color={colors.muted} style={styles.unread} variant="small">Some networks did not answer. Pull to refresh.</RText> : null}
        </View>
      ) : (
        <View style={styles.list}>
          {activity.length === 0 ? <RText color={colors.muted} style={styles.unread} variant="small">Nothing yet.</RText> : null}
          {activity.map((a, i) =>
            a.kind === "naira" ? (
              <NairaDepositRow key={`n-${a.order.id}`} last={i === activity.length - 1} nowMs={nowMs} onPress={() => open(`/crypto-wallet/naira?id=${a.order.id}`)} order={a.order} />
            ) : (
              <MoveRow key={a.move.id} last={i === activity.length - 1} move={a.move} />
            ),
          )}
        </View>
      )}

    </View>
  );
}

function SmallAction({ icon, label, onPress, disabled }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      hitSlop={6}
      onPress={onPress}
      style={({ pressed }) => [styles.smallAction, disabled ? styles.dimmed : null, pressed ? styles.pressed : null]}
    >
      <Ionicons color={colors.cream} name={icon} size={17} />
      <RText color={colors.cream} variant="smallBold">{label}</RText>
    </Pressable>
  );
}

function Row({ icon, title, sub, strong, onPress }: { icon: keyof typeof Ionicons.glyphMap; title: string; sub?: string; strong?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [pressed ? styles.pressed : null]}>
      <RCard style={[styles.rowCard, strong ? styles.strong : null]}>
        <Ionicons color={colors.ink} name={icon} size={22} />
        <View style={styles.flex}>
          <RText variant="bodyBold">{title}</RText>
          {sub ? <RText color={colors.muted} variant="small">{sub}</RText> : null}
        </View>
        <Ionicons color={colors.muted} name="chevron-forward" size={18} />
      </RCard>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  body: { gap: 14 },
  loading: { marginTop: 32 },
  flex: { flex: 1, minWidth: 0 },
  hero: { padding: 20, borderRadius: 24, gap: 10 },
  coinsRow: { flexDirection: "row", gap: 6 },
  balance: { padding: 18, borderRadius: 24, gap: 10 },
  balanceHead: { flexDirection: "row", alignItems: "center", gap: 10 },
  worth: { fontFamily: rider.fonts.display, fontSize: 44, lineHeight: 48, letterSpacing: -1.5, color: colors.orange, fontVariant: ["tabular-nums"], textAlign: "center", marginTop: 6 },
  center: { textAlign: "center" },
  bigRow: { flexDirection: "row", gap: 10, marginTop: 8 },
  smallRow: { flexDirection: "row", justifyContent: "center", gap: 28 },
  smallAction: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44, paddingHorizontal: 6 },
  dimmed: { opacity: 0.45 },
  notice: { flexDirection: "row", alignItems: "center", gap: 12 },
  tabs: { flexDirection: "row", gap: 24, borderBottomWidth: 1, borderBottomColor: colors.line },
  tab: { alignItems: "center", paddingVertical: 10, borderBottomWidth: 3, borderBottomColor: "transparent", marginBottom: -1 },
  tabOn: { borderBottomColor: colors.orange },
  list: { paddingVertical: 0 },
  unread: { paddingVertical: 12 },
  mono: { fontVariant: ["tabular-nums"] },
  rowCard: { flexDirection: "row", alignItems: "center", gap: 12 },
  strong: { borderColor: colors.orange, backgroundColor: colors.orangeSoft },
  pressed: { opacity: 0.72 },
});

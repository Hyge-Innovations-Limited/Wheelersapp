import { Ionicons } from "@expo/vector-icons";
import { useRouter, type Href } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";

import { OwnCoinDot } from "@/components/own-wallet-bits";
import { RBack, RButton, RCard, RInput, RScreen, RText, rider } from "@/components/rider/kit";
import { useCopy } from "@/components/stellar-bits";
import { naira } from "@/constants/rider-theme";
import { getAccessTokenWithRetry } from "@/lib/access-token";
import { confirmNairaNin, createNairaOrder, getNairaOrder, type NairaCoin, type NairaOrder } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { coinsFor, keepNaira, nairaErrorText, ninOk, orderStepText, useNairaDeposit, walletUnlockText } from "@/lib/naira-deposit";
import { unlock, WalletLocked } from "@/lib/own-wallet/vault";
import { enableStellarUsdcWith, signedIn } from "@/lib/own-wallet/wallet";

const { colors, fonts } = rider;
const coins = (n: number, coin: string) => `${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${coin}`;
const LIVE = new Set(["pay", "received", "sending", "refunding"]);
const COIN_NAME: Record<NairaCoin, string> = { USDC: "US dollar coin", XLM: "Stellar lumens" };
const USDC_SWITCH_FAILED = "USDC couldn't be switched on: it needs 0.5 XLM free in your wallet. Pick XLM, or add a little XLM first.";

function left(expiresAt: string, nowMs: number): string | null {
  const ms = new Date(expiresAt).getTime() - nowMs;
  if (!(ms > 0)) return null;
  const m = Math.floor(ms / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  return `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * Receive → Naira (Timi, 21 Dec 2026): pick what the naira becomes (USDC or XLM, on Stellar: all our partner
 * delivers), type the naira, tap Continue, and the bank account to pay shows. One Face ID: it proves the wallet is
 * this phone's and, for USDC, switches USDC on first when it is off. The NIN is taken once in Verify, never here
 * (the NIN box below is only for riders verified before that). Wheelers never holds the naira or the coins.
 */
export default function NairaDepositScreen() {
  const router = useRouter();
  const { getAccessToken } = useAuth();
  const query = useNairaDeposit();
  const s = query.data?.enabled ? query.data : null;
  const [nin, setNin] = useState("");
  const [coin, setCoin] = useState<NairaCoin>("USDC");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [busyText, setBusyText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<NairaOrder | null>(null);
  // An unpaid order past its time stays open on the server until Linq says expired; once the rider moves on, don't show it again.
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(Date.now());
  const { copied, copy } = useCopy();

  const shown = order ?? (s?.order && s.order.id !== dismissed ? s.order : null);
  const token = async () => {
    const t = await getAccessTokenWithRetry(getAccessToken);
    if (!t) throw new Error("Please sign in again.");
    return t;
  };

  // The clock and the order: every second for the countdown, every 10 s ask how it stands.
  useEffect(() => {
    if (!shown || !LIVE.has(shown.step)) return;
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    const look = setInterval(() => {
      void (async () => {
        try {
          setOrder(await getNairaOrder({ accessToken: await token(), id: shown.id }));
        } catch {
          // the next look tries again
        }
      })();
    }, 10_000);
    return () => {
      clearInterval(tick);
      clearInterval(look);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown?.id, shown?.step]);

  const sendNin = async () => {
    setBusy(true);
    setError(null);
    try {
      keepNaira(await confirmNairaNin({ accessToken: await token(), nin: nin.replace(/\s/g, "") }));
      setNin("");
    } catch (e) {
      setError(nairaErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  const choices = s ? s.coins ?? [{ coin: "USDC" as const, chain: "stellar" as const, rate: s.rate }] : [];
  const rateOf = (c: NairaCoin) => choices.find((x) => x.coin === c)?.rate ?? null;
  const rate = rateOf(coin);
  const ngn = Number(amount.replace(/[^\d.]/g, ""));
  const get = s ? coinsFor(ngn, rate, s.feeNgn) : 0;
  const minNgn = s?.minNgn ?? null;
  const tooLow = s ? ngn > 0 && (get <= 0 || (minNgn !== null && ngn < minNgn)) : false;
  const tooHigh = s ? ngn > s.leftTodayNgn : false;
  // USDC off: an older server says so as a step; a newer one in `stellar`.
  const usdcOff = s ? s.step === "usdc" || s.stellar?.usdcOn === false : false;

  // Face ID once: the address this phone's own words make goes with the order (the server refuses any other), and
  // the same keys switch USDC on first when it is off.
  const start = async () => {
    if (!s || !get || tooLow || tooHigh) return;
    setBusy(true);
    setError(null);
    try {
      const { accessToken, userId } = await signedIn(getAccessToken);
      let keys: Awaited<ReturnType<typeof unlock>>;
      try {
        keys = await unlock(userId, "Confirm your wallet");
      } catch (e) {
        if (e instanceof WalletLocked && e.reason === "cancelled") return;
        setError(walletUnlockText(e instanceof WalletLocked ? e.reason : null));
        return;
      }
      if (coin === "USDC" && usdcOff) {
        setBusyText("Switching on USDC…");
        // It keeps 0.5 XLM aside: a wallet with only its first 1 XLM cannot, so say what works instead.
        const move = await enableStellarUsdcWith(accessToken, keys, "main").catch(() => null);
        if (!move || move.status === "FAILED") {
          setError(USDC_SWITCH_FAILED);
          return;
        }
      }
      setBusyText("Getting your account…");
      const make = () => createNairaOrder({ accessToken, coin, amountNgn: ngn, walletAddress: keys.stellar.address });
      let made: NairaOrder;
      try {
        made = await make();
      } catch (e) {
        // USDC was just switched on: the network can take a moment to show it.
        if ((e as { code?: string } | null)?.code !== "NEED_USDC") throw e;
        await new Promise((r) => setTimeout(r, 4000));
        made = await make();
      }
      setOrder(made);
      setAmount("");
      void query.refresh?.();
    } catch (e) {
      setError(nairaErrorText(e));
    } finally {
      setBusy(false);
      setBusyText(null);
    }
  };

  const header = (
    <View style={styles.header}>
      <RBack onPress={() => router.back()} />
      <RText accessibilityRole="header" style={styles.flex} variant="title">Receive naira</RText>
    </View>
  );

  if (query.loading && !query.data) {
    return <RScreen contentStyle={styles.container}>{header}<ActivityIndicator color={colors.orange} /></RScreen>;
  }
  if (!query.data) {
    return (
      <RScreen contentStyle={styles.container}>
        {header}
        <RText color={colors.muted}>{nairaErrorText(query.error)}</RText>
        <RButton onPress={() => void query.refresh?.()} title="Try again" variant="ghost" />
      </RScreen>
    );
  }
  if (!s) {
    return <RScreen contentStyle={styles.container}>{header}<RText color={colors.muted}>Naira deposits aren&apos;t available yet.</RText></RScreen>;
  }

  // ── An order: the account to pay, then how it stands ──
  if (shown) {
    const timeLeft = left(shown.expiresAt, nowMs);
    const step = shown.step === "pay" && !timeLeft ? "expired" : shown.step;
    const words = orderStepText(step, shown.coin);
    const got = shown.amountCoin ?? shown.amountUsdc;
    const copyRow = (label: string, value: string, key: string, big = false) => (
      <Pressable
        accessibilityHint="Copies it"
        accessibilityLabel={`${label}: ${value}`}
        key={key}
        onPress={() => void copy(value.replace(/[₦,\s]/g, ""), key)}
        style={({ pressed }) => [styles.copyRow, pressed ? styles.pressed : null]}
      >
        <View style={styles.flex}>
          <RText color={colors.muted} variant="small">{label}</RText>
          <RText selectable style={big ? styles.accountNumber : styles.amountBig}>{value}</RText>
        </View>
        <View style={styles.copyChip}>
          <Ionicons color={colors.orangeText} name={copied === key ? "checkmark" : "copy-outline"} size={16} />
          <RText color={colors.orangeText} variant="smallBold">{copied === key ? "Copied" : "Copy"}</RText>
        </View>
      </Pressable>
    );
    const row = (label: string, value: string) => (
      <View key={label} style={styles.payRow}>
        <RText color={colors.muted} variant="small">{label}</RText>
        <RText selectable style={styles.flexEnd} variant="bodyBold">{value}</RText>
      </View>
    );
    return (
      <RScreen contentStyle={styles.container} scroll>
        {header}
        <View style={styles.stateHead}>
          {step === "done" ? <Ionicons color={colors.green} name="checkmark-circle" size={40} /> : step === "pay" ? null : LIVE.has(step) ? <ActivityIndicator color={colors.orange} /> : <Ionicons color={colors.orange} name="alert-circle-outline" size={40} />}
          <RText variant="heading">{words.title}</RText>
          <RText color={colors.muted}>{words.sub}</RText>
        </View>
        {step === "pay" ? (
          <RCard style={styles.bankCard}>
            <View style={styles.bankHead}>
              <View style={styles.bankIcon}><Ionicons color={colors.ink} name="business-outline" size={20} /></View>
              <View style={styles.flex}>
                <RText variant="bodyBold">{shown.bankName}</RText>
                <RText color={colors.muted} numberOfLines={1} variant="small">{shown.accountName}</RText>
              </View>
            </View>
            {copyRow("Account number", shown.accountNumber, "account", true)}
            <View style={styles.divider} />
            {copyRow("Amount", naira(shown.amountNgn), "amount")}
            {timeLeft ? (
              <View style={styles.timer}>
                <Ionicons color={colors.orangeText} name="time-outline" size={16} />
                <RText color={colors.orangeText} variant="smallBold">Pay within {timeLeft}</RText>
              </View>
            ) : null}
          </RCard>
        ) : null}
        <RCard style={styles.payCard}>
          <View style={styles.getRow}>
            <OwnCoinDot chain="stellar" coin={shown.coin} size={34} />
            <View style={styles.flex}>
              <RText color={colors.muted} variant="small">You get</RText>
              <RText variant="figure">{coins(got, shown.coin)}</RText>
            </View>
            <RText color={colors.muted} variant="small">Stellar</RText>
          </View>
          {shown.walletAddress ? row("To your wallet", `${shown.walletAddress.slice(0, 4)}…${shown.walletAddress.slice(-4)}`) : null}
          {row("Rate", `1 ${shown.coin} = ${naira(shown.rate)}`)}
          {shown.feeNgn ? row("Fee", naira(shown.feeNgn)) : null}
        </RCard>
        {step === "done" ? <RButton onPress={() => router.back()} title="Done" /> : null}
        {step === "expired" || step === "failed" || step === "refunded" ? (
          <RButton onPress={() => { setDismissed(shown.id); setOrder(null); void query.refresh?.(); }} title="Start a new deposit" />
        ) : null}
      </RScreen>
    );
  }

  // ── What is missing first ──
  const blocked = (icon: keyof typeof Ionicons.glyphMap, title: string, sub: string, action?: { title: string; onPress: () => void }) => (
    <RScreen contentStyle={styles.container}>
      {header}
      <RCard style={styles.blocked}>
        <Ionicons color={colors.orange} name={icon} size={34} />
        <RText variant="bodyBold">{title}</RText>
        <RText color={colors.muted} style={styles.center}>{sub}</RText>
        {action ? <RButton onPress={action.onPress} title={action.title} /> : null}
      </RCard>
    </RScreen>
  );
  if (s.step === "verify") return blocked("shield-checkmark-outline", "Verify your identity", "Needed once before you add naira.", { title: "Verify now", onPress: () => router.push("/crypto-verify" as Href) });
  if (s.step === "email") return blocked("mail-outline", "Add your email", "Needed once for bank transfers.", { title: "Add email", onPress: () => router.push({ pathname: "/rider-email", params: { next: JSON.stringify({ pathname: "/crypto-wallet/naira" }) } } as never) });
  if (s.step === "wallet") return blocked("wallet-outline", "Create your crypto wallet", "Your coins go to your own wallet.", { title: "Go to wallet", onPress: () => router.back() });
  if (s.step === "nin") {
    return (
      <RScreen contentStyle={styles.container}>
        {header}
        <RText color={colors.muted}>Confirm your NIN once.</RText>
        <RInput
          error={error}
          keyboardType="number-pad"
          label="NIN"
          maxLength={13}
          onChangeText={(t) => { setNin(t.replace(/[^\d ]/g, "")); setError(null); }}
          placeholder="11 digits"
          valid={ninOk(nin)}
          value={nin}
        />
        <RButton disabled={!ninOk(nin) || busy} loading={busy} onPress={() => void sendNin()} title="Confirm" />
      </RScreen>
    );
  }
  if (s.stellar?.started === false) {
    return blocked("planet-outline", "Start your Stellar wallet", "It starts when 1 XLM arrives. Send XLM to it from another wallet first.", { title: "Receive crypto", onPress: () => router.back() });
  }

  // ── Ready: what you get, how much naira ──
  return (
    <RScreen contentStyle={styles.container} scroll>
      {header}
      <RText variant="label">You get</RText>
      <View style={styles.coinRow}>
        {choices.map((c) => {
          const on = c.coin === coin;
          const off = c.rate === null;
          return (
            <Pressable
              accessibilityLabel={`${c.coin} on Stellar`}
              accessibilityRole="radio"
              accessibilityState={{ checked: on, disabled: off }}
              disabled={off}
              key={c.coin}
              onPress={() => { setCoin(c.coin); setError(null); }}
              style={({ pressed }) => [styles.coinCard, on ? styles.coinOn : null, off ? styles.coinOff : null, pressed ? styles.pressed : null]}
            >
              <OwnCoinDot chain="stellar" coin={c.coin} size={40} />
              <View style={styles.flex}>
                <RText variant="bodyBold">{c.coin}</RText>
                <RText color={colors.muted} numberOfLines={1} variant="small">{off ? "Not right now" : COIN_NAME[c.coin]}</RText>
              </View>
              <Ionicons color={on ? colors.orange : colors.line} name={on ? "radio-button-on" : "radio-button-off"} size={20} />
            </Pressable>
          );
        })}
      </View>
      <View style={styles.chainPill}>
        <OwnCoinDot coin="XLM" size={18} />
        <RText color={colors.muted} variant="small">On Stellar, to your own wallet</RText>
      </View>
      <RInput
        error={error ?? (tooHigh ? `You can add up to ${naira(s.leftTodayNgn)} today.` : tooLow ? (minNgn ? `The least is ${naira(minNgn)}.` : "That amount is too small.") : null)}
        keyboardType="decimal-pad"
        label="Amount in naira"
        onChangeText={(t) => { setAmount(t.replace(/[^\d.]/g, "")); setError(null); }}
        placeholder="₦0"
        value={amount}
      />
      <RCard style={styles.payCard}>
        <View style={styles.payRow}>
          <RText color={colors.muted} variant="small">You get</RText>
          <RText variant="bodyBold">{get ? coins(get, coin) : "—"}</RText>
        </View>
        <View style={styles.payRow}>
          <RText color={colors.muted} variant="small">Rate</RText>
          <RText variant="bodyBold">{rate ? `1 ${coin} = ${naira(rate)}` : "—"}</RText>
        </View>
        <View style={styles.payRow}>
          <RText color={colors.muted} variant="small">Fee</RText>
          <RText variant="bodyBold">{naira(s.feeNgn)}</RText>
        </View>
      </RCard>
      {coin === "USDC" && usdcOff ? <RText color={colors.muted} variant="small">USDC gets switched on in your wallet first (keeps 0.5 XLM aside).</RText> : null}
      <RButton disabled={!get || tooLow || tooHigh || !rate || busy} loading={busy} onPress={() => void start()} title={busyText ?? "Continue"} />
    </RScreen>
  );
}

const styles = StyleSheet.create({
  container: { gap: 14, paddingTop: 12, paddingBottom: 32 },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  flex: { flex: 1, minWidth: 0 },
  flexEnd: { flexShrink: 1, textAlign: "right" },
  center: { textAlign: "center" },
  pressed: { opacity: 0.72 },
  blocked: { alignItems: "center", gap: 10, paddingVertical: 24 },
  stateHead: { gap: 4, paddingVertical: 4 },
  coinRow: { gap: 10 },
  coinCard: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 72, paddingHorizontal: 16, borderRadius: 20, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.card },
  coinOn: { borderColor: colors.orange, backgroundColor: "#FFF8F0" },
  coinOff: { opacity: 0.5 },
  chainPill: { flexDirection: "row", alignItems: "center", gap: 8, alignSelf: "flex-start", paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, backgroundColor: colors.tint },
  bankCard: { gap: 6, paddingVertical: 16, borderRadius: 22 },
  bankHead: { flexDirection: "row", alignItems: "center", gap: 12, paddingBottom: 6 },
  bankIcon: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: colors.tint },
  copyRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 64 },
  accountNumber: { fontFamily: fonts.display, fontSize: 32, lineHeight: 38, letterSpacing: 1, fontVariant: ["tabular-nums"], color: colors.ink },
  amountBig: { fontFamily: fonts.display, fontSize: 24, lineHeight: 30, fontVariant: ["tabular-nums"], color: colors.ink },
  copyChip: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, backgroundColor: colors.orangeSoft },
  divider: { height: 1, backgroundColor: colors.line },
  timer: { flexDirection: "row", alignItems: "center", gap: 6, paddingTop: 4 },
  payCard: { gap: 2, paddingVertical: 8 },
  getRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 60 },
  payRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, minHeight: 44 },
});

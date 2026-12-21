import { Ionicons } from "@expo/vector-icons";
import { useRouter, type Href } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";

import { RBack, RButton, RCard, RInput, RScreen, RText, rider } from "@/components/rider/kit";
import { useCopy } from "@/components/stellar-bits";
import { naira } from "@/constants/rider-theme";
import { getAccessTokenWithRetry } from "@/lib/access-token";
import { confirmNairaNin, createNairaOrder, getNairaOrder, type NairaOrder } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { keepNaira, nairaErrorText, ninOk, ORDER_STEP_TEXT, usdcFor, useNairaDeposit, walletUnlockText } from "@/lib/naira-deposit";
import { unlock, WalletLocked } from "@/lib/own-wallet/vault";
import { signedIn } from "@/lib/own-wallet/wallet";

const { colors } = rider;
const usdc = (n: number) => `${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC`;
const LIVE = new Set(["pay", "received", "sending", "refunding"]);

function left(expiresAt: string, nowMs: number): string | null {
  const ms = new Date(expiresAt).getTime() - nowMs;
  if (!(ms > 0)) return null;
  const m = Math.floor(ms / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  return `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * Receive → Naira (Timi, 21 Dec 2026): pay naira by bank transfer, get USDC
 * in your own Stellar wallet. Our partner (Linq) gives the account and sends
 * the USDC; Wheelers never holds either. The server says what is missing
 * first (verify, email, NIN, wallet, USDC on Stellar); then an amount; then
 * the account to pay, followed until the USDC lands.
 */
export default function NairaDepositScreen() {
  const router = useRouter();
  const { getAccessToken } = useAuth();
  const query = useNairaDeposit();
  const s = query.data?.enabled ? query.data : null;
  const [nin, setNin] = useState("");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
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

  const ngn = Number(amount.replace(/[^\d.]/g, ""));
  const get = s ? usdcFor(ngn, s.rate, s.feeNgn) : 0;
  const tooLow = s ? get > 0 && get < s.minUsdc : false;
  const tooHigh = s ? ngn > s.leftTodayNgn : false;
  // Face ID first, then the address this phone's own words make goes with the order: the server makes it only
  // when that is the wallet kept for the account, so a wallet swapped behind the rider's back never gets the coins.
  const start = async () => {
    if (!s || !get || tooLow || tooHigh) return;
    setBusy(true);
    setError(null);
    try {
      const { accessToken, userId } = await signedIn(getAccessToken);
      let walletAddress: string;
      try {
        walletAddress = (await unlock(userId, "Confirm your wallet")).stellar.address;
      } catch (e) {
        if (e instanceof WalletLocked && e.reason === "cancelled") return;
        setError(walletUnlockText(e instanceof WalletLocked ? e.reason : null));
        return;
      }
      setOrder(await createNairaOrder({ accessToken, amountUsdc: get, walletAddress }));
      setAmount("");
      void query.refresh?.();
    } catch (e) {
      setError(nairaErrorText(e));
    } finally {
      setBusy(false);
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
    const words = ORDER_STEP_TEXT[step];
    const row = (label: string, value: string, key?: string) => (
      <Pressable
        accessibilityHint={key ? "Copies it" : undefined}
        accessibilityLabel={`${label}: ${value}`}
        disabled={!key}
        key={label}
        onPress={() => key && void copy(value.replace(/[₦,]/g, ""), key)}
        style={({ pressed }) => [styles.payRow, pressed && key ? styles.pressed : null]}
      >
        <RText color={colors.muted} variant="small">{label}</RText>
        <View style={styles.payValue}>
          <RText selectable variant="bodyBold">{value}</RText>
          {key ? <Ionicons color={colors.muted} name={copied === key ? "checkmark" : "copy-outline"} size={16} /> : null}
        </View>
      </Pressable>
    );
    return (
      <RScreen contentStyle={styles.container} scroll>
        {header}
        <View style={styles.stateHead}>
          {step === "done" ? <Ionicons color={colors.green} name="checkmark-circle" size={40} /> : LIVE.has(step) ? <ActivityIndicator color={colors.orange} /> : <Ionicons color={colors.orange} name="alert-circle-outline" size={40} />}
          <RText variant="title">{words.title}</RText>
          <RText color={colors.muted}>{words.sub}</RText>
        </View>
        {step === "pay" ? (
          <RCard style={styles.payCard}>
            {row("Amount", naira(shown.amountNgn), "amount")}
            {row("Account number", shown.accountNumber, "account")}
            {row("Bank", shown.bankName)}
            {row("Account name", shown.accountName)}
            {timeLeft ? <RText color={colors.orangeText} variant="smallBold">Pay within {timeLeft}</RText> : null}
          </RCard>
        ) : null}
        <RCard style={styles.payCard}>
          {row("You get", usdc(shown.amountUsdc))}
          {shown.walletAddress ? row("To your wallet", `${shown.walletAddress.slice(0, 4)}…${shown.walletAddress.slice(-4)}`) : null}
          {row("Rate", `$1 = ${naira(shown.rate)}`)}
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
        <RText color={colors.muted}>{sub}</RText>
        {action ? <RButton onPress={action.onPress} title={action.title} /> : null}
      </RCard>
    </RScreen>
  );
  if (s.step === "verify") return blocked("shield-checkmark-outline", "Verify your identity", "Needed once before you add naira.", { title: "Verify now", onPress: () => router.push("/crypto-verify" as Href) });
  if (s.step === "email") return blocked("mail-outline", "Add your email", "Our payment partner needs it.", { title: "Add email", onPress: () => router.push({ pathname: "/rider-email", params: { next: JSON.stringify({ pathname: "/crypto-wallet/naira" }) } } as never) });
  if (s.step === "wallet") return blocked("wallet-outline", "Create your crypto wallet", "Your USDC goes to your own wallet.", { title: "Go to wallet", onPress: () => router.back() });
  if (s.step === "usdc") return blocked("toggle-outline", "Switch on USDC on Stellar", "Do it on your wallet's home, then come back.", { title: "Go to wallet", onPress: () => router.back() });
  if (s.step === "nin") {
    return (
      <RScreen contentStyle={styles.container}>
        {header}
        <RText color={colors.muted}>Our payment partner checks your NIN once.</RText>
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

  // ── Ready: an amount ──
  return (
    <RScreen contentStyle={styles.container} scroll>
      {header}
      <RInput
        error={error ?? (tooHigh ? `You can add up to ${naira(s.leftTodayNgn)} today.` : tooLow ? "That amount is too small." : null)}
        keyboardType="decimal-pad"
        label="Amount in naira"
        onChangeText={(t) => { setAmount(t.replace(/[^\d.]/g, "")); setError(null); }}
        placeholder="₦0"
        value={amount}
      />
      <RCard style={styles.payCard}>
        <View style={styles.payRow}>
          <RText color={colors.muted} variant="small">You get</RText>
          <RText variant="bodyBold">{get ? usdc(get) : "—"}</RText>
        </View>
        <View style={styles.payRow}>
          <RText color={colors.muted} variant="small">Rate</RText>
          <RText variant="bodyBold">{s.rate ? `$1 = ${naira(s.rate)}` : "—"}</RText>
        </View>
        <View style={styles.payRow}>
          <RText color={colors.muted} variant="small">Fee</RText>
          <RText variant="bodyBold">{naira(s.feeNgn)}</RText>
        </View>
      </RCard>
      <RText color={colors.muted} variant="small">USDC on Stellar, to your own wallet.</RText>
      <RButton disabled={!get || tooLow || tooHigh || !s.rate || busy} loading={busy} onPress={() => void start()} title="Continue" />
    </RScreen>
  );
}

const styles = StyleSheet.create({
  container: { gap: 14, paddingTop: 12, paddingBottom: 32 },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  flex: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.72 },
  blocked: { alignItems: "center", gap: 10, paddingVertical: 24 },
  stateHead: { alignItems: "center", gap: 6, paddingVertical: 8 },
  payCard: { gap: 2, paddingVertical: 8 },
  payRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, minHeight: 44 },
  payValue: { flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1 },
});

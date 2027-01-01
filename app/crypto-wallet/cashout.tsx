import { Ionicons } from "@expo/vector-icons";
import * as Crypto from "expo-crypto";
import { useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { OwnCoinDot, PickSheet } from "@/components/own-wallet-bits";
import { RBack, RButton, RCard, RInput, RLink, RScreen, RText, rider } from "@/components/rider/kit";
import { checkCashoutAccount, createCashoutOrder, getCashoutOrder, reportCashoutSent, type CashoutCoin, type CashoutOrder } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { naira, nairaFor, stillOpen, useCashout } from "@/lib/cashout";
import { toUserMessage } from "@/lib/error-messages";
import { coinText, DECIMALS, fromUnits, maxSendable, toUnits } from "@/lib/own-wallet/amounts";
import { WalletLocked } from "@/lib/own-wallet/vault";
import { planSend, signAndSendPlan, signedIn, useOwnWallet, type SendPlan } from "@/lib/own-wallet/wallet";

const { colors } = rider;
const COINS: CashoutCoin[] = ["USDC", "XLM"];
const FINAL = ["done", "failed", "expired"];

/**
 * Crypto → naira (Timi, 1 Jan 2027), Stellar USDC or XLM, through Linq:
 *   ?to=wallet   Swap into the rider's Wheelers wallet
 *   ?to=bank     Withdraw to a bank account the rider picks
 *   no ?to       from the Swap button: Crypto (coin to coin, as before) or Naira (into the Wheelers wallet)
 * The order comes first (Linq's deposit address and the naira it pays), then the rider confirms and this phone sends
 * from its own wallet after Face ID. No least amount.
 */
export default function CashoutScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ to?: string; coin?: string; chain?: string; from?: string }>();
  const { getAccessToken } = useAuth();
  const walletQuery = useOwnWallet();
  const me = walletQuery.data;
  const statusQuery = useCashout();
  const status = statusQuery.data?.enabled ? statusQuery.data : null;
  const row = me?.enabled ? me.wallet?.chains.find((c) => c.chain === "stellar") : undefined;

  const [to, setTo] = useState<"wallet" | "bank" | null>(params.to === "wallet" || params.to === "bank" ? params.to : null);
  const [coin, setCoin] = useState<CashoutCoin>(params.coin === "XLM" || params.from === "XLM" ? "XLM" : "USDC");
  const [picking, setPicking] = useState(false);
  const [amount, setAmount] = useState("");
  const [bank, setBank] = useState<{ code: string; name: string } | null>(null);
  const [banksOpen, setBanksOpen] = useState(false);
  const [accountNumber, setAccountNumber] = useState("");
  const [accountName, setAccountName] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [order, setOrder] = useState<CashoutOrder | null>(null);
  const [plan, setPlan] = useState<SendPlan | null>(null);
  const [requestId, setRequestId] = useState(() => Crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A cash out already on its way: show it.
  const open = status?.open ?? null;
  const following = order?.sent ? order : open;

  const decimals = DECIMALS.stellar[coin] ?? 7;
  const balance = BigInt(row?.coins.find((c) => c.coin === coin)?.units ?? "0");
  const spendableXlm = BigInt(row?.spendableNative ?? "0");
  const units = toUnits(amount, decimals);
  const rate = status?.rates.find((r) => r.coin === coin)?.rate ?? null;
  const estimate = units !== null && units > 0n ? nairaFor(Number(fromUnits(units, decimals)), rate) : null;
  const digits = accountNumber.replace(/\D/g, "");
  const accountReady = to === "wallet" ? Boolean(status?.wallet) : Boolean(bank && digits.length === 10 && accountName);
  const ready = Boolean(row) && units !== null && units > 0n && accountReady;

  // The account's name from Linq, once the bank and 10 digits are in.
  const asked = useRef("");
  useEffect(() => {
    if (to !== "bank" || !bank || digits.length !== 10) {
      setAccountName(null);
      setAccountError(null);
      asked.current = "";
      return;
    }
    const key = `${bank.code}:${digits}`;
    if (asked.current === key) return;
    asked.current = key;
    setChecking(true);
    setAccountError(null);
    void signedIn(getAccessToken)
      .then(({ accessToken }) => checkCashoutAccount({ accessToken, bankCode: bank.code, accountNumber: digits }))
      .then((r) => {
        if (asked.current === key) setAccountName(r.accountName);
      })
      .catch((e) => {
        if (asked.current === key) setAccountError(toUserMessage(e));
      })
      .finally(() => {
        if (asked.current === key) setChecking(false);
      });
  }, [to, bank, digits, getAccessToken]);

  // Follow a cash out on its way until it ends.
  const refreshBoth = useRef<() => void>(() => undefined);
  refreshBoth.current = () => {
    void statusQuery.refresh();
    void walletQuery.refresh();
  };
  const followId = following && !FINAL.includes(following.step) ? following.id : null;
  useEffect(() => {
    if (!followId) return;
    const t = setInterval(() => {
      void signedIn(getAccessToken)
        .then(({ accessToken }) => getCashoutOrder({ accessToken, id: followId }))
        .then((o) => {
          setOrder({ ...o, sent: true });
          if (FINAL.includes(o.step)) refreshBoth.current();
        })
        .catch(() => undefined);
    }, 5_000);
    return () => clearInterval(t);
  }, [followId, getAccessToken]);

  const max = () => {
    const m = coin === "USDC" ? balance : maxSendable("XLM", "stellar", balance, spendableXlm, 100_000n);
    setAmount(fromUnits(m, decimals));
  };

  /** The order and the send, ready for the rider to confirm. */
  const review = async () => {
    if (!row || units === null || !to) return;
    setBusy(true);
    setError(null);
    try {
      if (coin === "USDC" && units > balance) throw new Error(`You have ${coinText(balance, decimals)} USDC.`);
      const { accessToken } = await signedIn(getAccessToken);
      const o = await createCashoutOrder({
        accessToken,
        to,
        coin,
        amountCoin: Number(fromUnits(units, decimals)),
        walletAddress: row.address,
        ...(to === "bank" && bank ? { bankCode: bank.code, accountNumber: digits } : {}),
      });
      if (o.fromAddress !== row.address) throw new Error("This phone's wallet isn't the one on your account.");
      const p = await planSend(accessToken, { chain: "stellar", coin, to: o.depositAddress, units: BigInt(o.units), network: "main" });
      // Linq's address is made for the order; one that would need opening is not right, so nothing is sent.
      if (p.opensAccount) throw new Error("Our partner's address isn't ready. Try again in a few minutes.");
      const needXlm = coin === "XLM" ? p.units + p.fee : p.fee;
      if (needXlm > spendableXlm) throw new Error("Not enough XLM for this and the network fee. Keep a little XLM for fees.");
      setOrder(o);
      setPlan(p);
      setRequestId(Crypto.randomUUID());
    } catch (e) {
      setError(toUserMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!order || !plan || !row) return;
    // Linq waits 10 minutes: too close to the end, get a fresh order first.
    if (!stillOpen(order.expiresAt)) {
      setPlan(null);
      setOrder(null);
      setError("That took a while. Tap Continue for a fresh price.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { accessToken, userId } = await signedIn(getAccessToken);
      const move = await signAndSendPlan(accessToken, userId, plan, requestId, "main", row.address);
      let after = order;
      for (let tries = 0; tries < 5; tries++) {
        try {
          after = await reportCashoutSent({ accessToken, id: order.id, moveId: move.id });
          break;
        } catch (e) {
          if (tries === 4) throw e;
          await new Promise((r) => setTimeout(r, 2_000));
        }
      }
      setOrder({ ...after, sent: true });
      setPlan(null);
      void walletQuery.refresh();
      void statusQuery.refresh();
    } catch (e) {
      if (e instanceof WalletLocked && e.reason === "cancelled") return;
      setError(toUserMessage(e));
      setPlan(null);
      setOrder(null);
      setRequestId(Crypto.randomUUID());
    } finally {
      setBusy(false);
    }
  };

  const title = following ? (following.to === "WALLET" ? "Swap" : "Withdraw") : to === "wallet" ? "Swap to naira" : to === "bank" ? "Withdraw" : "Swap";
  const header = (back = true) => (
    <View style={styles.header}>
      {back ? <RBack onPress={!to || params.to ? undefined : () => setTo(null)} /> : null}
      <RText accessibilityRole="header" style={styles.flex} variant="title">{title}</RText>
    </View>
  );

  if (!status || !row) {
    return (
      <RScreen contentStyle={styles.container} scroll>
        {header()}
        {statusQuery.data || me ? <RText color={colors.muted}>Not available yet.</RText> : <ActivityIndicator color={colors.orange} />}
      </RScreen>
    );
  }

  if (following) {
    const s = following.step;
    const where = following.to === "WALLET" ? "your Wheelers wallet" : `${following.bankName} ${following.account}`;
    const icon = s === "done" || s === "paid" ? "checkmark-circle" : s === "failed" || s === "expired" ? "close-circle" : null;
    return (
      <RScreen contentStyle={styles.container} scroll>
        {header(false)}
        <RCard style={styles.doneCard}>
          {icon ? <Ionicons color={icon === "checkmark-circle" ? colors.green : colors.danger} name={icon} size={40} /> : <ActivityIndicator color={colors.orange} />}
          <RText adjustsFontSizeToFit numberOfLines={1} style={styles.big}>{naira(following.amountNgn)}</RText>
          <RText style={styles.center} variant="bodyBold">
            {s === "done" || s === "paid"
              ? following.to === "WALLET" ? "Added to your wallet" : `Paid to ${where}`
              : s === "failed"
                ? "Didn't go through"
                : s === "expired"
                  ? "Ran out of time"
                  : `On its way to ${where}`}
          </RText>
          <RText color={colors.muted} style={styles.center} variant="small">
            {s === "failed"
              ? "Your crypto comes back to your wallet."
              : s === "expired"
                ? "If your crypto left your wallet, contact support."
                : `${coinText(following.units, 7)} ${following.coin}`}
          </RText>
        </RCard>
        <RButton onPress={() => router.back()} title="Done" />
      </RScreen>
    );
  }

  if (order && plan) {
    return (
      <RScreen contentStyle={styles.container} scroll>
        {header(false)}
        <RCard style={styles.sendingCard} tone="ink">
          <RText color={colors.onInkMuted} variant="small">You get</RText>
          <RText adjustsFontSizeToFit numberOfLines={1} style={styles.big}>{naira(order.amountNgn)}</RText>
        </RCard>
        <RCard>
          <Line label="You send" value={`${coinText(order.units, 7, 7)} ${order.coin}`} />
          <Line label="To" value={order.to === "WALLET" ? "Wheelers wallet" : `${order.bankName} ${order.account}`} />
          {order.to === "BANK" ? <Line label="Name" value={order.accountName} /> : null}
          <Line label="Network fee" last value={`${fromUnits(plan.fee, 7)} XLM`} />
        </RCard>
        {error ? <RText color={colors.danger} variant="small">{error}</RText> : null}
        <RButton loading={busy} onPress={() => void confirm()} title="Confirm" />
        <RButton
          disabled={busy}
          onPress={() => {
            setPlan(null);
            setOrder(null);
          }}
          title="Cancel"
          variant="ghost"
        />
      </RScreen>
    );
  }

  if (!to) {
    return (
      <RScreen contentStyle={styles.container} scroll>
        {header()}
        <Way
          hint="Swap one coin for another"
          label="Crypto"
          left={<View style={styles.pair}><View style={styles.pairA}><OwnCoinDot coin="USDC" size={34} /></View><View style={styles.pairB}><OwnCoinDot coin="XLM" size={34} /></View></View>}
          onPress={() => router.replace(`/crypto-wallet/swap${params.chain ? `?chain=${params.chain}${params.from ? `&from=${params.from}` : ""}` : ""}` as Href)}
          sub="Coin to coin"
        />
        <Way
          hint="Swap crypto for naira in your Wheelers wallet"
          label="Naira"
          left={<View style={styles.nairaLogo}><RText style={styles.nairaSign}>₦</RText></View>}
          onPress={() => setTo("wallet")}
          sub="Into your Wheelers wallet"
        />
      </RScreen>
    );
  }

  return (
    <RScreen contentStyle={styles.container} scroll>
      {header()}
      {status.step !== "ready" ? (
        <>
          <RText color={colors.muted}>{status.step === "verify" ? "Verify your identity first." : "Create your crypto wallet first."}</RText>
          {status.step === "verify" ? <RButton onPress={() => router.push("/crypto-verify" as Href)} title="Verify" /> : null}
        </>
      ) : (
        <>
          <Pressable accessibilityLabel={`${coin} on Stellar. Change`} accessibilityRole="button" onPress={() => setPicking(true)} style={({ pressed }) => [pressed ? styles.pressed : null]}>
            <RCard style={styles.row}>
              <OwnCoinDot chain={coin === "USDC" ? "stellar" : undefined} coin={coin} size={38} />
              <View style={styles.flex}>
                <RText variant="bodyBold">{coin}</RText>
                <RText color={colors.muted} variant="small">{`${coinText(balance, decimals)} ${coin} · Stellar`}</RText>
              </View>
              <Ionicons color={colors.muted} name="chevron-down" size={18} />
            </RCard>
          </Pressable>
          <PickSheet
            items={COINS.map((k) => ({
              key: k,
              value: k,
              coin: k,
              chain: k === "USDC" ? ("stellar" as const) : undefined,
              label: k,
              sub: "Stellar",
              right: coinText(BigInt(row.coins.find((c) => c.coin === k)?.units ?? "0"), 7),
            }))}
            onClose={() => setPicking(false)}
            onPick={(k) => {
              setCoin(k);
              setAmount("");
              setError(null);
            }}
            open={picking}
            title="Cash out"
          />
          <RInput
            hint={estimate !== null ? `≈ ${naira(estimate)}` : rate ? `₦${rate.toLocaleString("en-NG", { maximumFractionDigits: 2 })} per ${coin}` : undefined}
            inputMode="decimal"
            keyboardType="decimal-pad"
            label={`Amount · ${coin}`}
            onChangeText={setAmount}
            placeholder="0"
            value={amount}
          />
          <RLink color={colors.orangeText} onPress={max} title="Max" />

          {to === "wallet" ? (
            status.wallet ? (
              <RCard>
                <Line label="To" last value={`Wheelers wallet · ${status.wallet.account}`} />
              </RCard>
            ) : (
              <RText color={colors.danger} variant="small">Your Wheelers wallet doesn&apos;t have an account number yet.</RText>
            )
          ) : (
            <>
              <Pressable accessibilityLabel={bank ? `Bank: ${bank.name}. Change` : "Pick a bank"} accessibilityRole="button" onPress={() => setBanksOpen(true)} style={({ pressed }) => [pressed ? styles.pressed : null]}>
                <RCard style={styles.row}>
                  <Ionicons color={colors.ink} name="business-outline" size={22} />
                  <RText style={styles.flex} variant={bank ? "bodyBold" : "body"}>{bank?.name ?? "Pick a bank"}</RText>
                  <Ionicons color={colors.muted} name="chevron-down" size={18} />
                </RCard>
              </Pressable>
              <RInput
                error={accountError ?? undefined}
                hint={checking ? "Checking…" : accountName ?? undefined}
                inputMode="numeric"
                keyboardType="number-pad"
                label="Account number"
                maxLength={10}
                onChangeText={setAccountNumber}
                placeholder="10 digits"
                valid={Boolean(accountName)}
                value={accountNumber}
              />
              <BankSheet banks={status.banks} onClose={() => setBanksOpen(false)} onPick={setBank} open={banksOpen} />
            </>
          )}
          {error ? <RText color={colors.danger} variant="small">{error}</RText> : null}
          <RButton disabled={!ready} loading={busy} onPress={() => void review()} title="Continue" />
        </>
      )}
    </RScreen>
  );
}

function Way({ label, sub, hint, left, onPress }: { label: string; sub: string; hint: string; left: React.ReactNode; onPress: () => void }) {
  return (
    <Pressable accessibilityHint={hint} accessibilityLabel={`${label}, ${sub}`} accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.way, pressed ? styles.pressed : null]}>
      {left}
      <View style={styles.flex}>
        <RText variant="heading">{label}</RText>
        <RText color={colors.muted} variant="small">{sub}</RText>
      </View>
      <Ionicons color={colors.muted} name="chevron-forward" size={20} />
    </Pressable>
  );
}

function BankSheet({ open, banks, onPick, onClose }: { open: boolean; banks: { code: string; name: string }[]; onPick: (b: { code: string; name: string }) => void; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const [q, setQ] = useState("");
  const shown = banks.filter((b) => b.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Modal animationType="slide" onRequestClose={onClose} transparent visible={open}>
      <Pressable accessibilityLabel="Close" onPress={onClose} style={styles.backdrop}>
        <Pressable onPress={() => undefined} style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>
          <RText accessibilityRole="header" variant="heading">Bank</RText>
          <RInput autoCorrect={false} onChangeText={setQ} placeholder="Search" value={q} />
          <ScrollView keyboardShouldPersistTaps="handled" style={styles.bankList}>
            {shown.map((b, i) => (
              <Pressable
                accessibilityRole="button"
                key={b.code}
                onPress={() => {
                  onPick(b);
                  setQ("");
                  onClose();
                }}
                style={({ pressed }) => [styles.bankRow, i === shown.length - 1 ? null : styles.divider, pressed ? styles.pressed : null]}
              >
                <RText variant="body">{b.name}</RText>
              </Pressable>
            ))}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function Line({ label, value, last }: { label: string; value: string; last?: boolean }) {
  return (
    <View style={[styles.line, last ? null : styles.divider]}>
      <RText color={colors.muted} variant="small">{label}</RText>
      <RText numberOfLines={1} style={[styles.mono, styles.lineValue]} variant="smallBold">{value}</RText>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 12, paddingTop: 12, paddingBottom: 32 },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  flex: { flex: 1, minWidth: 0 },
  center: { textAlign: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  pressed: { opacity: 0.72 },
  line: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 9, gap: 12 },
  lineValue: { flexShrink: 1, textAlign: "right" },
  divider: { borderBottomWidth: 1, borderBottomColor: colors.line },
  mono: { fontVariant: ["tabular-nums"] },
  sendingCard: { padding: 20, borderRadius: 24, gap: 4, alignItems: "center" },
  big: { fontFamily: rider.fonts.display, fontSize: 40, lineHeight: 44, color: colors.orange, fontVariant: ["tabular-nums"] },
  doneCard: { alignItems: "center", gap: 8, paddingVertical: 24 },
  way: { flexDirection: "row", alignItems: "center", gap: 16, backgroundColor: colors.card, borderRadius: 22, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 18, paddingVertical: 20, minHeight: 112 },
  pair: { width: 60, height: 60 },
  pairA: { position: "absolute", left: 0, top: 4, borderRadius: 20, borderWidth: 3, borderColor: colors.card, backgroundColor: colors.card },
  pairB: { position: "absolute", right: 0, bottom: 4, borderRadius: 20, borderWidth: 3, borderColor: colors.card, backgroundColor: colors.card },
  nairaLogo: { width: 60, height: 60, borderRadius: 30, backgroundColor: "#008751", alignItems: "center", justifyContent: "center" },
  nairaSign: { color: "#FFFFFF", fontSize: 30, lineHeight: 36, fontWeight: "800" },
  backdrop: { flex: 1, backgroundColor: "rgba(13,13,13,0.5)", justifyContent: "flex-end" },
  sheet: { backgroundColor: colors.cream, borderTopLeftRadius: rider.radius.sheet, borderTopRightRadius: rider.radius.sheet, paddingHorizontal: rider.gutter, paddingTop: 20, gap: 8, maxHeight: "80%" },
  bankList: { flexGrow: 0 },
  bankRow: { paddingVertical: 14 },
});

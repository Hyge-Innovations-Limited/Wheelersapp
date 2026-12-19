import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import * as Crypto from "expo-crypto";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Linking, Pressable, StyleSheet, View } from "react-native";

import { OwnCoinDot, PickSheet } from "@/components/own-wallet-bits";
import { RBack, RButton, RCard, RInput, RLink, RScreen, RText, rider } from "@/components/rider/kit";
import { shortAddress } from "@/components/stellar-wallet-bits";
import type { OwnChain, OwnCoin, OwnSend } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { toUserMessage } from "@/lib/error-messages";
import { CHAIN_NAME, coinText, DECIMALS, fromUnits, maxSendable, NATIVE, toUnits } from "@/lib/own-wallet/amounts";
import { baseAddress, solanaAddress, stellarKey } from "@/lib/own-wallet/encode";
import { WalletLocked } from "@/lib/own-wallet/vault";
import { holdingLabel } from "@/lib/own-wallet/assets";
import { planSend, signAndSendPlan, signedIn, useOwnWallet, type SendPlan } from "@/lib/own-wallet/wallet";

const { colors } = rider;

const CHAINS: OwnChain[] = ["base", "solana", "stellar"];
const PLACEHOLDER: Record<OwnChain, string> = { stellar: "A Stellar address, G…", solana: "A Solana address", base: "A Base address, 0x…" };
const validAddress = (chain: OwnChain, text: string): string | null =>
  chain === "stellar" ? (stellarKey(text.trim()) ? text.trim() : null) : chain === "solana" ? solanaAddress(text) : baseAddress(text);

/**
 * Send USDC or the chain's own coin, on Stellar, Solana or Base. The phone
 * asks the network for its numbers, shows the fee (paid in that chain's own
 * coin, by the rider), then signs here after Face ID; the server only passes
 * the signed send on. One request id per send: asked twice, it is one send.
 */
export default function CryptoSendScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ chain?: string; coin?: string }>();
  const { getAccessToken } = useAuth();
  const query = useOwnWallet();
  const me = query.data;
  const wallet = me?.enabled ? me.wallet : null;
  // Opened from a coin's page: that coin on that network; else USDC on Base.
  const startChain = CHAINS.includes(params.chain as OwnChain) ? (params.chain as OwnChain) : "base";
  const [chain, setChain] = useState<OwnChain>(startChain);
  const [coin, setCoin] = useState<OwnCoin>(params.coin === NATIVE[startChain] ? NATIVE[startChain] : "USDC");
  const [picking, setPicking] = useState(false);
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [memo, setMemo] = useState("");
  const [requestId, setRequestId] = useState(() => Crypto.randomUUID());
  const [plan, setPlan] = useState<SendPlan | null>(null);
  const [done, setDone] = useState<OwnSend | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const row = wallet?.chains.find((c) => c.chain === chain);
  const native = NATIVE[chain];
  const decimals = DECIMALS[chain][coin] ?? 6;
  const nativeDecimals = DECIMALS[chain][native] ?? 6;
  const balanceOf = (c: OwnCoin) => BigInt(row?.coins.find((x) => x.coin === c)?.units ?? "0");
  const spendableNative = BigInt(row?.spendableNative ?? "0");
  const units = toUnits(amount, decimals);
  const address = validAddress(chain, to);
  const memoOk = !memo.trim() || /^\d{1,19}$/.test(memo.trim()) || new TextEncoder().encode(memo.trim()).length <= 28;
  const ready = Boolean(address) && units !== null && units > 0n && memoOk && address !== row?.address;

  const pick = (c: OwnChain, k: OwnCoin) => {
    if (c !== chain) setTo("");
    setChain(c);
    setCoin(k);
    setAmount("");
    setMemo("");
    setError(null);
  };

  const token = () => signedIn(getAccessToken);

  const review = async () => {
    if (!me?.enabled || !address || units === null) return;
    setBusy(true);
    setError(null);
    try {
      const { accessToken } = await token();
      const m = memo.trim();
      const p = await planSend(accessToken, { chain, coin, to: address, units, network: me.network, memo: chain === "stellar" && m ? (/^\d{1,19}$/.test(m) ? { type: "id", value: m } : { type: "text", value: m }) : undefined });
      // Enough of the coin, and enough of the chain's own coin for the fee (Stellar keeps some locked).
      const needNative = coin === native ? units + p.fee : p.fee;
      if (coin !== native && units > balanceOf(coin)) throw new Error(`You have ${coinText(balanceOf(coin), decimals)} ${coin} on ${CHAIN_NAME[chain]}.`);
      if (needNative > spendableNative) throw new Error(`Not enough ${native} for this and the network fee. Keep a little ${native} for fees.`);
      setPlan(p);
    } catch (e) {
      setError(toUserMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!plan || !me?.enabled || !row) return;
    setBusy(true);
    setError(null);
    try {
      const { accessToken, userId } = await token();
      setDone(await signAndSendPlan(accessToken, userId, plan, requestId, me.network, row.address));
      void query.refresh();
    } catch (e) {
      if (e instanceof WalletLocked && e.reason === "cancelled") return;
      setError(toUserMessage(e));
      // Whatever went wrong, this send is finished: a new try is a new send, with fresh network numbers.
      setPlan(null);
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
    const failed = done.status === "FAILED";
    const onItsWay = done.status === "SUBMITTED";
    return (
      <RScreen contentStyle={styles.container} scroll>
        {header(failed ? "Not sent" : onItsWay ? "On its way" : "Sent", false)}
        <RCard style={styles.doneCard}>
          {onItsWay ? <ActivityIndicator color={colors.orange} /> : (
            <Ionicons color={failed ? colors.danger : colors.green} name={failed ? "close-circle" : "checkmark-circle"} size={40} />
          )}
          <RText style={styles.center} variant="heading">
            {failed ? "It did not go through." : `${coinText(done.units, DECIMALS[done.chain][done.coin] ?? 6)} ${done.coin} to ${shortAddress(done.to, 4)}`}
          </RText>
        </RCard>
        {done.link ? <RLink color={colors.orangeText} onPress={() => void Linking.openURL(done.link!)} title={`View on ${CHAIN_NAME[done.chain]}`} /> : null}
        <RButton onPress={() => router.back()} title="Done" />
      </RScreen>
    );
  }

  if (plan) {
    return (
      <RScreen contentStyle={styles.container} scroll>
        {header("Confirm", false)}
        <RCard style={styles.sendingCard} tone="ink">
          <RText color={colors.onInkMuted} variant="small">You&apos;re sending</RText>
          <RText adjustsFontSizeToFit numberOfLines={1} style={styles.big}>{`${fromUnits(plan.units, decimals)} ${plan.coin}`}</RText>
        </RCard>
        <RCard>
          <Line label="To" value={shortAddress(plan.to, 6)} />
          <Line label="Network" value={CHAIN_NAME[plan.chain]} />
          {plan.memo ? <Line label="Memo" value={plan.memo.value} /> : null}
          {plan.opensAccount ? <Line label="Note" value="Opens their Stellar account" /> : null}
          {plan.opensUsdcAccount ? <Line label="Note" value="Opens their USDC account" /> : null}
          <Line label="Network fee" last value={`${fromUnits(plan.fee, nativeDecimals)} ${native}`} />
        </RCard>
        <RText color={colors.muted} style={styles.center} variant="small">Sent coins can&apos;t be brought back.</RText>
        {error ? <RText color={colors.danger} variant="small">{error}</RText> : null}
        <RButton loading={busy} onPress={() => void confirm()} title="Confirm" />
        <RButton disabled={busy} onPress={() => setPlan(null)} title="Cancel" variant="ghost" />
      </RScreen>
    );
  }

  return (
    <RScreen contentStyle={styles.container} scroll>
      {header("Send")}
      {!wallet || !row ? <RText color={colors.muted}>Your wallet is not ready yet.</RText> : (
        <>
          <Pressable accessibilityLabel={`Sending ${holdingLabel(coin, chain)}. Change`} accessibilityRole="button" onPress={() => setPicking(true)} style={({ pressed }) => [pressed ? styles.pressed : null]}>
            <RCard style={styles.assetCard}>
              <OwnCoinDot chain={coin === "USDC" ? chain : undefined} coin={coin} size={38} />
              <View style={styles.flex}>
                <RText variant="bodyBold">{holdingLabel(coin, chain)}</RText>
                <RText color={colors.muted} variant="small">{`${coinText(balanceOf(coin), decimals)} ${coin} · ${CHAIN_NAME[chain]} network`}</RText>
              </View>
              <Ionicons color={colors.muted} name="chevron-down" size={18} />
            </RCard>
          </Pressable>
          <PickSheet
            items={wallet.chains.flatMap((r) =>
              (["USDC", r.native] as OwnCoin[]).map((k) => ({
                key: `${r.chain}-${k}`,
                value: { chain: r.chain, coin: k },
                coin: k,
                chain: k === "USDC" ? r.chain : undefined,
                label: holdingLabel(k, r.chain),
                sub: `${CHAIN_NAME[r.chain]} network`,
                right: coinText(BigInt(r.coins.find((x) => x.coin === k)?.units ?? "0"), DECIMALS[r.chain][k] ?? 6),
              })),
            )}
            onClose={() => setPicking(false)}
            onPick={(v) => pick(v.chain, v.coin)}
            open={picking}
            title="Send"
          />
          <RInput autoCapitalize="none" autoCorrect={false} label="To" onChangeText={setTo} placeholder={PLACEHOLDER[chain]} value={to} />
          <RLink color={colors.orangeText} onPress={() => void Clipboard.getStringAsync().then((t) => setTo(t.trim()))} title="Paste" />
          {to.trim() && !address ? <RText color={colors.danger} variant="small">{`That is not a ${CHAIN_NAME[chain]} address.`}</RText> : null}
          <RInput
            hint={`${coinText(balanceOf(coin), decimals)} ${coin} in your wallet`}
            inputMode="decimal"
            keyboardType="decimal-pad"
            label={`Amount · ${coin}`}
            onChangeText={setAmount}
            placeholder="0"
            value={amount}
          />
          {coin === "USDC" ? (
            <RLink color={colors.orangeText} onPress={() => setAmount(fromUnits(balanceOf("USDC"), decimals))} title="Max" />
          ) : (
            // The chain's own coin: Max leaves a fee's worth (a rough one; the exact fee is shown next).
            <RLink color={colors.orangeText} onPress={() => setAmount(fromUnits(maxSendable(coin, chain, balanceOf(coin), spendableNative, roughFee(chain)), decimals))} title="Max" />
          )}
          {chain === "stellar" ? (
            <RInput autoCapitalize="none" autoCorrect={false} hint="Only if the exchange asks for one" label="Memo" onChangeText={setMemo} value={memo} />
          ) : null}
          {!memoOk ? <RText color={colors.danger} variant="small">The memo is too long (28 letters at most).</RText> : null}
          {error ? <RText color={colors.danger} variant="small">{error}</RText> : null}
          <RButton disabled={!ready} loading={busy} onPress={() => void review()} title="Continue" />
        </>
      )}
    </RScreen>
  );
}

/** A fee's worth kept back by Max on the chain's own coin (the exact fee is asked for on Continue). */
function roughFee(chain: OwnChain): bigint {
  return chain === "stellar" ? 100_000n : chain === "solana" ? 10_000n : 50_000_000_000_000n; // 0.01 XLM, 0.00001 SOL, 0.00005 ETH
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
  assetCard: { flexDirection: "row", alignItems: "center", gap: 12 },
  pressed: { opacity: 0.72 },
  line: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 9, gap: 12 },
  divider: { borderBottomWidth: 1, borderBottomColor: colors.line },
  mono: { fontVariant: ["tabular-nums"] },
  sendingCard: { padding: 20, borderRadius: 24, gap: 4, alignItems: "center" },
  big: { fontFamily: rider.fonts.display, fontSize: 40, lineHeight: 44, color: colors.orange, fontVariant: ["tabular-nums"] },
  doneCard: { alignItems: "center", gap: 10, paddingVertical: 24 },
});

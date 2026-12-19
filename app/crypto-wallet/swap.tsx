import { Ionicons } from "@expo/vector-icons";
import * as Crypto from "expo-crypto";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Linking, Pressable, StyleSheet, TextInput, View } from "react-native";

import { OwnCoinDot, PickSheet } from "@/components/own-wallet-bits";
import { RBack, RButton, RCard, RLink, RScreen, RText, rider } from "@/components/rider/kit";
import { nairaText } from "@/components/stellar-wallet-bits";
import type { OwnSend, OwnSwapQuote } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { toUserMessage } from "@/lib/error-messages";
import { CHAIN_NAME, coinText, DECIMALS, fromUnits, maxSendable, NATIVE, toUnits, type Chain, type Coin } from "@/lib/own-wallet/amounts";
import { holdingLabel, ngnPerCoin, SWAP_PAIRS } from "@/lib/own-wallet/assets";
import { WalletLocked } from "@/lib/own-wallet/vault";
import { quoteSwap, signAndSwap, signedIn, useOwnWallet } from "@/lib/own-wallet/wallet";

const { colors, fonts } = rider;
const CHAINS: Chain[] = ["base", "solana", "stellar"];
/** A price older than this is fetched again before signing (Solana's lasts about a minute). */
const FRESH_MS = 25_000;

/**
 * Swap (Timi, 19 Dec 2026): one coin for the other on the same network,
 * back into this wallet. USDC ⇄ ETH on Base (Uniswap), USDC ⇄ SOL on Solana
 * (Jupiter, main network only), USDC ⇄ XLM on Stellar. The price updates as
 * the rider types; at most 0.5% less than it, or the swap does not happen.
 * The rider's own coin pays the network fee; Wheelers takes no fee.
 */
export default function CryptoSwapScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ chain?: string; from?: string }>();
  const { getAccessToken } = useAuth();
  const query = useOwnWallet();
  const me = query.data;
  const wallet = me?.enabled ? me.wallet : null;
  const network = me?.enabled ? me.network : "test";

  const startChain = CHAINS.includes(params.chain as Chain) ? (params.chain as Chain) : "base";
  const startFrom = params.from === NATIVE[startChain] ? NATIVE[startChain] : "USDC";
  const [chain, setChain] = useState<Chain>(startChain);
  const [from, setFrom] = useState<Coin>(startFrom);
  const to: Coin = from === "USDC" ? NATIVE[chain] : "USDC";
  const [amount, setAmount] = useState("");
  const [quote, setQuote] = useState<{ q: OwnSwapQuote; at: number } | null>(null);
  const [pricing, setPricing] = useState(false);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<OwnSend | null>(null);
  const [requestId, setRequestId] = useState(() => Crypto.randomUUID());
  const asked = useRef(0);

  const row = wallet?.chains.find((c) => c.chain === chain);
  const native = NATIVE[chain];
  const fromDecimals = DECIMALS[chain][from] ?? 6;
  const toDecimals = DECIMALS[chain][to] ?? 6;
  const nativeDecimals = DECIMALS[chain][native] ?? 6;
  const balanceOf = (c: Coin) => BigInt(row?.coins.find((x) => x.coin === c)?.units ?? "0");
  const spendableNative = BigInt(row?.spendableNative ?? "0");
  const units = toUnits(amount, fromDecimals);
  const solanaOffHere = chain === "solana" && network === "test";
  const usdcOff = chain === "stellar" && row?.usdcReady === false;

  // The price follows the amount, a moment after typing stops.
  useEffect(() => {
    setQuote(null);
    setError(null);
    setPricing(false);
    const mine = ++asked.current;
    if (!units || units <= 0n || !wallet || solanaOffHere || usdcOff) return;
    const t = setTimeout(() => {
      setPricing(true);
      void (async () => {
        try {
          const { accessToken } = await signedIn(getAccessToken);
          if (!row) return;
          const q = await quoteSwap(accessToken, chain, from, units, { address: row.address, network });
          if (mine === asked.current) setQuote({ q, at: Date.now() });
        } catch (e) {
          if (mine === asked.current) setError(toUserMessage(e));
        } finally {
          if (mine === asked.current) setPricing(false);
        }
      })();
    }, 600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- units is derived from amount
  }, [amount, chain, from, Boolean(wallet), solanaOffHere, usdcOff]);

  const q = quote?.q ?? null;
  const room = solanaRoom(chain, from, balanceOf("USDC"));
  const fee = q ? BigInt(q.feeUnits) + room : 0n;
  const short =
    units !== null && units > 0n
      ? from !== native && units > balanceOf(from)
        ? `You have ${coinText(balanceOf(from), fromDecimals)} ${from} on ${CHAIN_NAME[chain]}.`
        : (from === native ? units + fee : fee) > spendableNative
          ? `Not enough ${native} for this and the network fee. Keep a little ${native} for fees.`
          : null
      : null;
  const ready = Boolean(q) && !short && !pricing && !busy;
  const toNgn = wallet && q ? (ngnPerCoin(wallet.chains, to) ?? null) : null;

  const flip = () => {
    setFrom(to);
    setAmount("");
  };

  const swap = async () => {
    if (!quote || !me?.enabled || !row) return;
    setBusy(true);
    setError(null);
    try {
      const { accessToken, userId } = await signedIn(getAccessToken);
      if (Date.now() - quote.at > FRESH_MS) {
        // An old price is never signed: show the new one first.
        const fresh = await quoteSwap(accessToken, chain, from, BigInt(quote.q.inUnits), { address: row.address, network: me.network });
        setQuote({ q: fresh, at: Date.now() });
        setError("The price was updated. Check it and tap Swap again.");
        return;
      }
      setDone(await signAndSwap(accessToken, userId, quote.q, requestId, me.network, row.address));
      void query.refresh();
    } catch (e) {
      if (e instanceof WalletLocked && e.reason === "cancelled") return;
      setError(toUserMessage(e));
      setQuote(null);
      setRequestId(Crypto.randomUUID());
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    const failed = done.status === "FAILED";
    const onItsWay = done.status === "SUBMITTED";
    return (
      <RScreen contentStyle={styles.container} scroll>
        <RText accessibilityRole="header" variant="title">{failed ? "Not swapped" : onItsWay ? "On its way" : "Swapped"}</RText>
        <RCard style={styles.doneCard}>
          {onItsWay ? <ActivityIndicator color={colors.orange} /> : (
            <Ionicons color={failed ? colors.danger : colors.green} name={failed ? "close-circle" : "checkmark-circle"} size={40} />
          )}
          <RText style={styles.center} variant="heading">
            {failed ? "It did not go through. Your coins have not moved." : `${coinText(done.units, fromDecimals)} ${done.coin} for at least ${coinText(done.toUnits ?? "0", toDecimals)} ${done.toCoin ?? to}`}
          </RText>
        </RCard>
        {done.link ? <RLink color={colors.orangeText} onPress={() => void Linking.openURL(done.link!)} title={`View on ${CHAIN_NAME[done.chain]}`} /> : null}
        <RButton onPress={() => router.back()} title="Done" />
      </RScreen>
    );
  }

  const pairs = SWAP_PAIRS.map((p) => {
    const r = wallet?.chains.find((c) => c.chain === p.chain);
    const have = BigInt(r?.coins.find((x) => x.coin === p.from)?.units ?? "0");
    const off = p.chain === "solana" && network === "test";
    return {
      key: `${p.chain}-${p.from}`,
      value: p,
      coin: p.from,
      chain: p.from === "USDC" ? p.chain : undefined,
      label: `${holdingLabel(p.from, p.chain)} → ${p.to}`,
      sub: off ? "Main network only" : `${CHAIN_NAME[p.chain]}`,
      right: coinText(have, DECIMALS[p.chain][p.from] ?? 6),
      disabled: off,
    };
  });

  return (
    <RScreen contentStyle={styles.container} scroll>
      <View style={styles.header}>
        <RBack />
        <RText accessibilityRole="header" style={styles.flex} variant="title">Swap</RText>
      </View>
      {!wallet || !row ? <RText color={colors.muted}>Your wallet is not ready yet.</RText> : (
        <>
          <View>
            <RCard style={styles.side}>
              <View style={styles.sideHead}>
                <RText color={colors.muted} variant="smallBold">You pay</RText>
                <RText color={colors.muted} variant="small">{`${CHAIN_NAME[chain]} network`}</RText>
              </View>
              <View style={styles.sideRow}>
                <TextInput
                  accessibilityLabel={`Amount of ${from}`}
                  inputMode="decimal"
                  keyboardType="decimal-pad"
                  maxFontSizeMultiplier={1.2}
                  onChangeText={setAmount}
                  placeholder="0"
                  placeholderTextColor={colors.line}
                  style={styles.input}
                  value={amount}
                />
                <Pressable accessibilityLabel={`Pay with ${from}. Change`} accessibilityRole="button" onPress={() => setPicking(true)} style={styles.chip}>
                  <OwnCoinDot chain={from === "USDC" ? chain : undefined} coin={from} size={26} />
                  <RText variant="bodyBold">{from}</RText>
                  <Ionicons color={colors.ink} name="chevron-down" size={14} />
                </Pressable>
              </View>
              <View style={styles.sideHead}>
                <RText color={colors.muted} variant="small">{`Balance ${coinText(balanceOf(from), fromDecimals)} ${from}`}</RText>
                <RLink
                  color={colors.orangeText}
                  onPress={() => setAmount(fromUnits(from === native ? maxSendable(from, chain, balanceOf(from), spendableNative, roughFee(chain) + room) : balanceOf(from), fromDecimals))}
                  title="Max"
                />
              </View>
            </RCard>

            <Pressable accessibilityLabel={`Swap the other way: ${to} to ${from}`} accessibilityRole="button" onPress={flip} style={styles.flip}>
              <Ionicons color={colors.ink} name="swap-vertical" size={20} />
            </Pressable>

            <RCard style={[styles.side, styles.sideTo]}>
              <View style={styles.sideHead}>
                <RText color={colors.muted} variant="smallBold">You get about</RText>
                {toNgn && q ? <RText color={colors.muted} variant="small">{nairaText((Number(BigInt(q.outUnits)) / 10 ** toDecimals) * toNgn)}</RText> : null}
              </View>
              <View style={styles.sideRow}>
                {pricing ? <ActivityIndicator color={colors.orange} style={styles.flex} /> : (
                  <RText adjustsFontSizeToFit numberOfLines={1} style={[styles.input, q ? null : { color: colors.line }]}>{q ? coinText(q.outUnits, toDecimals) : "0"}</RText>
                )}
                <View style={styles.chip}>
                  <OwnCoinDot chain={to === "USDC" ? chain : undefined} coin={to} size={26} />
                  <RText variant="bodyBold">{to}</RText>
                </View>
              </View>
            </RCard>
          </View>

          {solanaOffHere ? <RText color={colors.muted} variant="small">Swaps on Solana work on the main network only.</RText> : null}
          {usdcOff ? <RText color={colors.muted} variant="small">Switch on USDC on Stellar first (on your wallet&apos;s home).</RText> : null}

          {q ? (
            <RCard>
              <Line label="Price" value={`1 ${from} ≈ ${rate(q, fromDecimals, toDecimals)} ${to}`} />
              <Line label="You get at least" value={`${coinText(q.minOutUnits, toDecimals)} ${to}`} />
              <Line label="Network fee" value={`≈ ${coinText(BigInt(q.feeUnits), nativeDecimals, 8)} ${native}`} />
              <Line label="Wheelers fee" last value="None" />
            </RCard>
          ) : null}

          {short ? <RText color={colors.danger} variant="small">{short}</RText> : null}
          {error ? <RText color={colors.danger} variant="small">{error}</RText> : null}
          <RButton disabled={!ready} loading={busy} onPress={() => void swap()} title="Swap" />
          <PickSheet
            items={pairs}
            onClose={() => setPicking(false)}
            onPick={(p) => {
              setChain(p.chain);
              setFrom(p.from);
              setAmount("");
            }}
            open={picking}
            title="Swap from"
          />
        </>
      )}
    </RScreen>
  );
}

/** How much of `to` one whole `from` buys, at this quote. */
function rate(q: OwnSwapQuote, fromDecimals: number, toDecimals: number): string {
  const inN = Number(BigInt(q.inUnits)) / 10 ** fromDecimals;
  const outN = Number(BigInt(q.outUnits)) / 10 ** toDecimals;
  if (!inN) return "—";
  const r = outN / inN;
  return r.toLocaleString("en-NG", { maximumFractionDigits: r >= 100 ? 2 : r >= 1 ? 4 : 8 });
}

/**
 * Solana: a Jupiter swap opens a wrapped-SOL account for the swap (0.00204 SOL,
 * back at the end) and, the first time, the rider's USDC account (0.00204 SOL,
 * kept). Not in the fee, but the SOL must be there or the swap fails on the
 * network and still costs its fee.
 */
function solanaRoom(chain: Chain, from: Coin, usdc: bigint): bigint {
  if (chain !== "solana") return 0n;
  return from === "SOL" && usdc === 0n ? 4_080_000n : 2_040_000n;
}

/** A fee's worth kept back by Max on the network's own coin (the exact fee shows with the price). */
function roughFee(chain: Chain): bigint {
  return chain === "stellar" ? 100_000n : chain === "solana" ? 3_000_000n : 200_000_000_000_000n; // 0.01 XLM, 0.003 SOL, 0.0002 ETH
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
  container: { gap: 14, paddingTop: 12, paddingBottom: 32 },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  flex: { flex: 1, minWidth: 0 },
  center: { textAlign: "center" },
  side: { gap: 10, paddingVertical: 16 },
  sideTo: { marginTop: 6, backgroundColor: colors.tint, borderColor: colors.tint },
  sideHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, minHeight: 24 },
  sideRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  input: { flex: 1, minWidth: 0, fontFamily: fonts.display, fontSize: 34, lineHeight: 40, color: colors.ink, padding: 0, fontVariant: ["tabular-nums"] },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 6, paddingRight: 10, height: 40, borderRadius: 20, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line },
  flip: {
    position: "absolute",
    alignSelf: "center",
    top: "50%",
    marginTop: -22,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.orange,
    borderWidth: 4,
    borderColor: colors.cream,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 2,
  },
  line: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 9, gap: 12 },
  divider: { borderBottomWidth: 1, borderBottomColor: colors.line },
  mono: { fontVariant: ["tabular-nums"] },
  doneCard: { alignItems: "center", gap: 10, paddingVertical: 24 },
});

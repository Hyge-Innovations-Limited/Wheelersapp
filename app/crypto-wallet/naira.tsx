import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, Animated, Pressable, StyleSheet, TextInput, View } from "react-native";

import { DepositRing } from "@/components/naira-activity";
import { OwnCoinDot } from "@/components/own-wallet-bits";
import { RBack, RButton, RCard, RInput, RScreen, RText, rider } from "@/components/rider/kit";
import { useCopy } from "@/components/stellar-bits";
import { naira } from "@/constants/rider-theme";
import { getAccessTokenWithRetry } from "@/lib/access-token";
import { confirmNairaNin, createNairaOrder, getNairaOrder, orderNairaQuote, quoteNaira, type NairaCoin, type NairaOrder, type NairaQuote } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { clock, coinsFor, getFor, holdLeft, keepNaira, NAIRA_CHIPS, nairaErrorText, nairaGets, nairaPhase, ngnExact, openActivityNext, ninOk, orderStepText, shortAddress, useNairaDeposit, walletUnlockText } from "@/lib/naira-deposit";
import { finishNaira } from "@/lib/naira-finish";
import type { ChainKeys } from "@/lib/own-wallet/keys";
import { unlock, WalletLocked } from "@/lib/own-wallet/vault";
import { enableStellarUsdcWith, signedIn, useOwnWallet } from "@/lib/own-wallet/wallet";

const { colors, fonts } = rider;
const coins = (n: number, coin: string) => `${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${coin}`;
const whole = (n: number) => `₦${Math.round(n).toLocaleString("en-NG")}`;
const USDC_SWITCH_FAILED = "USDC couldn't be switched on: it needs 0.5 XLM free in your wallet. Pick XLM, or add a little XLM first.";
const HOLD_S = 60;

/**
 * Add with naira (Timi, 21 Dec 2026; design canvas "Add with naira"). Type the naira, see what you get and one
 * price with every fee in, held a minute; Face ID once; transfer to the account shown; the coins land. A new wallet
 * gets XLM that opens it and this phone swaps it to what was shown (finish steps, with the keys from that Face ID
 * while the screen is open). Wheelers never holds the naira or the coins.
 */
export default function NairaDepositScreen() {
  const router = useRouter();
  const { getAccessToken } = useAuth();
  const query = useNairaDeposit();
  const own = useOwnWallet();
  const s = query.data?.enabled ? query.data : null;
  const v2 = Boolean(s?.quote);
  const [nin, setNin] = useState("");
  const [coin, setCoin] = useState<NairaCoin>("USDC");
  const [amount, setAmount] = useState("10000");
  const [held, setHeld] = useState<(NairaQuote & { key: string }) | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyText, setBusyText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<NairaOrder | null>(null);
  const params = useLocalSearchParams<{ id?: string }>();
  const [finishing, setFinishing] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(Date.now());
  const keysRef = useRef<ChainKeys | null>(null);
  const quoteSeq = useRef(0);
  const { copied, copy } = useCopy();

  const shown = order ?? (s?.order && s.order.id !== dismissed ? s.order : null) ?? (s?.finishing && s.finishing.id !== dismissed ? s.finishing : null);
  const phase = shown ? nairaPhase(shown, nowMs) : null;
  const ownStellar = own.data?.enabled ? own.data.wallet?.chains.find((c) => c.chain === "stellar")?.address ?? null : null;
  const token = async () => {
    const t = await getAccessTokenWithRetry(getAccessToken);
    if (!t) throw new Error("Please sign in again.");
    return t;
  };
  // Opened from Activity: that deposit, as it stands now.
  useEffect(() => {
    const id = typeof params.id === "string" && /^[0-9a-f-]{36}$/i.test(params.id) ? params.id : null;
    if (!id) return;
    void (async () => {
      try {
        setOrder(await getNairaOrder({ accessToken: await token(), id }));
      } catch {
        // the screen shows the form; Activity still has it
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id]);

  // Continue: no waiting here; the wallet opens on Activity, where the deposit's ring turns green when it lands.
  const leave = () => {
    openActivityNext.current = true;
    keysRef.current = null;
    if (router.canDismiss()) router.dismissTo("/rider/wallet" as Href);
    else router.replace("/rider/wallet" as Href);
  };

  // Keys leave memory with the screen.
  useEffect(() => () => { keysRef.current = null; }, []);

  const ngn = Number(amount.replace(/[^\d.]/g, ""));
  const choices = s ? s.coins ?? [{ coin: "USDC" as const, chain: "stellar" as const, rate: s.rate }] : [];
  const rate = choices.find((x) => x.coin === coin)?.rate ?? null;
  const minNgn = s ? (v2 ? s.quote?.minNgn ?? null : s.minNgn ?? null) : null;
  const tooLow = ngn > 0 && minNgn !== null && ngn < minNgn;
  // A held price counts only for what is on screen now (the coin and naira it was asked for).
  const key = `${coin}:${ngn}`;
  const quote = held && held.key === key ? held : null;
  const tooHigh = s ? (quote ? quote.payNgn : ngn) > s.leftTodayNgn : false;
  const usdcOff = s ? s.step === "usdc" || s.stellar?.usdcOn === false : false;
  const left = quote ? holdLeft(quote.expiresAt, nowMs) : 0;

  // One clock for the held price, the transfer time and the polling.
  useEffect(() => {
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  // A price for what is typed: asked half a second after typing stops, and again when the held one runs out.
  const askQuote = async () => {
    if (!v2 || !s || s.step !== "ready" || !(ngn > 0) || tooLow || !rate) {
      ++quoteSeq.current;
      setQuoting(false);
      return;
    }
    const seq = ++quoteSeq.current;
    const askedFor = key;
    setQuoting(true);
    try {
      const q = await quoteNaira({ accessToken: await token(), coin, amountNgn: ngn });
      if (seq === quoteSeq.current) {
        setHeld({ ...q, key: askedFor });
        setError(null);
      }
    } catch (e) {
      if (seq === quoteSeq.current) setError(nairaErrorText(e));
    } finally {
      if (seq === quoteSeq.current) setQuoting(false);
    }
  };
  useEffect(() => {
    if (shown) return;
    // Typing: the price is asked once typing stops; what you get shows at once.
    const t = setTimeout(() => void askQuote(), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coin, ngn, v2, s?.step, Boolean(shown)]);
  useEffect(() => {
    if (quote && left === 0 && !busy && !shown) void askQuote();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left === 0]);

  // An open order: ask how it stands every 10 s.
  useEffect(() => {
    if (!shown || phase === "done" || phase === "ended") return;
    const look = setInterval(() => {
      void (async () => {
        try {
          setOrder(await getNairaOrder({ accessToken: await token(), id: shown.id }));
        } catch {
          // the next look tries again
        }
      })();
    }, 10_000);
    return () => clearInterval(look);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown?.id, phase]);

  // Delivered with steps left for this phone: run them with the keys from Continue (no second Face ID).
  const runFinish = async (o: NairaOrder, keys: ChainKeys) => {
    if (finishing) return;
    setFinishing(true);
    setError(null);
    try {
      setOrder(await finishNaira(await token(), keys, o));
      void query.refresh?.();
    } catch (e) {
      setError(nairaErrorText(e));
    } finally {
      setFinishing(false);
    }
  };
  useEffect(() => {
    if (shown?.finish && keysRef.current && !finishing && !error) void runFinish(shown, keysRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown?.id, shown?.finish?.step, shown?.finishState]);

  const openKeys = async (): Promise<{ accessToken: string; keys: ChainKeys } | null> => {
    const { accessToken, userId } = await signedIn(getAccessToken);
    try {
      const keys = await unlock(userId, "Confirm your wallet");
      keysRef.current = keys;
      return { accessToken, keys };
    } catch (e) {
      if (!(e instanceof WalletLocked && e.reason === "cancelled")) setError(walletUnlockText(e instanceof WalletLocked ? e.reason : null));
      return null;
    }
  };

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

  // Face ID once: the address this phone's words make goes with the order; USDC is switched on first when needed.
  const start = async () => {
    if (!s || tooLow || tooHigh || (v2 ? !quote || left === 0 : !coinsFor(ngn, rate, s.feeNgn))) return;
    setBusy(true);
    setError(null);
    try {
      const opened = await openKeys();
      if (!opened) return;
      const { accessToken, keys } = opened;
      if (coin === "USDC" && (v2 ? quote?.needsUsdc : usdcOff)) {
        setBusyText("Switching on USDC…");
        const move = await enableStellarUsdcWith(accessToken, keys, "main").catch(() => null);
        if (!move || move.status === "FAILED") {
          setError(USDC_SWITCH_FAILED);
          return;
        }
      }
      setBusyText("Getting your account…");
      const make = () => (v2 && quote
        ? orderNairaQuote({ accessToken, quoteId: quote.quoteId, walletAddress: keys.stellar.address })
        : createNairaOrder({ accessToken, coin, amountNgn: ngn, walletAddress: keys.stellar.address }));
      let made: NairaOrder;
      try {
        made = await make();
      } catch (e) {
        const code = (e as { code?: string } | null)?.code;
        if (code === "QUOTE_EXPIRED" || code === "RATE_CHANGED") {
          setError(nairaErrorText(e));
          void askQuote();
          return;
        }
        if (code !== "NEED_USDC") throw e;
        // USDC was just switched on: the network can take a moment to show it.
        await new Promise((r) => setTimeout(r, 4000));
        made = await make();
      }
      setOrder(made);
      void query.refresh?.();
    } catch (e) {
      setError(nairaErrorText(e));
    } finally {
      setBusy(false);
      setBusyText(null);
    }
  };

  const finishWithFaceId = async () => {
    if (!shown) return;
    const opened = await openKeys().catch(() => null);
    if (opened) await runFinish(shown, opened.keys);
  };

  const header = (title: string) => (
    <View style={styles.header}>
      <RBack onPress={() => router.back()} />
      <RText accessibilityRole="header" style={styles.flex} variant="title">{title}</RText>
    </View>
  );

  if (query.loading && !query.data) {
    return <RScreen contentStyle={styles.container}>{header("Add with naira")}<ActivityIndicator color={colors.orange} /></RScreen>;
  }
  if (!query.data) {
    return (
      <RScreen contentStyle={styles.container}>
        {header("Add with naira")}
        <RText color={colors.muted}>{nairaErrorText(query.error)}</RText>
        <RButton onPress={() => void query.refresh?.()} title="Try again" variant="ghost" />
      </RScreen>
    );
  }
  if (!s) {
    return <RScreen contentStyle={styles.container}>{header("Add with naira")}<RText color={colors.muted}>Naira deposits aren&apos;t available yet.</RText></RScreen>;
  }

  // ── An order ──
  if (shown && phase) {
    const gets = nairaGets(shown);
    const timeLeft = holdLeft(shown.expiresAt, nowMs);

    if (phase === "pay") {
      const copyRow = (label: string, value: string, copyText: string, key: string, big: boolean) => (
        <Pressable
          accessibilityHint="Copies it"
          accessibilityLabel={`${label}: ${value}`}
          onPress={() => void copy(copyText, key)}
          style={({ pressed }) => [styles.copyRow, pressed ? styles.pressed : null]}
        >
          <View style={styles.flex}>
            <RText color={colors.muted} variant="small">{label}</RText>
            <RText numberOfLines={1} selectable style={big ? styles.accountNumber : styles.amountBig}>{value}</RText>
          </View>
          <View style={[styles.copyChip, copied === key ? styles.copyChipOn : null]}>
            <Ionicons color={copied === key ? colors.green : colors.orangeText} name={copied === key ? "checkmark" : "copy-outline"} size={16} />
            <RText color={copied === key ? colors.green : colors.orangeText} variant="smallBold">{copied === key ? "Copied" : "Copy"}</RText>
          </View>
        </Pressable>
      );
      const spaced = shown.accountNumber.replace(/^(\d{3})(\d{3})(\d+)$/, "$1 $2 $3");
      return (
        <RScreen contentStyle={styles.container} scroll>
          {header("Transfer")}
          <View style={styles.timePill}>
            <Ionicons color={colors.orangeText} name="time-outline" size={16} />
            <RText color={colors.orangeText} style={styles.tabular} variant="smallBold">{clock(timeLeft)} left</RText>
          </View>
          <View style={styles.stateHead}>
            <RText variant="display">Transfer {ngnExact(shown.amountNgn)}</RText>
            <RText color={colors.muted}>From any Nigerian bank app. Send the exact amount.</RText>
          </View>
          <RCard style={styles.bankCard}>
            <View style={styles.bankHead}>
              <View style={styles.bankIcon}><Ionicons color={colors.ink} name="business-outline" size={20} /></View>
              <View style={styles.flex}>
                <RText variant="bodyBold">{shown.bankName}</RText>
                <RText color={colors.muted} numberOfLines={1} variant="small">{shown.accountName}</RText>
              </View>
            </View>
            {copyRow("Account number", spaced, shown.accountNumber, "account", true)}
            <View style={styles.divider} />
            {copyRow("Amount", ngnExact(shown.amountNgn), String(shown.amountNgn), "amount", false)}
          </RCard>
          <View style={styles.toWallet}>
            <OwnCoinDot chain="stellar" coin={gets.coin as NairaCoin} size={26} />
            <RText variant="bodyBold">{coins(gets.amount, gets.coin)} to your wallet</RText>
          </View>
          <View style={styles.footer}>
            <RButton onPress={leave} title="Continue" />
            <RText color={colors.muted} style={styles.center} variant="small">Track it in Activity. Your wallet is credited when it lands.</RText>
          </View>
        </RScreen>
      );
    }

    if (phase === "adding") {
      const delivered = shown.step === "done";
      const needsFaceId = delivered && Boolean(shown.finish) && !keysRef.current && !finishing;
      const stepRow = (state: "done" | "now" | "later", title: string, sub?: string) => (
        <View style={styles.stepRow}>
          {state === "later" ? <View style={styles.stepDot} /> : <DepositRing size={28} tone={state === "done" ? "done" : "processing"} />}
          <View style={styles.flex}>
            <RText color={state === "later" ? colors.muted : colors.ink} variant="bodyBold">{title}</RText>
            {sub ? <RText color={colors.muted} variant="small">{sub}</RText> : null}
          </View>
        </View>
      );
      return (
        <RScreen contentStyle={styles.container} scroll>
          {header(`Adding your ${gets.coin}`)}
          <View style={styles.addingHead}>
            <OwnCoinDot chain="stellar" coin={gets.coin as NairaCoin} size={64} />
            <RText style={styles.center} variant="display">Adding {coins(gets.amount, gets.coin)}</RText>
            <RText color={colors.muted} style={styles.center}>Keep Wheelers open for a moment.</RText>
          </View>
          <RCard style={styles.steps}>
            {stepRow("done", "Transfer received", ngnExact(shown.amountNgn))}
            {stepRow("now", "Adding to your wallet", "Usually under a minute")}
            {stepRow("later", "Done")}
          </RCard>
          {error ? <RText color={colors.danger} style={styles.center} variant="small">{error}</RText> : null}
          {needsFaceId || (error && delivered && shown.finish) ? (
            <RButton loading={finishing} onPress={() => void finishWithFaceId()} title="Continue with Face ID" />
          ) : null}
          {needsFaceId ? null : <RButton onPress={leave} title="Continue" variant="ghost" />}
        </RScreen>
      );
    }

    if (phase === "done") {
      const isShort = shown.finishState === "SHORT";
      return (
        <RScreen contentStyle={styles.container} scroll>
          {header(`${gets.coin} added`)}
          <View style={styles.addingHead}>
            <View style={styles.doneTick}><Ionicons color={colors.card} name="checkmark" size={40} /></View>
            <RText style={[styles.center, styles.bigFigure]}>+{coins(gets.amount, gets.coin)}</RText>
            <RText color={colors.muted} style={styles.center}>{isShort ? "The last bit arrives shortly." : "Added to your wallet"}</RText>
          </View>
          <RCard style={styles.payCard}>
            <View style={styles.payRow}><RText color={colors.muted} variant="small">You paid</RText><RText variant="bodyBold">{ngnExact(shown.amountNgn)}</RText></View>
            <View style={styles.payRow}><RText color={colors.muted} variant="small">Network</RText><RText variant="bodyBold">Stellar</RText></View>
            <View style={styles.payRow}><RText color={colors.muted} variant="small">Wallet</RText><RText variant="bodyBold">{shortAddress(shown.walletAddress)}</RText></View>
          </RCard>
          <RButton onPress={() => { setDismissed(shown.id); setOrder(null); keysRef.current = null; router.back(); }} title="Done" />
        </RScreen>
      );
    }

    const words = orderStepText(shown.step === "pay" ? "expired" : shown.step, gets.coin);
    return (
      <RScreen contentStyle={styles.container} scroll>
        {header("Add with naira")}
        <RCard style={styles.blocked}>
          <Ionicons color={colors.orange} name="alert-circle-outline" size={40} />
          <RText style={styles.center} variant="heading">{words.title}</RText>
          <RText color={colors.muted} style={styles.center}>{words.sub}</RText>
        </RCard>
        <RButton onPress={() => { setDismissed(shown.id); setOrder(null); void query.refresh?.(); }} title="Start a new deposit" />
      </RScreen>
    );
  }

  // ── What is missing first ──
  const blocked = (icon: keyof typeof Ionicons.glyphMap, title: string, sub: string, action?: { title: string; onPress: () => void }) => (
    <RScreen contentStyle={styles.container}>
      {header("Add with naira")}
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
        {header("Add with naira")}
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
  if (s.stellar?.started === false && !(v2 && s.quote?.newWallet)) {
    return blocked("planet-outline", "Start your Stellar wallet", "It starts when 1 XLM arrives. Send XLM to it from another wallet first.", { title: "Receive crypto", onPress: () => router.back() });
  }

  // ── Add with naira: what you add, what you get, one price ──
  // What you get shows at once (worked out here the way the server does); the price waits for the server.
  const getAmount = v2 ? quote?.get ?? (getFor(ngn, rate) || null) : coinsFor(ngn, rate, s.feeNgn) || null;
  const payNgn = v2 ? quote?.payNgn ?? null : ngn > 0 ? ngn : null;
  const pricing = v2 && ngn > 0 && !tooLow && Boolean(rate) && !error && (!quote || left === 0);
  // The held price ran out and a new one is on its way: keep the old figure, a little faded, until it lands.
  const renewing = v2 && Boolean(quote) && left === 0;
  const hint = error ?? (tooHigh ? `You can add up to ${naira(s.leftTodayNgn)} today.` : tooLow && minNgn ? `The least is ${whole(minNgn)}.` : null);
  const ready = Boolean(getAmount && payNgn && !tooLow && !tooHigh && rate && (!v2 || left > 0));
  return (
    <RScreen contentStyle={styles.container} scroll>
      {header("Add with naira")}
      <View accessibilityRole="radiogroup" style={styles.segment}>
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
              style={({ pressed }) => [styles.segmentItem, on ? styles.segmentOn : null, off ? styles.coinOff : null, pressed ? styles.pressed : null]}
            >
              <OwnCoinDot coin={c.coin} size={22} />
              <RText color={on ? colors.card : colors.ink} variant="bodyBold">{c.coin}</RText>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.addBox}>
        <RText color={colors.muted} variant="small">You add</RText>
        <View style={styles.amountRow}>
          <RText style={styles.amountSign}>₦</RText>
          <TextInput
            accessibilityLabel="Amount in naira"
            keyboardType="number-pad"
            maxLength={9}
            onChangeText={(t) => { setAmount(t.replace(/\D/g, "")); setError(null); }}
            placeholder="0"
            placeholderTextColor={colors.line}
            style={styles.amountInput}
            value={amount ? Number(amount).toLocaleString("en-NG") : ""}
          />
        </View>
        <View style={styles.chips}>
          {NAIRA_CHIPS.map((n) => {
            const on = ngn === n;
            return (
              <Pressable
                accessibilityLabel={naira(n)}
                key={n}
                onPress={() => { setAmount(String(n)); setError(null); }}
                style={({ pressed }) => [styles.chip, on ? styles.chipOn : null, pressed ? styles.pressed : null]}
              >
                <RText color={on ? colors.orangeText : colors.ink} variant="smallBold">₦{n / 1000}k</RText>
              </Pressable>
            );
          })}
        </View>
        {hint ? <RText color={error ? colors.danger : colors.orangeText} style={styles.center} variant="small">{hint}</RText> : null}
      </View>

      <RCard style={styles.getCard}>
        <View style={styles.getRow}>
          <OwnCoinDot chain="stellar" coin={coin} size={40} />
          <View style={styles.flex}>
            <RText color={colors.muted} variant="small">You get</RText>
            <RText style={styles.tabular} variant="figure">{getAmount ? coins(getAmount, coin) : "—"}</RText>
          </View>
          <View style={styles.netPill}><RText color={colors.muted} variant="caption">Stellar</RText></View>
        </View>
        <View style={styles.divider} />
        <View style={styles.payRow}>
          <View>
            <RText variant="bodyBold">You pay</RText>
            <RText color={colors.muted} variant="small">All fees included</RText>
          </View>
          {payNgn ? (
            <RText style={[styles.tabular, renewing ? styles.faded : null]} variant="figure">{ngnExact(payNgn)}</RText>
          ) : pricing ? (
            <Shimmer height={24} width={112} />
          ) : (
            <RText color={colors.muted} variant="figure">—</RText>
          )}
        </View>
      </RCard>

      {v2 && (quote || pricing) ? (
        <View accessibilityLabel={quote && left > 0 ? `Price held for ${left} seconds` : "Getting your price"} accessibilityLiveRegion="polite" style={styles.hold}>
          <View style={styles.holdTrack}><View style={[styles.holdFill, { width: `${quote ? Math.min(100, (left / HOLD_S) * 100) : 0}%` }]} /></View>
          <RText color={colors.muted} style={styles.tabular} variant="small">{quote && left > 0 ? `Price held ${clock(left)}` : quoting || pricing ? "Getting your price…" : ""}</RText>
        </View>
      ) : null}

      <RButton disabled={!ready || busy} loading={busy} onPress={() => void start()} title={busyText ?? "Continue"} />
      {ownStellar ? <RText color={colors.muted} style={styles.center} variant="small">To your wallet {shortAddress(ownStellar)}</RText> : null}
    </RScreen>
  );
}

/** A soft pulse where a figure is on its way (still under reduce motion). */
function Shimmer({ width, height }: { width: number; height: number }) {
  const pulse = useRef(new Animated.Value(0.45)).current;
  useEffect(() => {
    let loop: Animated.CompositeAnimation | null = null;
    let live = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (!live || reduce) return;
      loop = Animated.loop(
        Animated.sequence([
          Animated.timing(pulse, { toValue: 1, duration: 650, useNativeDriver: true }),
          Animated.timing(pulse, { toValue: 0.45, duration: 650, useNativeDriver: true }),
        ]),
      );
      loop.start();
    });
    return () => {
      live = false;
      loop?.stop();
    };
  }, [pulse]);
  return <Animated.View accessibilityLabel="Loading" style={{ width, height, borderRadius: 8, backgroundColor: colors.tint, opacity: pulse }} />;
}

const styles = StyleSheet.create({
  container: { gap: 16, paddingTop: 12, paddingBottom: 32 },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  flex: { flex: 1, minWidth: 0 },
  center: { textAlign: "center" },
  tabular: { fontVariant: ["tabular-nums"] },
  faded: { opacity: 0.5 },
  pressed: { opacity: 0.72 },
  blocked: { alignItems: "center", gap: 10, paddingVertical: 24 },
  stateHead: { gap: 6 },
  coinOff: { opacity: 0.45 },
  segment: { flexDirection: "row", padding: 4, borderRadius: 999, backgroundColor: colors.tint },
  segmentItem: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 44, borderRadius: 999 },
  segmentOn: { backgroundColor: colors.ink },
  addBox: { alignItems: "center", gap: 8, paddingVertical: 8 },
  amountRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", maxWidth: "100%" },
  amountSign: { fontFamily: fonts.display, fontSize: 36, lineHeight: 52, color: colors.muted },
  amountInput: { fontFamily: fonts.display, fontSize: 48, lineHeight: 56, color: colors.ink, minWidth: 60, paddingVertical: 0, fontVariant: ["tabular-nums"], letterSpacing: -1.5 },
  chips: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8 },
  chip: { minHeight: 36, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card, alignItems: "center", justifyContent: "center" },
  chipOn: { borderColor: colors.orange, backgroundColor: colors.orangeSoft },
  getCard: { gap: 6, paddingVertical: 14, borderRadius: 22 },
  getRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56 },
  netPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: colors.tint },
  payRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, minHeight: 48 },
  payCard: { gap: 2, paddingVertical: 8 },
  hold: { flexDirection: "row", alignItems: "center", gap: 10 },
  holdTrack: { flex: 1, height: 4, borderRadius: 2, backgroundColor: colors.line, overflow: "hidden" },
  holdFill: { height: 4, borderRadius: 2, backgroundColor: colors.orange },
  timePill: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: colors.orangeSoft },
  bankCard: { gap: 6, paddingVertical: 16, borderRadius: 22 },
  bankHead: { flexDirection: "row", alignItems: "center", gap: 12, paddingBottom: 6 },
  bankIcon: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: colors.tint },
  copyRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 64 },
  accountNumber: { fontFamily: fonts.display, fontSize: 28, lineHeight: 34, letterSpacing: 0.5, fontVariant: ["tabular-nums"], color: colors.ink },
  amountBig: { fontFamily: fonts.display, fontSize: 22, lineHeight: 28, fontVariant: ["tabular-nums"], color: colors.ink },
  copyChip: { flexDirection: "row", alignItems: "center", gap: 6, height: 40, paddingHorizontal: 14, borderRadius: 999, backgroundColor: colors.orangeSoft },
  copyChipOn: { backgroundColor: colors.greenSoft },
  divider: { height: 1, backgroundColor: colors.line },
  toWallet: { flexDirection: "row", alignItems: "center", gap: 10, justifyContent: "center" },
  footer: { gap: 8, paddingTop: 8 },
  addingHead: { alignItems: "center", gap: 10, paddingVertical: 12 },
  steps: { gap: 14, paddingVertical: 16 },
  stepRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  stepDot: { width: 28, height: 28, borderRadius: 14, borderWidth: 1.5, borderColor: colors.line, alignItems: "center", justifyContent: "center" },
  doneTick: { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.green, alignItems: "center", justifyContent: "center" },
  bigFigure: { fontFamily: fonts.display, fontSize: 40, lineHeight: 46, letterSpacing: -1, fontVariant: ["tabular-nums"], color: colors.ink },
});

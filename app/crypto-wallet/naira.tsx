import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useEffect, useRef, useState } from "react";
import * as Haptics from "expo-haptics";
import { AccessibilityInfo, ActivityIndicator, Animated, Pressable, StyleSheet, View } from "react-native";

import { DepositRing } from "@/components/naira-activity";
import { OwnCoinDot } from "@/components/own-wallet-bits";
import { RBack, RButton, RCard, RInput, RScreen, RText, rider } from "@/components/rider/kit";
import { useCopy } from "@/components/stellar-bits";
import { naira } from "@/constants/rider-theme";
import { getAccessTokenWithRetry } from "@/lib/access-token";
import { confirmNairaNin, createNairaOrder, getNairaOrder, getReferralSummary, orderNairaQuote, quoteNaira, type NairaCoin, type NairaOrder, type NairaQuote, type ReferralSummaryResponse } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useCachedQuery } from "@/lib/cached-query";
import { clock, coinsFor, getFor, holdLeft, keepNaira, nairaErrorText, nairaGets, nairaPhase, ngnExact, openActivityNext, ninOk, orderStepText, shortAddress, useNairaDeposit, walletUnlockText } from "@/lib/naira-deposit";
import { isNairaAside, setNairaAside, tellNairaAside, useNairaAside } from "@/lib/naira-aside";
import { finishNaira } from "@/lib/naira-finish";
import type { ChainKeys } from "@/lib/own-wallet/keys";
import { unlock, WalletLocked } from "@/lib/own-wallet/vault";
import { enableStellarUsdcWith, signedIn } from "@/lib/own-wallet/wallet";

const { colors, fonts } = rider;
const coins = (n: number, coin: string) => `${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${coin}`;
const whole = (n: number) => `₦${Math.round(n).toLocaleString("en-NG")}`;
const USDC_SWITCH_FAILED = "USDC couldn't be switched on: it needs 0.5 XLM free in your wallet. Pick XLM, or add a little XLM first.";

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
  const s = query.data?.enabled ? query.data : null;
  const v2 = Boolean(s?.quote);
  const [nin, setNin] = useState("");
  const [coin, setCoin] = useState<NairaCoin>("USDC");
  const [amount, setAmount] = useState("");
  const [held, setHeld] = useState<(NairaQuote & { key: string }) | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyText, setBusyText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<NairaOrder | null>(null);
  const params = useLocalSearchParams<{ id?: string }>();
  const [finishing, setFinishing] = useState(false);
  // "I've sent it" was tapped for this order: the Transfer sent screen.
  const [sentFor, setSentFor] = useState<string | null>(null);
  // The same cache the Invite screen uses: the ₦500 card shows only when referral rewards are on.
  const referral = useCachedQuery<ReferralSummaryResponse>({ key: "referral.summary", fetcher: (accessToken) => getReferralSummary({ accessToken }), staleMs: 60_000 });
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(Date.now());
  const keysRef = useRef<ChainKeys | null>(null);
  const quoteSeq = useRef(0);
  const { copied, copy } = useCopy();

  useNairaAside();
  // An unpaid deposit the rider tapped "I've sent it" on never comes back here: Add money starts fresh.
  const resume = s?.order && s.order.id !== dismissed && !(isNairaAside(s.order.id) && nairaPhase(s.order, nowMs) === "pay") ? s.order : null;
  const shown = order ?? resume ?? (s?.finishing && s.finishing.id !== dismissed ? s.finishing : null);
  const phase = shown ? nairaPhase(shown, nowMs) : null;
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
      await tellNairaAside(accessToken);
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

  const centeredHeader = (title: string) => (
    <View style={styles.centerHead}>
      <View style={styles.headSide}><RBack onPress={() => router.back()} /></View>
      <RText accessibilityRole="header" style={[styles.flex, styles.center]} variant="bodyBold">{title}</RText>
      <View style={styles.headSide} />
    </View>
  );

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

    // "I've sent it": a full screen, then the wallet. Nothing shows in Activity until the money really arrives.
    if (sentFor === shown.id) {
      const reward = referral.data?.rewardsOn ? referral.data.rewardNgn ?? 500 : null;
      return (
        <RScreen backgroundColor={colors.orange} contentStyle={styles.sentWrap}>
          <View style={styles.sentTop}>
            <View style={styles.sentBadge}>
              <Ionicons color={colors.orange} name="paper-plane" size={52} />
            </View>
            <RText style={styles.sentTitle}>TRANSFER SENT</RText>
            <RText color={colors.ink} style={styles.center}>We&apos;ll let you know when your {gets.coin} lands. You can close this.</RText>
          </View>
          <View style={styles.sentBottom}>
            {reward ? (
              <Pressable
                accessibilityHint="Opens your invite link"
                accessibilityRole="button"
                onPress={() => router.push("/rider-referral" as Href)}
                style={({ pressed }) => [styles.referral, pressed ? styles.pressed : null]}
              >
                <View style={styles.referralIcon}><Ionicons color={colors.orangeText} name="gift" size={22} /></View>
                <View style={styles.flex}>
                  <RText variant="bodyBold">Earn {naira(reward)} per friend</RText>
                  <RText color={colors.muted} variant="small">Invite a friend. You get {naira(reward)} after their first ride.</RText>
                </View>
                <Ionicons color={colors.ink} name="chevron-forward" size={18} />
              </Pressable>
            ) : null}
            <RButton onPress={leave} title="Got it" variant="dark" />
          </View>
        </RScreen>
      );
    }

    if (phase === "pay") {
      const copyCircle = (text: string, key: string, label: string) => (
        <Pressable
          accessibilityLabel={copied === key ? "Copied" : `Copy ${label}`}
          accessibilityRole="button"
          hitSlop={10}
          onPress={() => void copy(text, key)}
          style={({ pressed }) => [styles.copyCircle, copied === key ? styles.copyCircleOn : null, pressed ? styles.pressed : null]}
        >
          <Ionicons color={copied === key ? colors.green : colors.orangeText} name={copied === key ? "checkmark" : "copy-outline"} size={16} />
        </Pressable>
      );
      const field = (label: string, value: string, copyKey?: string) => (
        <View style={styles.field}>
          <View style={styles.flex}>
            <RText color={colors.muted} variant="small">{label}</RText>
            <RText numberOfLines={2} selectable style={copyKey === "account" ? styles.accountNumber : null} variant="bodyBold">{value}</RText>
          </View>
          {copyKey ? copyCircle(copyKey === "account" ? shown.accountNumber : value, copyKey, label.toLowerCase()) : null}
        </View>
      );
      return (
        <RScreen contentStyle={styles.fill} scroll>
          {centeredHeader("Make a transfer")}
          <View style={styles.exact}>
            <RText color={colors.muted} variant="small">Send this exact amount</RText>
            <View style={styles.exactRow}>
              <RText selectable style={styles.exactAmount}>{ngnExact(shown.amountNgn)}</RText>
              {copyCircle(String(shown.amountNgn), "amount", "amount")}
            </View>
            <View style={styles.timePill}>
              <Ionicons color={colors.orangeText} name="time-outline" size={14} />
              <RText color={colors.orangeText} style={styles.tabular} variant="smallBold">{clock(timeLeft)} left</RText>
            </View>
          </View>
          <View style={styles.warn}>
            <Ionicons color={colors.orangeText} name="alert-circle" size={18} />
            <RText color={colors.orangeText} style={styles.flex} variant="small">Send it in one transfer, from any Nigerian bank app.</RText>
          </View>
          <View style={styles.bankBox}>
            {field("Bank name", shown.bankName)}
            {field("Account number", shown.accountNumber, "account")}
            {field("Account name", shown.accountName)}
          </View>
          <View style={styles.toWallet}>
            <OwnCoinDot chain="stellar" coin={gets.coin as NairaCoin} size={22} />
            <RText color={colors.muted} variant="small">{coins(gets.amount, gets.coin)} to your wallet</RText>
          </View>
          <View style={styles.spacer} />
          <RButton
            onPress={() => {
              const o = shown;
              setOrder(o);
              setSentFor(o.id);
              void token().then((t) => setNairaAside(t, o.id, o.expiresAt), () => setNairaAside(null, o.id, o.expiresAt));
            }}
            title="I've sent it"
          />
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

  // ── Add money: the naira on our own keypad, what you get, one price with every fee in ──
  // What you get shows at once (worked out here the way the server does); the price waits for the server.
  const getAmount = v2 ? quote?.get ?? (getFor(ngn, rate) || null) : coinsFor(ngn, rate, s.feeNgn) || null;
  const payNgn = v2 ? quote?.payNgn ?? null : ngn > 0 ? ngn : null;
  const pricing = v2 && ngn > 0 && !tooLow && Boolean(rate) && !error && (!quote || left === 0);
  // The held price ran out and a new one is on its way: keep the old figure, a little faded, until it lands.
  const renewing = v2 && Boolean(quote) && left === 0 && quoting;
  const hint = error ?? (tooHigh ? `You can add up to ${naira(s.leftTodayNgn)} today.` : tooLow && minNgn ? `The least is ${whole(minNgn)}.` : null);
  const ready = Boolean(getAmount && payNgn && !tooLow && !tooHigh && rate && (!v2 || left > 0));
  const other = choices.find((c) => c.coin !== coin && c.rate !== null)?.coin ?? null;
  const press = (k: string) => {
    void Haptics.selectionAsync().catch(() => undefined);
    setError(null);
    setAmount((a) => (k === "del" ? a.slice(0, -1) : k === "clear" ? "" : a.length >= 8 || (a === "" && k === "0") ? a : a + k));
  };
  return (
    <RScreen contentStyle={styles.fill} scroll>
      {centeredHeader("Add money")}
      <Pressable
        accessibilityHint={other ? `Switches to ${other}` : undefined}
        accessibilityLabel={`To your ${coin} wallet on Stellar`}
        accessibilityRole="button"
        disabled={!other}
        onPress={() => { if (other) { setCoin(other); setError(null); } }}
        style={({ pressed }) => [styles.toPill, pressed ? styles.pressed : null]}
      >
        <OwnCoinDot coin={coin} size={18} />
        <RText variant="smallBold">To {coin} · Stellar</RText>
        {other ? <Ionicons color={colors.muted} name="swap-vertical" size={14} /> : null}
      </Pressable>

      <View style={styles.amountBox}>
        <RText accessibilityLabel={`${ngn || 0} naira`} adjustsFontSizeToFit numberOfLines={1} style={styles.amountBig}>
          {ngn ? ngn.toLocaleString("en-NG") : "0"}
          <RText style={styles.amountUnit}> NGN</RText>
        </RText>
        <RText color={colors.orangeText} style={styles.tabular} variant="bodyBold">
          {getAmount ? `≈ ${coins(getAmount, coin)}` : `0 ${coin}`}
        </RText>
        {hint ? <RText color={error ? colors.danger : colors.orangeText} style={styles.center} variant="small">{hint}</RText> : null}
      </View>

      <View style={styles.rows}>
        <View style={styles.rowLine}>
          <RText color={colors.muted} variant="small">Rate</RText>
          <RText style={styles.tabular} variant="smallBold">{rate ? `1 ${coin} = ${ngnExact(rate)}` : "—"}</RText>
        </View>
        <View style={styles.rowLine}>
          <RText color={colors.muted} variant="small">You send</RText>
          {payNgn ? (
            <RText style={[styles.tabular, renewing ? styles.faded : null]} variant="bodyBold">{ngnExact(payNgn)}</RText>
          ) : pricing ? (
            <Shimmer height={18} width={96} />
          ) : (
            <RText color={colors.muted} variant="bodyBold">—</RText>
          )}
        </View>
        {v2 && (quote || pricing) ? (
          <View accessibilityLiveRegion="polite" style={styles.rowLine}>
            <RText color={colors.muted} variant="small">{quote && left > 0 ? "All fees included · price held" : "Getting your price…"}</RText>
            {quote && left > 0 ? <RText color={colors.muted} style={styles.tabular} variant="smallBold">{clock(left)}</RText> : null}
          </View>
        ) : null}
      </View>

      <View style={styles.spacer} />
      <RButton disabled={!ready || busy} loading={busy} onPress={() => void start()} title={busyText ?? "Continue"} />
      <Keypad onKey={press} />
    </RScreen>
  );
}

/** Our own number pad (no phone keyboard): digits, and delete (hold to clear). */
function Keypad({ onKey }: { onKey: (k: string) => void }) {
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "del"];
  return (
    <View style={styles.pad}>
      {keys.map((k, i) =>
        k === "" ? (
          <View key={`blank-${i}`} style={styles.padKey} />
        ) : (
          <Pressable
            accessibilityHint={k === "del" ? "Hold to clear" : undefined}
            accessibilityLabel={k === "del" ? "Delete" : k}
            accessibilityRole="keyboardkey"
            key={k}
            onLongPress={k === "del" ? () => onKey("clear") : undefined}
            onPress={() => onKey(k)}
            style={({ pressed }) => [styles.padKey, pressed ? styles.padPressed : null]}
          >
            {k === "del" ? <Ionicons color={colors.ink} name="backspace-outline" size={24} /> : <RText style={styles.padText}>{k}</RText>}
          </Pressable>
        ),
      )}
    </View>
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
  fill: { flexGrow: 1, gap: 14, paddingTop: 8, paddingBottom: 16 },
  spacer: { flexGrow: 1, minHeight: 12 },
  centerHead: { flexDirection: "row", alignItems: "center", minHeight: 44 },
  headSide: { width: 44 },
  toPill: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "center", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: colors.tint },
  amountBox: { alignItems: "center", gap: 6, paddingTop: 12, paddingBottom: 4 },
  amountUnit: { fontFamily: fonts.display, fontSize: 30, color: colors.muted },
  rows: { gap: 2, paddingTop: 6 },
  rowLine: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, minHeight: 36 },
  pad: { flexDirection: "row", flexWrap: "wrap", rowGap: 6, paddingTop: 4 },
  padKey: { width: "33.33%", height: 50, alignItems: "center", justifyContent: "center", borderRadius: 14 },
  padPressed: { backgroundColor: colors.tint },
  padText: { fontFamily: fonts.display, fontSize: 26, lineHeight: 30, color: colors.ink },
  exact: { alignItems: "center", gap: 6, paddingTop: 12 },
  exactRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  exactAmount: { fontFamily: fonts.display, fontSize: 34, lineHeight: 40, letterSpacing: -0.8, fontVariant: ["tabular-nums"], color: colors.ink },
  copyCircle: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: colors.orangeSoft },
  copyCircleOn: { backgroundColor: colors.greenSoft },
  warn: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, backgroundColor: colors.orangeSoft },
  bankBox: { borderRadius: 18, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card, paddingHorizontal: 16, paddingVertical: 6 },
  field: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10 },
  sentWrap: { flexGrow: 1, paddingTop: 24, paddingBottom: 16, justifyContent: "space-between" },
  sentTop: { alignItems: "center", gap: 14, paddingTop: 72, paddingHorizontal: 8 },
  sentBadge: { width: 112, height: 112, borderRadius: 56, alignItems: "center", justifyContent: "center", backgroundColor: colors.cream, transform: [{ rotate: "-8deg" }] },
  sentTitle: { fontFamily: fonts.display, fontSize: 40, lineHeight: 44, letterSpacing: -1, color: colors.ink, textAlign: "center" },
  sentBottom: { gap: 12 },
  referral: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 18, backgroundColor: colors.cream },
  referralIcon: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: colors.orangeSoft },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  flex: { flex: 1, minWidth: 0 },
  center: { textAlign: "center" },
  tabular: { fontVariant: ["tabular-nums"] },
  faded: { opacity: 0.5 },
  pressed: { opacity: 0.72 },
  blocked: { alignItems: "center", gap: 10, paddingVertical: 24 },
  payRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, minHeight: 48 },
  payCard: { gap: 2, paddingVertical: 8 },
  timePill: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "center", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: colors.orangeSoft },
  accountNumber: { fontFamily: fonts.display, fontSize: 24, lineHeight: 30, letterSpacing: 1, fontVariant: ["tabular-nums"], color: colors.ink },
  amountBig: { fontFamily: fonts.display, fontSize: 52, lineHeight: 60, letterSpacing: -1.5, fontVariant: ["tabular-nums"], color: colors.ink, textAlign: "center" },
  toWallet: { flexDirection: "row", alignItems: "center", gap: 10, justifyContent: "center" },
  addingHead: { alignItems: "center", gap: 10, paddingVertical: 12 },
  steps: { gap: 14, paddingVertical: 16 },
  stepRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  stepDot: { width: 28, height: 28, borderRadius: 14, borderWidth: 1.5, borderColor: colors.line, alignItems: "center", justifyContent: "center" },
  doneTick: { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.green, alignItems: "center", justifyContent: "center" },
  bigFigure: { fontFamily: fonts.display, fontSize: 40, lineHeight: 46, letterSpacing: -1, fontVariant: ["tabular-nums"], color: colors.ink },
});

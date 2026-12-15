import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Modal, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { RButton, RLink, RText, rider } from "@/components/rider/kit";
import { CoinDot, coinText, stellarColors, useStellarWallet } from "@/components/stellar-wallet-bits";
import { getAccessTokenWithRetry } from "@/lib/access-token";
import { ApiError, quoteStellarRide, type StellarRideQuote } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { StellarAcceptPay } from "@/lib/ride-session";
import { useStellarConfirm } from "@/lib/stellar-confirm";
import { firstRideCoin, rideRateLine, type RideCoin } from "@/lib/stellar-ride-pay";

const { colors } = rider;
const COINS: RideCoin[] = ["NGNC", "USDC"];

/**
 * Paying one driver's offer from the rider's own Stellar wallet (15 Dec 2026): USDC or NGNC, the naira
 * fare at today's price, confirmed with their passkey (or wallet PIN). The coins are held at accept and
 * paid at the end; a cancel moves nothing. `onPay` sends the accept.
 */
export function StellarPaySheet({
  offer,
  busy,
  onPay,
  onBack,
}: {
  /** Null hides the sheet. */
  offer: { rideId: string; driverId: string; fareNgn: number } | null;
  busy?: boolean;
  onPay: (pay: StellarAcceptPay) => void;
  onBack: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { getAccessToken } = useAuth();
  const { data: wallet, refresh } = useStellarWallet();
  const confirm = useStellarConfirm();
  const [coin, setCoin] = useState<RideCoin | null>(null);
  const [quote, setQuote] = useState<StellarRideQuote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [round, setRound] = useState(0);

  const rideId = offer?.rideId;
  const driverId = offer?.driverId;
  const fareNgn = offer?.fareNgn;

  // A new offer on the sheet: start on the coin that pays it best, with fresh balances.
  useEffect(() => {
    if (!rideId || !driverId || fareNgn === undefined) {
      setCoin(null);
      setQuote(null);
      setError(null);
      return;
    }
    void refresh().catch(() => undefined);
  }, [rideId, driverId, fareNgn, refresh]);

  useEffect(() => {
    if (offer && coin === null && wallet) setCoin(firstRideCoin(wallet, offer.fareNgn));
  }, [coin, offer, wallet]);

  // The price for this coin, asked again when the coin changes or a price ran out.
  useEffect(() => {
    if (!rideId || !driverId || fareNgn === undefined || !coin) return;
    let live = true;
    setQuote(null);
    setError(null);
    setLoading(true);
    void (async () => {
      try {
        const accessToken = await getAccessTokenWithRetry(getAccessToken);
        if (!accessToken) throw new Error("Please sign in again.");
        const next = await quoteStellarRide({ accessToken, rideId, driverId, fareNgn, coin });
        if (live) setQuote(next);
      } catch (quoteError) {
        if (live) setError(quoteError instanceof Error ? quoteError.message : "Could not get a price.");
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => {
      live = false;
    };
  }, [coin, driverId, fareNgn, getAccessToken, rideId, round]);

  const pay = useCallback(async () => {
    if (!quote) return;
    setConfirming(true);
    setError(null);
    try {
      const approval = await confirm.ask({ kind: "ride", quoteId: quote.quoteId });
      if (approval) onPay({ quoteId: quote.quoteId, approval });
    } catch (payError) {
      if (payError instanceof ApiError && payError.code === "QUOTE_EXPIRED") setRound((n) => n + 1);
      else setError(payError instanceof Error ? payError.message : "Could not confirm.");
    } finally {
      confirm.done();
      setConfirming(false);
    }
  }, [confirm, onPay, quote]);

  const balanceOf = (c: RideCoin) => wallet?.account?.balances.find((b) => b.coin === c)?.spendable ?? "0";

  return (
    <Modal animationType="slide" onRequestClose={onBack} transparent visible={offer !== null}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>
          <View style={styles.copy}>
            <RText accessibilityRole="header" variant="heading">Pay with Stellar</RText>
            <RText color={colors.muted} variant="small">Held now, paid at the end. Nothing moves if cancelled.</RText>
          </View>

          <View accessibilityRole="radiogroup" style={styles.coins}>
            {COINS.map((c) => (
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ checked: coin === c }}
                disabled={busy || confirming}
                key={c}
                onPress={() => setCoin(c)}
                style={[styles.coin, coin === c && styles.coinOn]}>
                <CoinDot coin={c} size={26} />
                <View style={styles.coinCopy}>
                  <RText variant="smallBold">{c}</RText>
                  <RText color={colors.muted} numberOfLines={1} style={styles.tabular} variant="small">
                    {`${coinText(balanceOf(c), c)} ${c}`}
                  </RText>
                </View>
              </Pressable>
            ))}
          </View>

          <View accessibilityLiveRegion="polite" style={styles.price}>
            {loading || (!coin && !error) ? (
              <ActivityIndicator accessibilityLabel="Getting the price" color={stellarColors.crypto} />
            ) : quote ? (
              <>
                <RText style={styles.tabular} variant="heading">{`${coinText(quote.amount, quote.coin)} ${quote.coin}`}</RText>
                <RText color={colors.muted} style={styles.tabular} variant="small">{rideRateLine(quote.coin, quote.fareNgn, quote.rateNgn)}</RText>
              </>
            ) : error ? (
              <RText color={colors.danger} variant="small">{error}</RText>
            ) : null}
          </View>
          {quote && error ? <RText color={colors.danger} variant="small">{error}</RText> : null}

          <RButton
            disabled={!quote || loading}
            loading={busy || confirming}
            onPress={() => void pay()}
            title={quote ? `Pay ${coinText(quote.amount, quote.coin)} ${quote.coin}` : "Pay"}
          />
          <RLink onPress={onBack} title="Back" />
        </View>
      </View>
      {confirm.sheet}
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(13,13,13,0.5)", justifyContent: "flex-end" },
  sheet: {
    backgroundColor: colors.cream,
    borderTopLeftRadius: rider.radius.sheet,
    borderTopRightRadius: rider.radius.sheet,
    paddingHorizontal: rider.gutter,
    paddingTop: 20,
    gap: 12,
  },
  copy: { gap: 4 },
  coins: { flexDirection: "row", gap: 10 },
  coin: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 12,
    minHeight: 56,
    borderRadius: rider.radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  coinOn: { borderWidth: 2, borderColor: stellarColors.crypto, backgroundColor: stellarColors.cryptoSoft },
  coinCopy: { flex: 1, minWidth: 0 },
  price: { minHeight: 52, alignItems: "center", justifyContent: "center", gap: 2 },
  tabular: { fontVariant: ["tabular-nums"] },
});

import { Href, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppButton } from '@/components/app-button';
import { AppCard } from '@/components/app-card';
import { AppScreen } from '@/components/app-screen';
import { AppText } from '@/components/app-text';
import { FloatingView } from '@/components/motion';
import { SectionHeader } from '@/components/SectionHeader';
import { getAccessTokenWithRetry } from '@/lib/access-token';
import { getReferralCreditUsed, isBackendConfigured } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useDriverSession } from '@/lib/driver-session';
import { useResponsive } from '@/lib/responsive';
import { cashPayout } from '@/lib/cash';
import { commissionPercentOf, pricingVersionOf, rideFees } from '@/lib/ride-fees';
import { confirmGoOffline } from '@/lib/go-offline-confirm';
import { theme } from '@/theme';


// Kobo when there is any: the lines must add up to what lands.
function formatNgn(amount: number): string {
  const kobo = Math.round(amount * 100) % 100 !== 0;
  return `₦${amount.toLocaleString('en-NG', { minimumFractionDigits: kobo ? 2 : 0, maximumFractionDigits: 2 })}`;
}

/**
 * The fee credit this trip used, asked now and once more 4 s later (the payout
 * may land a moment after this screen opens). 0 on older servers or no answer.
 */
function useFeeCreditUsed(rideId: string | null): number {
  const { getAccessToken } = useAuth();
  const [usedNgn, setUsedNgn] = useState(0);
  useEffect(() => {
    setUsedNgn(0);
    if (!rideId || !isBackendConfigured()) return;
    let live = true;
    const ask = async () => {
      try {
        const accessToken = await getAccessTokenWithRetry(getAccessToken);
        if (!accessToken) return;
        const used = await getReferralCreditUsed({ accessToken, rideId });
        if (live && Number.isFinite(used.feeCreditNgn)) setUsedNgn(Math.max(0, used.feeCreditNgn));
      } catch {
        // An older server, or no answer: no line.
      }
    };
    void ask();
    const later = setTimeout(() => void ask(), 4_000);
    return () => {
      live = false;
      clearTimeout(later);
    };
  }, [getAccessToken, rideId]);
  return usedNgn;
}

export default function DriverPayoutScreen() {
  const router = useRouter();
  const { session, goOffline, clearCompleted, rateRider } = useDriverSession();
  const [givenRating, setGivenRating] = useState<number | null>(null);
  const responsive = useResponsive();
  const ride = session.currentRide;

  const grossFare = ride?.completedFareNgn ?? ride?.fareNgn ?? 0;
  const fees = rideFees(grossFare, pricingVersionOf(ride?.pricingVersion));
  // Versions 2 and 3: the booking fee and VAT were inside the rider's fare. (Version 4 has its own lines; 1 is the oldest.)
  const perKmPricing = fees.pricingVersion === 2 || fees.pricingVersion === 3;
  // Waiting time is all the driver's (no fees on it): added when the rider's wallet paid it, else shown as not paid.
  const waiting = ride?.waitingResult ?? null;
  // Cash: the rider pays the driver the whole fare (and any waiting) in the car; Wheelers' share comes off the wallet.
  const cash = ride?.paymentMethod === 'CASH' ? cashPayout(grossFare, fees.driverPayoutNgn) : null;
  const waitingInCash = cash && waiting && !waiting.paid ? waiting.feeNgn : 0;
  // Referral fee credit that paid this trip's Wheelers fees (14 Dec 2026): back in the wallet as its own line.
  const feeCreditNgn = useFeeCreditUsed(ride?.rideId ?? null);
  const finalPayout = fees.driverPayoutNgn + (waiting?.paid ? waiting.feeNgn : 0) + waitingInCash + (cash ? 0 : feeCreditNgn);
  const owedAfterCredit = cash ? Math.max(0, Math.round((cash.owedNgn - feeCreditNgn) * 100) / 100) : 0;

  const handleNextRide = () => {
    clearCompleted();
    router.replace('/driver/(tabs)/home' as Href);
  };

  const handleGoOffline = async () => {
    if (!(await confirmGoOffline({ onSettings: () => router.push('/driver/(tabs)/settings' as Href) }))) return;
    await goOffline();
    router.replace('/driver/(tabs)/home' as Href);
  };

  return (
    <AppScreen backgroundColor={theme.colors.offWhite} scroll contentStyle={styles.container}>
      <StatusBar style="dark" backgroundColor={theme.colors.offWhite} />
      <Confetti color={theme.colors.orange} style={styles.confettiOne} />
      <Confetti color={theme.colors.black} style={styles.confettiTwo} />
      <Confetti color={theme.colors.green} style={styles.confettiThree} />

      <SectionHeader
        actionLabel="View earnings"
        onActionPress={() => router.push('/driver/earnings' as Href)}
        title="Ride complete"
      />

      <View style={styles.earningsWrap}>
        <AppText variant="bodySmall" color={theme.colors.muted}>
          YOU EARNED
        </AppText>
        <AppText
          variant="display"
          color={theme.colors.orange}
          style={styles.amount}
          adjustsFontSizeToFit
          minimumFontScale={0.6}
          numberOfLines={1}>
          {formatNgn(finalPayout)}
        </AppText>
      </View>

      <AppCard style={styles.summaryCard}>
        {/* Every line from what the rider paid down to what the driver gets, nothing in small print. */}
        <View style={styles.riderPaidRow}>
          <AppText variant="bodySmall" color={theme.colors.muted}>
            {fees.pricingVersion === 6 ? 'Trip fare' : 'Rider paid'}
          </AppText>
          <AppText variant="monoLarge" color={theme.colors.green} numberOfLines={1} style={styles.rowValue}>
            {formatNgn(fees.pricingVersion === 6 ? fees.tripFareNgn : grossFare)}
          </AppText>
        </View>
        {fees.pricingVersion === 6 ? (
          <>
            {/* Ride bonus (Timi, 15 Dec 2026): 5% commission, VAT struck through and not taken, no WhatsApp fee, the ₦300 back as a bonus. */}
            <SummaryRow color={theme.colors.danger} label={`Commission · ${commissionPercentOf(fees.pricingVersion)}%`} value={`-${formatNgn(fees.commissionNgn)}`} />
            <SummaryRow struck label="VAT · 7.5%" value={`-${formatNgn(Math.round(fees.tripFareNgn * 0.075 * 100) / 100)}`} />
            <SummaryRow color={theme.colors.danger} label="State levy" value={`-${formatNgn(fees.stateLevyNgn)}`} />
            <SummaryRow color={theme.colors.green} label="Ride bonus" value={`+${formatNgn(fees.rideBonusNgn)}`} />
          </>
        ) : fees.pricingVersion === 4 || fees.pricingVersion === 5 ? (
          <>
            <SummaryRow color={theme.colors.danger} label="WhatsApp fee" value={`-${formatNgn(fees.whatsappFeeNgn)}`} />
            <SummaryRow color={theme.colors.danger} label="VAT · 7.5%" value={`-${formatNgn(fees.vatNgn)}`} />
            <SummaryRow color={theme.colors.danger} label="State levy" value={`-${formatNgn(fees.stateLevyNgn)}`} />
            <SummaryRow color={theme.colors.danger} label={`Commission · ${commissionPercentOf(fees.pricingVersion)}%`} value={`-${formatNgn(fees.commissionNgn)}`} />
          </>
        ) : perKmPricing ? (
          <>
            <SummaryRow color={theme.colors.danger} label="Booking fee" value={`-${formatNgn(fees.bookingFeeNgn)}`} />
            <SummaryRow color={theme.colors.danger} label="VAT · 7.5%" value={`-${formatNgn(fees.vatNgn)}`} />
            <SummaryRow
              color={theme.colors.danger}
              label={`Commission · ${fees.pricingVersion === 2 ? '10' : '5'}%`}
              value={`-${formatNgn(fees.commissionNgn)}`}
            />
            {fees.whatsappFeeNgn > 0 ? (
              <SummaryRow color={theme.colors.danger} label="WhatsApp fee" value={`-${formatNgn(fees.whatsappFeeNgn)}`} />
            ) : null}
            <SummaryRow color={theme.colors.danger} label="State levy" value={`-${formatNgn(fees.stateLevyNgn)}`} />
          </>
        ) : (
          <>
            <SummaryRow color={theme.colors.danger} label="Commission · 4%" value={`-${formatNgn(fees.commissionNgn)}`} />
            <SummaryRow color={theme.colors.danger} label="VAT · 7.5%" value={`-${formatNgn(fees.vatNgn)}`} />
            <SummaryRow color={theme.colors.danger} label="State levy" value={`-${formatNgn(fees.stateLevyNgn)}`} />
            <SummaryRow color={theme.colors.danger} label="Booking fee" value={`-${formatNgn(fees.bookingFeeNgn)}`} />
          </>
        )}
        {feeCreditNgn > 0 ? (
          <SummaryRow color={theme.colors.green} label="Fee credit" value={`+${formatNgn(feeCreditNgn)}`} />
        ) : null}
        {waiting ? (
          <SummaryRow
            color={waiting.paid || waitingInCash ? theme.colors.green : theme.colors.muted}
            label={`Waiting time · ${waiting.minutes} min`}
            value={waiting.paid ? `+${formatNgn(waiting.feeNgn)}` : waitingInCash ? `+${formatNgn(waiting.feeNgn)} in cash` : `${formatNgn(waiting.feeNgn)} not paid`}
          />
        ) : null}
        {ride?.distanceKm != null && (
          <SummaryRow label="Distance" value={`${ride.distanceKm.toFixed(1)} km`} />
        )}
        {ride?.durationSeconds != null && (
          <SummaryRow label="Duration" value={`${Math.ceil(ride.durationSeconds / 60)} min`} />
        )}
        <View style={styles.totalRow}>
          <AppText variant="bodyMedium">
            {cash
              ? 'Collect in cash'
              // No crypto for drivers (Timi, 17 Dec 2026): a ride paid on Stellar says Paid in the app, never the coin.
              : ride?.stellarCoin || ride?.paymentMethod === 'XLM'
                ? 'Paid in the app'
                : 'Credited to wallet'}
          </AppText>
          <AppText variant="monoLarge" color={theme.colors.orange} numberOfLines={1} style={styles.rowValue}>
            {formatNgn(cash ? cash.collectNgn + waitingInCash : finalPayout)}
          </AppText>
        </View>
        {cash && owedAfterCredit > 0 ? (
          <SummaryRow color={theme.colors.danger} label="Owed to Wheelers · from your wallet" value={formatNgn(owedAfterCredit)} />
        ) : null}
      </AppCard>

      {/* Two-sided reputation starts here: the driver's one-tap verdict on
          the rider, at the exact moment the trip is fresh. */}
      {ride ? (
        <View style={styles.rateWrap}>
          <AppText variant="label" color={theme.colors.muted}>
            {givenRating ? 'Thanks — rating sent' : 'How was the rider?'}
          </AppText>
          <View style={styles.starsRow}>
            {[1, 2, 3, 4, 5].map((star) => (
              <Pressable
                key={star}
                disabled={givenRating !== null}
                onPress={() => {
                  setGivenRating(star);
                  rateRider(ride.rideId, ride.riderId, star).catch(() => setGivenRating(null));
                }}
                style={({ pressed }) => [styles.star, pressed && styles.starPressed]}>
                <AppText variant="h2" color={(givenRating ?? 0) >= star ? theme.colors.orange : theme.colors.borderLight}>
                  ★
                </AppText>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}

      <AppButton title="Next ride" onPress={handleNextRide} />
      <Pressable
        style={[styles.offlineButton, { minHeight: responsive.scale(52) }]}
        onPress={handleGoOffline}>
        <AppText variant="label" color={theme.colors.offWhite}>
          Go offline
        </AppText>
      </Pressable>
    </AppScreen>
  );
}

function SummaryRow({
  label,
  value,
  color = theme.colors.black,
  struck = false,
}: {
  label: string;
  value: string;
  color?: string;
  /** A line shown but not taken: one line through the whole row, and it is not in the total. */
  struck?: boolean;
}) {
  return (
    <View style={styles.row} accessibilityLabel={struck ? `${label} ${value}, not taken` : undefined}>
      <AppText variant="bodySmall" color={theme.colors.muted} numberOfLines={2}>
        {label}
      </AppText>
      <AppText variant="mono" color={struck ? theme.colors.muted : color} numberOfLines={1} style={styles.rowValue}>
        {value}
      </AppText>
      {struck ? <View pointerEvents="none" style={styles.strike} /> : null}
    </View>
  );
}

function Confetti({
  color,
  style,
}: {
  color: string;
  style: object;
}) {
  return (
    <FloatingView distance={14} style={style}>
      <View style={[styles.confettiPiece, { backgroundColor: color }]} />
    </FloatingView>
  );
}

const styles = StyleSheet.create({
  rateWrap: {
    alignItems: 'center',
    gap: 4,
    marginBottom: theme.spacing.md,
  },
  starsRow: {
    flexDirection: 'row',
    gap: theme.spacing.sm,
  },
  star: {
    paddingHorizontal: 4,
  },
  starPressed: {
    opacity: 0.6,
  },
  container: {
    flexGrow: 1,
    justifyContent: 'center',
    gap: theme.spacing.lg,
  },
  earningsWrap: {
    alignItems: 'center',
    gap: theme.spacing.xxs,
  },
  amount: {
    textAlign: 'center',
  },
  summaryCard: {
    gap: theme.spacing.md,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing.md,
  },
  strike: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '50%',
    height: 1.5,
    backgroundColor: theme.colors.muted,
  },
  rowValue: {
    flexShrink: 0,
    textAlign: 'right',
  },
  riderPaidRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing.md,
    paddingBottom: theme.spacing.md,
    borderBottomWidth: theme.borders.thick,
    borderBottomColor: theme.colors.borderLight,
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: theme.spacing.md,
    borderTopWidth: theme.borders.thick,
    borderTopColor: theme.colors.black,
  },
  offlineButton: {
    borderRadius: theme.radii.sm,
    paddingHorizontal: theme.spacing.md,
    borderWidth: theme.borders.thick,
    borderColor: theme.colors.black,
    backgroundColor: theme.colors.black,
    alignItems: 'center',
    justifyContent: 'center',
    ...theme.shadows.card,
  },
  confettiPiece: {
    width: 9,
    height: 9,
    borderRadius: 3,
  },
  confettiOne: {
    position: 'absolute',
    top: 72,
    left: '18%',
  },
  confettiTwo: {
    position: 'absolute',
    top: 94,
    left: '46%',
  },
  confettiThree: {
    position: 'absolute',
    top: 118,
    left: '72%',
  },
});

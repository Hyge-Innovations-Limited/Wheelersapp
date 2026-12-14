import { Href, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppButton } from '@/components/app-button';
import { AppCard } from '@/components/app-card';
import { AppScreen } from '@/components/app-screen';
import { AppText } from '@/components/app-text';
import { SectionHeader } from '@/components/SectionHeader';
import { SkeletonCard, SkeletonLine } from '@/components/SkeletonLoader';
import { getReferralCreditHistory, isBackendConfigured, type ReferralCreditEvent } from '@/lib/api';
import { useCachedQuery } from '@/lib/cached-query';
import { driverOwed } from '@/lib/cash';
import { creditEventTitle } from '@/lib/referral-credit';
import { useWalletOverview } from '@/lib/wallet-overview';
import { useWalletTransactions } from '@/lib/wallet-transactions';
import { theme } from '@/theme';

function formatNgn(amount: number): string {
  return `₦${Math.round(amount).toLocaleString('en-NG')}`;
}

/** A wallet line in words: the referral ones by name, the rest as before. */
function entryTitle(type: string, direction: 'CREDIT' | 'DEBIT'): string {
  if (type === 'REFERRAL_CASH') return direction === 'CREDIT' ? 'Referral cash' : 'Referral cash taken back';
  if (type === 'REFERRAL_FEE_CREDIT') return 'Fee credit used';
  return type.replace(/_/g, ' ');
}

type Tab = 'all' | 'spendable' | 'fee';
const TABS: { id: Tab; title: string }[] = [
  { id: 'all', title: 'All' },
  { id: 'spendable', title: 'Spendable' },
  { id: 'fee', title: 'Fee credit' },
];

interface Line { id: string; title: string; at: string; amountNgn: number; credit: boolean }

export default function DriverWalletScreen() {
  const router = useRouter();
  const { overview } = useWalletOverview();
  // The money history kept on the phone (lib/wallet-transactions.ts): shown at once, even on a bad network, and
  // updated live; the same copy the wallet tab shows.
  const history = useWalletTransactions(10);
  const transactions = history.items;
  const isLoadingTxns = history.isLoading;
  // Referral fee credit (14 Dec 2026): added, used and ended, beside the wallet's own lines.
  const credit = useCachedQuery<{ items: ReferralCreditEvent[] }>({
    key: 'wallet.fee-credit-history',
    fetcher: (accessToken) => getReferralCreditHistory({ accessToken }),
    staleMs: 10 * 60_000,
    enabled: isBackendConfigured() && overview?.feeCreditNgn !== undefined,
  });
  const feeEvents = (credit.data?.items ?? []).filter((event) => event.kind === 'FEE_CREDIT');
  const withTabs = feeEvents.length > 0 || (overview?.feeCreditNgn ?? 0) > 0;
  const [tab, setTab] = useState<Tab>('all');
  const walletLines: Line[] = transactions.map((entry) => ({
    id: entry.id,
    title: entryTitle(entry.type, entry.direction),
    at: entry.createdAt,
    amountNgn: entry.amountNgn,
    credit: entry.direction === 'CREDIT',
  }));
  const feeLines: Line[] = feeEvents.map((event, index) => ({
    id: `fee:${event.event}:${event.at}:${index}`,
    title: creditEventTitle(event),
    at: event.at,
    amountNgn: event.amountNgn,
    credit: event.event === 'added',
  }));
  const shownTab = withTabs ? tab : 'spendable';
  const lines =
    shownTab === 'spendable' ? walletLines
      : shownTab === 'fee' ? feeLines
        // A fee credit spend is already the wallet's "Fee credit used" line: not twice.
        : [...walletLines, ...feeLines.filter((line) => !line.id.startsWith('fee:used:'))].sort((a, b) => b.at.localeCompare(a.at));

  const balanceNgn = overview?.balanceNgn ?? 0;
  const lockedNgn = overview?.lockedNgn ?? 0;
  // Cash trips' fees: a balance below zero is what the driver owes Wheelers.
  const owed = driverOwed(overview);

  return (
    <AppScreen backgroundColor={theme.colors.offWhite} scroll contentStyle={styles.container}>
      <StatusBar style="dark" backgroundColor={theme.colors.offWhite} />
      <SectionHeader
        actionLabel="Dashboard"
        onActionPress={() => router.replace('/driver/(tabs)/home' as Href)}
        subtitle="Driver balance and payout activity"
        title="Wallet"
        titleVariant="h1"
      />

      <AppCard backgroundColor={theme.colors.black} style={styles.balanceCard}>
        <AppText variant="bodySmall" color="#9C948D" numberOfLines={1}>
          {owed ? 'You owe Wheelers' : 'Available balance'}
        </AppText>
        {/* Balances run to seven figures — shrink the digits rather than clip them. */}
        <AppText
          variant="display"
          color={theme.colors.offWhite}
          adjustsFontSizeToFit
          minimumFontScale={0.6}
          numberOfLines={1}>
          {formatNgn(owed ? owed.owedNgn : balanceNgn)}
        </AppText>
        {owed?.paused ? (
          <AppText variant="bodySmall" color={theme.colors.orange} numberOfLines={2}>
            {`Deposit ${formatNgn(owed.depositNgn)} to keep driving`}
          </AppText>
        ) : null}
        {lockedNgn > 0 && (
          <AppText variant="bodySmall" color="#9C948D" numberOfLines={1}>
            Locked: {formatNgn(lockedNgn)}
          </AppText>
        )}
      </AppCard>

      {isLoadingTxns && transactions.length === 0 ? (
        <View style={styles.activityCard}>
          <SkeletonLine width="45%" height={18} />
          <SkeletonCard lines={2} style={{ marginTop: 12 }} />
          <SkeletonCard lines={2} style={{ marginTop: 8 }} />
          <SkeletonCard lines={2} style={{ marginTop: 8 }} />
        </View>
      ) : transactions.length > 0 || feeLines.length > 0 ? (
        <AppCard style={styles.activityCard}>
          <AppText variant="h3" numberOfLines={1}>Recent wallet activity</AppText>
          {withTabs ? (
            <View accessibilityRole="tablist" style={styles.tabs}>
              {TABS.map((option) => {
                const on = option.id === shownTab;
                return (
                  <Pressable
                    accessibilityRole="tab"
                    accessibilityState={{ selected: on }}
                    hitSlop={4}
                    key={option.id}
                    onPress={() => setTab(option.id)}
                    style={[styles.tab, on ? styles.tabOn : null]}>
                    <AppText variant="bodySmall" color={on ? theme.colors.white : theme.colors.black} numberOfLines={1}>
                      {option.title}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
          {lines.length === 0 ? (
            <AppText variant="bodySmall" color={theme.colors.muted}>Nothing here yet.</AppText>
          ) : null}
          {lines.map((entry, index) => {
            const isCredit = entry.credit;
            return (
              <View
                key={entry.id}
                style={[styles.activityRow, index < lines.length - 1 ? styles.divider : null]}>
                <View style={styles.activityCopy}>
                  <AppText variant="bodyMedium" numberOfLines={2}>{entry.title}</AppText>
                  <AppText variant="bodySmall" color={theme.colors.muted} numberOfLines={1}>
                    {new Date(entry.at).toLocaleDateString('en-NG', {
                      day: 'numeric',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </AppText>
                </View>
                <AppText
                  variant="mono"
                  style={styles.activityAmount}
                  numberOfLines={1}
                  color={isCredit ? theme.colors.green : theme.colors.danger}>
                  {isCredit ? '+' : '-'}{formatNgn(Math.abs(entry.amountNgn))}
                </AppText>
              </View>
            );
          })}
        </AppCard>
      ) : null}

      <AppButton onPress={() => router.push('/driver/earnings' as Href)} title="View earnings" />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: theme.spacing.lg,
    paddingTop: theme.spacing.lg,
  },
  balanceCard: {
    gap: theme.spacing.xxs,
  },
  activityCard: {
    gap: theme.spacing.sm,
  },
  activityRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing.md,
    paddingVertical: theme.spacing.xs,
  },
  activityCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  // The amount must never be truncated to fit the label beside it.
  activityAmount: {
    flexShrink: 0,
  },
  tabs: { flexDirection: 'row', gap: 8 },
  tab: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7, backgroundColor: '#F3EAE1' },
  tabOn: { backgroundColor: theme.colors.black },
  divider: {
    borderBottomWidth: 1,
    borderBottomColor: '#EEE0D4',
    paddingBottom: theme.spacing.md,
  },
});

import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ActivityIndicator, Linking, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import type { ReactNode } from 'react';

import { AppScreen } from '@/components/app-screen';
import { AppText, OnLight } from '@/components/app-text';
import { BackIcon, CopyIcon, shortKey, useCopy, whenText } from '@/components/stellar-bits';
import { getEscrowMine, type EscrowMineResponse, type EscrowTripView } from '@/lib/api';
import { useCachedQuery } from '@/lib/cached-query';
import { useAppTheme } from '@/lib/theme-context';
import { theme } from '@/theme';

/** How a fare in the trip escrow stands, in the driver's words. */
export function escrowTripStatus(t: Pick<EscrowTripView, 'status' | 'you'>): { label: string; color: string } {
  if (t.status === 'RELEASED') return { label: 'Paid', color: theme.colors.green };
  if (t.status === 'CANCELLED') return { label: Number(t.you ?? 0) > 0 ? 'Cancelled, fee paid' : 'Cancelled', color: theme.colors.muted };
  if (t.status === 'RESOLVED') return { label: Number(t.you ?? 0) > 0 ? 'Paid' : 'Refunded', color: Number(t.you ?? 0) > 0 ? theme.colors.green : theme.colors.muted };
  if (t.status === 'FROZEN') return { label: 'On hold', color: theme.colors.orange };
  return { label: 'Held for this trip', color: theme.colors.orange };
}

/**
 * One trip paid in test USDC through the trip escrow (listed testers), opened
 * from the Stellar screen: the fare and where each part of it went: you, your
 * fleet owner, your agent and Wheelers, all in the one transaction.
 */
export default function DriverStellarTripScreen() {
  const router = useRouter();
  const { isDark } = useAppTheme();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const mine = useCachedQuery<EscrowMineResponse>({
    key: 'stellar.escrow',
    fetcher: (accessToken) => getEscrowMine({ accessToken }),
    staleMs: 20_000,
  });
  const { copied, copy } = useCopy();
  const t = (mine.data?.trips ?? []).find((x) => x.id === id) ?? null;
  const surface: ViewStyle | null = isDark ? { backgroundColor: theme.colors.darkSurface, borderColor: theme.colors.darkBorder } : null;

  const header = (
    <View style={styles.header}>
      <Pressable onPress={() => router.back()} hitSlop={12} style={[styles.backBtn, surface]} accessibilityLabel="Back">
        <OnLight>
        <BackIcon />
        </OnLight>
      </Pressable>
      <AppText variant="h1" numberOfLines={1} style={styles.flex}>Trip</AppText>
    </View>
  );

  if (!t) {
    return (
      <AppScreen scroll contentStyle={styles.container}>
        {header}
        {mine.loading ? <ActivityIndicator color={theme.colors.orange} /> : (
          <AppText variant="body" color={theme.colors.muted}>This trip is no longer in your recent trips.</AppText>
        )}
      </AppScreen>
    );
  }

  const status = escrowTripStatus(t);
  const paid = t.you !== null;
  const usdc = (v: string | null) => (v === null ? '—' : `${v} USDC`);

  return (
    <AppScreen scroll contentStyle={styles.container}>
      {header}

      {/* ── What you got ── */}
      <View style={styles.amountCard}>
        <View style={styles.rowBetween}>
          <View style={styles.bigIcon}>
            <MaterialIcons name="local-taxi" size={20} color={theme.colors.offWhite} />
          </View>
          <View style={[styles.statusTag, { borderColor: status.color }]}>
            <View style={[styles.statusDot, { backgroundColor: status.color }]} />
            <AppText variant="bodySmall" color={status.color}>{status.label}</AppText>
          </View>
        </View>
        <AppText variant="display" color={theme.colors.offWhite} adjustsFontSizeToFit minimumFontScale={0.6} numberOfLines={1}>
          {paid ? `+${t.you} USDC` : `${t.fare} USDC`}
        </AppText>
        <AppText variant="bodySmall" color="#9C948D">{whenText(t.at)}</AppText>
      </View>

      {/* ── The split ── */}
      <View style={[styles.card, surface]}>
        <OnLight>
        <Row label="Fare"><AppText variant="bodyMedium" style={styles.rowValue}>{t.fare} USDC</AppText></Row>
        <Divider />
        {/* Wheelers first: the percentages under it are shares of what is left. */}
        <Row label="Wheelers"><AppText variant="bodyMedium" style={styles.rowValue}>{usdc(t.wheelers)}</AppText></Row>
        <Divider />
        <Row label={`You (${t.yourPercent}%)`}><AppText variant="bodyMedium" color={paid ? theme.colors.green : undefined} style={styles.rowValue}>{usdc(t.you)}</AppText></Row>
        {t.fleetOwner ? (
          <><Divider /><Row label={`Fleet owner (${t.fleetOwner.percent}%)`}><AppText variant="bodyMedium" style={styles.rowValue}>{usdc(t.fleetOwner.paid)}</AppText></Row></>
        ) : null}
        {t.agent ? (
          <><Divider /><Row label={`Agent (${t.agent.percent}%)`}><AppText variant="bodyMedium" style={styles.rowValue}>{usdc(t.agent.paid)}</AppText></Row></>
        ) : null}
        </OnLight>
      </View>

      {/* ── Details ── */}
      <View style={[styles.card, surface]}>
        <OnLight>
        <Row label="Network"><AppText variant="bodyMedium" style={styles.rowValue}>Stellar Testnet</AppText></Row>
        <Divider />
        <Row label="Network fee"><AppText variant="bodyMedium" style={styles.rowValue}>{t.networkFee}</AppText></Row>
        {t.tx ? (
          <>
            <Divider />
            <Pressable onPress={() => void copy(t.tx!.hash, 'Transaction')} style={styles.row} accessibilityLabel="Copy Transaction">
              <AppText variant="bodySmall" color={theme.colors.muted} style={styles.rowLabel}>Transaction</AppText>
              <AppText variant="mono" style={styles.rowValue} numberOfLines={1}>{shortKey(t.tx.hash, 7)}</AppText>
              <View style={[styles.copyBtn, copied === 'Transaction' && styles.copyBtnWide]}>
                <OnLight>
                {copied === 'Transaction' ? <AppText variant="bodySmall" color={theme.colors.orange}>Copied</AppText> : <CopyIcon size={14} />}
                </OnLight>
              </View>
            </Pressable>
          </>
        ) : null}
        </OnLight>
      </View>

      {t.tx ? (
        <Pressable onPress={() => void Linking.openURL(t.tx!.url)} style={({ pressed }) => [styles.explorerBtn, pressed && styles.btnPressed]}>
          <MaterialIcons name="open-in-new" size={18} color={theme.colors.white} />
          <AppText variant="label" color={theme.colors.white}>View on stellar.expert</AppText>
        </Pressable>
      ) : null}
      <AppText variant="bodySmall" color={theme.colors.muted} style={styles.center}>Test USDC on the Stellar test network. No real value.</AppText>
    </AppScreen>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.row}>
      <AppText variant="bodySmall" color={theme.colors.muted} style={styles.rowLabel}>{label}</AppText>
      {children}
    </View>
  );
}

function Divider() {
  return <View style={styles.divider} />;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { textAlign: 'center' },
  container: { paddingTop: theme.spacing.lg, gap: 16 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 4 },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: theme.radii.xs,
    backgroundColor: theme.colors.white,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: theme.borders.thick,
    borderColor: theme.colors.borderLight,
    ...theme.shadows.subtle,
  },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  amountCard: {
    backgroundColor: theme.colors.black,
    borderRadius: theme.radii.lg,
    padding: 24,
    gap: 6,
    borderWidth: theme.borders.thick,
    borderColor: theme.colors.black,
    ...theme.shadows.card,
  },
  bigIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: theme.colors.darkSurfaceSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  statusTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: theme.radii.pill,
    borderWidth: theme.borders.regular,
  },
  statusDot: { width: 6, height: 6, borderRadius: 3 },
  card: {
    backgroundColor: theme.colors.white,
    borderRadius: theme.radii.md,
    paddingHorizontal: 20,
    paddingVertical: 6,
    borderWidth: theme.borders.thick,
    borderColor: theme.colors.borderLight,
    ...theme.shadows.card,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.md, paddingVertical: 14 },
  rowLabel: { flexShrink: 0 },
  rowValue: { flex: 1, textAlign: 'right' },
  divider: { height: 1, backgroundColor: theme.colors.borderLight },
  copyBtn: {
    flexShrink: 0,
    minWidth: 30,
    height: 30,
    borderRadius: theme.radii.xs,
    backgroundColor: theme.colors.orangeLight,
    borderWidth: theme.borders.regular,
    borderColor: theme.colors.borderLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copyBtnWide: { paddingHorizontal: theme.spacing.sm },
  explorerBtn: {
    flexDirection: 'row',
    gap: 8,
    height: 52,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.black,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: theme.borders.thick,
    borderColor: theme.colors.black,
    ...theme.shadows.card,
  },
  btnPressed: { opacity: 0.85, transform: [{ scale: 0.98 }] },
});

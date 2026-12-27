import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, StyleSheet, View } from 'react-native';

import { AppCard } from '@/components/app-card';
import { AppScreen } from '@/components/app-screen';
import { AppText, OnLight } from '@/components/app-text';
import { BackButton } from '@/components/back-button';
import { getAccessTokenWithRetry } from '@/lib/access-token';
import { getDriverQuests, type DriverQuest, type DriverQuestDay } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import {
  formatCampaignDay,
  formatCampaignHours,
  formatCampaignNaira,
  questDayState,
  questProgressPercent,
} from '@/lib/campaign';
import { toUserMessage } from '@/lib/error-messages';
import { theme } from '@/theme';

function DayRow({ day, quest }: { day: DriverQuestDay; quest: DriverQuest }) {
  const state = questDayState(day.day, quest.progress.today, day.qualified);
  const target = quest.progress.targetSeconds;
  const pct = target > 0 ? Math.min(100, Math.round((day.qualifyingSeconds / target) * 100)) : 0;
  const badge =
    state === 'qualified'
      ? { label: 'Done', bg: theme.colors.green, fg: theme.colors.white }
      : state === 'today'
        ? { label: 'Today', bg: theme.colors.orange, fg: theme.colors.black }
        : state === 'missed'
          ? { label: 'Missed', bg: '#EFE9E0', fg: theme.colors.muted }
          : { label: 'Upcoming', bg: '#EFE9E0', fg: theme.colors.muted };

  return (
    <View style={styles.dayRow}>
      <View style={styles.dayTop}>
        <AppText variant="bodyMedium" color={theme.colors.black}>
          {formatCampaignDay(day.day)}
        </AppText>
        <View style={[styles.dayBadge, { backgroundColor: badge.bg }]}>
          <AppText variant="monoSmall" color={badge.fg} style={styles.dayBadgeText}>
            {badge.label}
          </AppText>
        </View>
      </View>
      <View style={styles.dayBarTrack}>
        <View
          style={[
            styles.dayBarFill,
            {
              width: `${pct}%`,
              backgroundColor: state === 'qualified' ? theme.colors.green : theme.colors.orange,
            },
          ]}
        />
      </View>
      <AppText variant="caption" color={theme.colors.muted}>
        {day.onlineSeconds > 0
          ? `${formatCampaignHours(day.onlineSeconds)} online · ${formatCampaignHours(day.qualifyingSeconds)} counted toward ${quest.progress.requiredHours}h`
          : state === 'upcoming'
            ? `Go online for ${quest.progress.requiredHours}h to qualify`
            : 'No online time recorded'}
      </AppText>
    </View>
  );
}

function QuestCard({ quest }: { quest: DriverQuest }) {
  const { campaign, progress, reward } = quest;
  const percent = questProgressPercent(progress.daysQualified, progress.requiredDays);
  const today = progress.days.find((day) => day.day === progress.today);
  const todaySeconds = today?.qualifyingSeconds ?? 0;
  const todayPct = progress.targetSeconds > 0 ? Math.min(100, Math.round((todaySeconds / progress.targetSeconds) * 100)) : 0;
  const rewardLabel =
    reward.status === 'PAID'
      ? `${formatCampaignNaira(reward.amountNgn)} paid`
      : reward.status === 'FAILED'
        ? 'Payout needs attention'
        : progress.qualified
          ? 'Reward processing'
          : 'Bonus locked';
  const rewardTone =
    reward.status === 'PAID' ? theme.colors.green : reward.status === 'FAILED' ? theme.colors.danger : theme.colors.orange;

  return (
    <AppCard style={styles.questCard} backgroundColor={theme.colors.white}>
      <OnLight>
        <View style={styles.questHead}>
          <View style={styles.badgeRow}>
            <View style={styles.liveDot} />
            <AppText variant="monoSmall" color={theme.colors.orange} style={styles.eyebrow}>
              {campaign.name.toUpperCase()}
            </AppText>
          </View>
          <View style={[styles.rewardPill, { borderColor: rewardTone }]}>
            <AppText variant="monoSmall" color={rewardTone} style={styles.rewardPillText}>
              {rewardLabel.toUpperCase()}
            </AppText>
          </View>
        </View>

        <AppText variant="h2" color={theme.colors.black} style={styles.questTitle}>
          {campaign.questTitle}
        </AppText>
        <AppText variant="body" color={theme.colors.muted} style={styles.questDescription}>
          {campaign.questDescription}
        </AppText>

        <View style={styles.rewardRow}>
          <View>
            <AppText variant="caption" color={theme.colors.muted}>Your bonus</AppText>
            <AppText variant="metric" color={theme.colors.orange}>
              {formatCampaignNaira(campaign.rewardAmountNgn)}
            </AppText>
          </View>
          <View style={styles.rewardMeta}>
            <AppText variant="bodySmall" color={theme.colors.muted}>
              {campaign.requiredHours}h/day for {campaign.requiredDays} days
            </AppText>
            <AppText variant="bodySmall" color={theme.colors.muted}>
              {formatCampaignDay(questWindowDay(campaign.startsAt))} – {formatCampaignDay(questWindowDay(campaign.endsAt))}
            </AppText>
          </View>
        </View>

        <View style={styles.progressBlock}>
          <View style={styles.progressLabels}>
            <AppText variant="label" color={theme.colors.black}>
              {progress.daysQualified} of {progress.requiredDays} qualifying days
            </AppText>
            <AppText variant="label" color={theme.colors.orange}>{percent}%</AppText>
          </View>
          <View style={styles.bigBarTrack}>
            <View style={[styles.bigBarFill, { width: `${percent}%` }]} />
          </View>
        </View>

        <View style={styles.todayCard}>
          <View style={styles.progressLabels}>
            <AppText variant="label" color={theme.colors.black}>Today</AppText>
            <AppText variant="label" color={theme.colors.orange}>
              {formatCampaignHours(today?.onlineSeconds ?? 0)} / {progress.requiredHours}h
            </AppText>
          </View>
          <View style={styles.bigBarTrack}>
            <View style={[styles.bigBarFill, { width: `${todayPct}%`, backgroundColor: todayPct >= 100 ? theme.colors.green : theme.colors.orange }]} />
          </View>
          <AppText variant="caption" color={theme.colors.muted} style={styles.todayHint}>
            {todayPct >= 100
              ? "Today's target is complete. Come back tomorrow to keep your streak going."
              : `Stay online for ${formatCampaignHours(Math.max(0, progress.targetSeconds - todaySeconds))} more today to qualify.`}
          </AppText>
        </View>

        <View style={styles.days}>
          {progress.days.map((day) => (
            <DayRow key={day.day} day={day} quest={quest} />
          ))}
        </View>

        <View style={styles.rewardNote}>
          {reward.status === 'PAID' ? (
            <AppText variant="bodySmall" color={theme.colors.green}>
              {formatCampaignNaira(reward.amountNgn)} was credited to your wallet{reward.paidAt ? ` on ${formatCampaignDay(questWindowDay(reward.paidAt))}` : ''}.
            </AppText>
          ) : reward.status === 'FAILED' ? (
            <AppText variant="bodySmall" color={theme.colors.danger}>
              Your bonus qualified but the payout hit a snag. Support has been notified{reward.error ? ` (${reward.error})` : ''}.
            </AppText>
          ) : progress.qualified ? (
            <AppText variant="bodySmall" color={theme.colors.orange}>
              You qualified! Your {formatCampaignNaira(reward.amountNgn)} bonus is being credited to your wallet.
            </AppText>
          ) : (
            <AppText variant="bodySmall" color={theme.colors.muted}>
              Complete all {progress.requiredDays} days to unlock your {formatCampaignNaira(campaign.rewardAmountNgn)} bonus automatically. Online time is counted by Wheelers while you are online and ready for rides.
            </AppText>
          )}
        </View>
      </OnLight>
    </AppCard>
  );
}

/** Lagos day key from an ISO timestamp (UTC+1, no DST). */
function questWindowDay(iso: string): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return iso.slice(0, 10);
  return new Date(time + 3_600_000).toISOString().slice(0, 10);
}

export default function DriverQuestsScreen() {
  const { getAccessToken } = useAuth();
  const [quests, setQuests] = useState<DriverQuest[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loadId = useRef(0);

  const load = useCallback(async (mode: 'first' | 'refresh') => {
    const id = ++loadId.current;
    if (mode === 'refresh') setRefreshing(true);
    else setLoading(true);
    try {
      const token = await getAccessTokenWithRetry(getAccessToken);
      if (!token) throw new Error('Please sign in again.');
      const data = await getDriverQuests({ accessToken: token });
      if (id !== loadId.current) return;
      setQuests(data.quests);
      setError(null);
    } catch (failure) {
      if (id !== loadId.current) return;
      setError(toUserMessage(failure, "Couldn't load your quests."));
    } finally {
      if (id === loadId.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [getAccessToken]);

  useFocusEffect(
    useCallback(() => {
      void load(quests ? 'refresh' : 'first');
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [load]),
  );

  return (
    <AppScreen
      scroll
      safeAreaEdges={['top', 'left', 'right']}
      contentStyle={styles.container}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void load('refresh')}
          tintColor={theme.colors.orange}
          colors={[theme.colors.orange]}
        />
      }>
      <View style={styles.titleRow}>
        <BackButton fallback="/driver/(tabs)/settings" />
        <AppText variant="h1" numberOfLines={1}>Quests</AppText>
      </View>

      {loading && !quests ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.colors.orange} />
          <AppText variant="bodySmall" color={theme.colors.muted}>Loading your quests…</AppText>
        </View>
      ) : null}

      {error && !quests ? (
        <AppCard style={styles.stateCard}>
          <AppText variant="h3">Couldn&apos;t load quests</AppText>
          <AppText variant="bodySmall" color={theme.colors.muted}>{error}</AppText>
          <Pressable
            accessibilityRole="button"
            onPress={() => void load('first')}
            style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}>
            <AppText variant="label" color={theme.colors.black}>Try again</AppText>
          </Pressable>
        </AppCard>
      ) : null}

      {quests && quests.length === 0 ? (
        <AppCard style={styles.stateCard}>
          <AppText variant="h3">No active quests right now</AppText>
          <AppText variant="bodySmall" color={theme.colors.muted}>
            New earning quests show up here as soon as Wheelers launches them. Pull down to refresh.
          </AppText>
        </AppCard>
      ) : null}

      {error && quests ? (
        <AppCard style={styles.inlineError}>
          <AppText variant="bodySmall" color={theme.colors.danger}>{error}</AppText>
        </AppCard>
      ) : null}

      {quests?.map((quest) => <QuestCard key={quest.campaign.id} quest={quest} />)}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 12, flexShrink: 1 },
  container: {
    paddingTop: theme.spacing.lg,
    paddingBottom: theme.spacing.xxxl,
    gap: theme.spacing.lg,
    flexGrow: 1,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: theme.spacing.xxxl,
  },
  stateCard: {
    gap: theme.spacing.sm,
    alignItems: 'flex-start',
  },
  inlineError: {
    paddingVertical: theme.spacing.md,
  },
  retryBtn: {
    marginTop: theme.spacing.xs,
    backgroundColor: theme.colors.orange,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: theme.radii.sm,
  },
  questCard: {
    gap: 0,
    borderWidth: 1.5,
    borderColor: theme.colors.borderLight,
  },
  questHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: theme.colors.orange,
  },
  eyebrow: {
    letterSpacing: 0.9,
  },
  rewardPill: {
    borderWidth: 1,
    borderRadius: theme.radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  rewardPillText: {
    letterSpacing: 0.4,
  },
  questTitle: {
    marginTop: theme.spacing.md,
  },
  questDescription: {
    marginTop: theme.spacing.xs,
  },
  rewardRow: {
    marginTop: theme.spacing.lg,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.orangeLight,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  rewardMeta: {
    alignItems: 'flex-end',
    gap: 2,
    flexShrink: 1,
  },
  progressBlock: {
    marginTop: theme.spacing.lg,
    gap: 8,
  },
  progressLabels: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  bigBarTrack: {
    height: 10,
    borderRadius: 999,
    backgroundColor: '#EFE9E0',
    overflow: 'hidden',
  },
  bigBarFill: {
    height: '100%',
    borderRadius: 999,
    backgroundColor: theme.colors.orange,
  },
  todayCard: {
    marginTop: theme.spacing.md,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: theme.colors.borderLight,
    backgroundColor: '#FBF8F3',
    gap: 8,
  },
  todayHint: {
    marginTop: 2,
  },
  days: {
    marginTop: theme.spacing.lg,
    gap: theme.spacing.sm,
  },
  dayRow: {
    padding: theme.spacing.md,
    borderRadius: theme.radii.sm,
    borderWidth: 1,
    borderColor: theme.colors.borderLight,
    gap: 6,
  },
  dayTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  dayBadge: {
    borderRadius: theme.radii.pill,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  dayBadgeText: {
    letterSpacing: 0.3,
  },
  dayBarTrack: {
    height: 5,
    borderRadius: 999,
    backgroundColor: '#EFE9E0',
    overflow: 'hidden',
  },
  dayBarFill: {
    height: '100%',
    borderRadius: 999,
  },
  rewardNote: {
    marginTop: theme.spacing.lg,
    paddingTop: theme.spacing.md,
    borderTopWidth: 1,
    borderTopColor: theme.colors.borderLight,
  },
  pressed: {
    opacity: 0.72,
  },
});

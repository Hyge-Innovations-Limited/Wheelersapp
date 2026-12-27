import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/app-text';
import type { DriverQuestCampaignPopup } from '@/lib/api';
import { theme } from '@/theme';

type Props = {
  visible: boolean;
  popup: DriverQuestCampaignPopup;
  onDismiss: () => void;
  onViewQuest: () => void;
};

/**
 * Gen-Z Fest driver promo (27 Dec 2026). Shown once per driver per campaign on
 * a safe Home screen, never over an active ride or request card. Drawn with
 * the Wheelers palette: cream card, black ink, orange action.
 */
export function CampaignPromoPopup({ visible, popup, onDismiss, onViewQuest }: Props) {
  const insets = useSafeAreaInsets();

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onDismiss}
      accessibilityViewIsModal>
      <View style={styles.root} pointerEvents="box-none">
        <Pressable
          accessible={false}
          importantForAccessibility="no"
          style={styles.backdrop}
          onPress={onDismiss}
        />
        <View
          style={[
            styles.card,
            {
              marginTop: insets.top + theme.spacing.lg,
              marginBottom: insets.bottom + theme.spacing.lg,
            },
          ]}>
          <View style={styles.hero}>
            <View style={[styles.glow, styles.glowTop]} />
            <View style={[styles.glow, styles.glowBottom]} />
            <View style={styles.badgeRow}>
              <View style={styles.liveDot} />
              <AppText variant="monoSmall" color="#FFB56B" style={styles.eyebrow}>
                {popup.eyebrow}
              </AppText>
            </View>
            <AppText variant="h1" color="#FFFFFF" style={styles.headline}>
              {popup.headline}
            </AppText>
            <AppText variant="body" color="rgba(255,255,255,0.88)" style={styles.heroBody}>
              {popup.body}
            </AppText>
            <AppText variant="bodyMedium" color="#FFFFFF" style={styles.heroBody}>
              {popup.subline}
            </AppText>
          </View>

          <View style={styles.rewardCard}>
            <AppText variant="monoSmall" color={theme.colors.orange} style={styles.rewardLabel}>
              {popup.rewardText}
            </AppText>
            <AppText variant="body" color={theme.colors.black} style={styles.rewardText}>
              {popup.questText}
            </AppText>
          </View>

          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              onPress={onViewQuest}
              style={({ pressed }) => [styles.cta, pressed && styles.pressed]}>
              <AppText variant="label" color={theme.colors.black} style={styles.ctaText}>
                {popup.ctaLabel}
              </AppText>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={onDismiss}
              style={({ pressed }) => [styles.later, pressed && styles.pressed]}>
              <AppText variant="label" color={theme.colors.muted} style={styles.laterText}>
                {popup.dismissLabel}
              </AppText>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: theme.spacing.xl,
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(10, 8, 6, 0.62)',
  },
  card: {
    width: '100%',
    maxWidth: 420,
    borderRadius: theme.radii.lg,
    overflow: 'hidden',
    backgroundColor: theme.colors.white,
    borderWidth: 1,
    borderColor: theme.colors.borderLight,
    ...theme.shadows.card,
  },
  hero: {
    backgroundColor: '#17120E',
    paddingHorizontal: theme.spacing.gutter,
    paddingTop: theme.spacing.xxl,
    paddingBottom: theme.spacing.xl,
    gap: theme.spacing.sm,
    overflow: 'hidden',
  },
  glow: {
    position: 'absolute',
    borderRadius: 999,
    backgroundColor: 'rgba(255,119,0,0.22)',
  },
  glowTop: {
    width: 210,
    height: 210,
    top: -100,
    right: -80,
  },
  glowBottom: {
    width: 150,
    height: 150,
    bottom: -90,
    left: -50,
    backgroundColor: 'rgba(255,119,0,0.12)',
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: theme.colors.orange,
  },
  eyebrow: {
    letterSpacing: 1.1,
  },
  headline: {
    marginTop: 4,
    lineHeight: 34,
  },
  heroBody: {
    marginTop: 2,
  },
  rewardCard: {
    marginTop: theme.spacing.lg,
    marginHorizontal: theme.spacing.gutter,
    padding: theme.spacing.lg,
    gap: 6,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.orangeLight,
    borderWidth: 1,
    borderColor: 'rgba(255,119,0,0.28)',
  },
  rewardLabel: {
    fontSize: 11.5,
    letterSpacing: 0.9,
  },
  rewardText: {
    lineHeight: 21,
  },
  actions: {
    padding: theme.spacing.gutter,
    paddingTop: theme.spacing.lg,
    gap: theme.spacing.sm,
  },
  cta: {
    minHeight: 54,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.orange,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: theme.spacing.lg,
  },
  ctaText: {
    fontFamily: 'HankenGrotesk_800ExtraBold',
    fontSize: 16,
    letterSpacing: 0.3,
  },
  later: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radii.md,
  },
  laterText: {
    fontSize: 14.5,
  },
  pressed: {
    opacity: 0.72,
  },
});

import type { PropsWithChildren } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppButton } from '@/components/app-button';
import { AppText, OnLight } from '@/components/app-text';
import { warningText } from '@/lib/arrival-check';
import { theme } from '@/theme';

type Props = {
  /** Metres from the pickup; null hides it. */
  distanceM: number | null;
  /** The fix is flagged fake: the words say so. */
  mocked?: boolean;
  /** The button locks after the first tap. */
  locked: boolean;
  onGo: () => void;
  onHere: () => void;
};

/**
 * "You're 300 m from the pickup." Go to pickup (sends nothing) or I'm here (sends it). Drawn in the screen, not a
 * native Modal, so it can never fight the chat, the call screen or the emergency sheet for the top.
 */
export function ArrivalWarning({ distanceM, mocked = false, locked, onGo, onHere }: Props) {
  if (distanceM === null) return null;
  return (
    <View style={styles.overlay} accessibilityViewIsModal pointerEvents="box-none">
      <Pressable accessible={false} importantForAccessibility="no" style={styles.backdrop} onPress={locked ? undefined : onGo} />
      <View style={styles.sheet} accessibilityLiveRegion="assertive">
        <OnLight>
          <AppText variant="h2" accessibilityRole="header">{warningText(distanceM, mocked)}</AppText>
        </OnLight>
        <AppButton title="Go to pickup" onPress={onGo} disabled={locked} />
        <AppButton title="I'm here" variant="ghost" onPress={onHere} disabled={locked} loading={locked} />
      </View>
    </View>
  );
}

/**
 * The screen plus its warning on top. While the warning shows, the screen behind is hidden from screen readers
 * (the backdrop already takes the touches).
 */
export function ArrivalLayer({ warningUp, warning, children }: PropsWithChildren<{ warningUp: boolean; warning: React.ReactNode }>) {
  return (
    <View style={styles.flex}>
      <View
        style={styles.flex}
        importantForAccessibility={warningUp ? 'no-hide-descendants' : 'auto'}
        accessibilityElementsHidden={warningUp}>
        {children}
      </View>
      {warning}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  overlay: { ...StyleSheet.absoluteFillObject, justifyContent: 'flex-end', zIndex: 1000, elevation: 1000 },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: {
    gap: theme.spacing.md,
    padding: theme.spacing.gutter,
    paddingBottom: theme.spacing.xl,
    backgroundColor: theme.colors.offWhite,
    borderTopLeftRadius: theme.radii.lg,
    borderTopRightRadius: theme.radii.lg,
    borderTopWidth: theme.borders.thick,
    borderColor: theme.colors.borderLight,
  },
});

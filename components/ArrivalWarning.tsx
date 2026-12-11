import { Modal, Pressable, StyleSheet, View } from 'react-native';

import { AppButton } from '@/components/app-button';
import { AppText, OnLight } from '@/components/app-text';
import { warningText } from '@/lib/arrival-check';
import { theme } from '@/theme';

type Props = {
  /** Metres from the pickup; null hides it. */
  distanceM: number | null;
  /** The fix is flagged fake: the words say so. */
  mocked?: boolean;
  /** iOS: the modal has finished closing. */
  onDismiss?: () => void;
  /** The button locks after the first tap. */
  locked: boolean;
  onGo: () => void;
  onHere: () => void;
};

/** "You're 300 m from the pickup." Go to pickup (sends nothing) or I'm here (sends it). */
export function ArrivalWarning({ distanceM, mocked = false, locked, onGo, onHere, onDismiss }: Props) {
  return (
    <Modal animationType="slide" transparent visible={distanceM !== null} onRequestClose={onGo} onDismiss={onDismiss}>
      <View style={styles.backdrop}>
        <Pressable accessible={false} importantForAccessibility="no" style={styles.flex} onPress={locked ? undefined : onGo} />
        <View style={styles.sheet} accessibilityViewIsModal>
          <OnLight>
            <AppText variant="h2" accessibilityRole="header">{distanceM === null ? '' : warningText(distanceM, mocked)}</AppText>
          </OnLight>
          <AppButton title="Go to pickup" onPress={onGo} disabled={locked} />
          <AppButton title="I'm here" variant="ghost" onPress={onHere} disabled={locked} loading={locked} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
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

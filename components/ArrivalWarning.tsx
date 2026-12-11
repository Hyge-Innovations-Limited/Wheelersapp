import type { PropsWithChildren } from 'react';
import { useEffect, useRef } from 'react';
import { AccessibilityInfo, BackHandler, findNodeHandle, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppButton } from '@/components/app-button';
import { AppText, OnLight } from '@/components/app-text';
import { warningText } from '@/lib/arrival-check';
import { theme } from '@/theme';

type Props = {
  /** Metres from the pickup; null hides it. */
  distanceM: number | null;
  /** The fix is flagged fake: the words say so. */
  mocked?: boolean;
  /** The button tapped first spins; both lock. */
  answered: 'go' | 'here' | null;
  onGo: () => void;
  onHere: () => void;
};

/**
 * "You're 300 m from the pickup." Go to pickup (sends nothing) or I'm here (sends it). Drawn in the screen, not a
 * native Modal, so it can never fight the chat, the call screen or the emergency sheet for the top.
 */
export function ArrivalWarning({ distanceM, mocked = false, answered, onGo, onHere }: Props) {
  const insets = useSafeAreaInsets();
  const locked = answered !== null;
  const shown = distanceM !== null;
  // Android Back closes only the card (Go to pickup); the driver stays on the trip screen.
  useEffect(() => {
    if (!shown) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!locked) onGo();
      return true;
    });
    return () => sub.remove();
  }, [shown, locked, onGo]);
  // Screen readers: move focus to the header when the card shows (about 300 ms later, once it is drawn). iPhone
  // VoiceOver is also told the words; on Android the focus move reads the header, so announcing too would read it twice.
  const headerRef = useRef<View>(null);
  useEffect(() => {
    if (!shown) return;
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(warningText(distanceM, mocked));
    const timer = setTimeout(() => {
      const node = headerRef.current ? findNodeHandle(headerRef.current) : null;
      if (node) AccessibilityInfo.setAccessibilityFocus(node);
    }, 300);
    return () => clearTimeout(timer);
  }, [shown, distanceM, mocked]);
  if (distanceM === null) return null;
  return (
    <View style={styles.overlay} accessibilityViewIsModal pointerEvents="box-none">
      <Pressable accessible={false} importantForAccessibility="no" style={styles.backdrop} onPress={locked ? undefined : onGo} />
      <View style={[styles.sheet, { paddingBottom: theme.spacing.xl + insets.bottom }]}>
        <OnLight>
          <View ref={headerRef} accessible accessibilityRole="header">
            <AppText variant="h2">{warningText(distanceM, mocked)}</AppText>
          </View>
        </OnLight>
        <AppButton title="Go to pickup" onPress={onGo} disabled={locked} />
        <AppButton title="I'm here" variant="ghost" onPress={onHere} disabled={locked} loading={answered === 'here'} loadingTitle="Sending…" />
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
    backgroundColor: theme.colors.offWhite,
    borderTopLeftRadius: theme.radii.lg,
    borderTopRightRadius: theme.radii.lg,
    borderTopWidth: theme.borders.thick,
    borderColor: theme.colors.borderLight,
  },
});

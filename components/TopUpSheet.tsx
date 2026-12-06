import { useIsFocused } from '@react-navigation/native';
import { Href, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';

import { AppText, OnLight } from '@/components/app-text';
import { hostTopUp, TOP_UP_MESSAGE } from '@/lib/top-up-gate';
import { theme } from '@/theme';

/**
 * "Top up your wallet to continue" (lib/top-up-gate.ts): what a driver who owes past the cash limit sees when they
 * try to take a ride. No amount here; Top up opens the wallet, which shows it and the account to pay into.
 *
 * Put once in each driver screen a bid can be sent from. Only the screen in front draws it. `overTabs` on a request
 * screen that sits over the tabs (incoming request, pending bid).
 */
const WALLET = '/driver/(tabs)/wallet' as Href;

export function TopUpSheet({ overTabs = false }: { overTabs?: boolean }) {
  const router = useRouter();
  const focused = useIsFocused();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!focused) {
      setOpen(false);
      return undefined;
    }
    return hostTopUp(() => setOpen(true));
  }, [focused]);

  const close = () => setOpen(false);
  const topUp = () => {
    setOpen(false);
    if (!overTabs) {
      router.push(WALLET);
      return;
    }
    // From a request screen: one pop back to the tabs that also switches to Wallet, as leaving for Active does
    // (lib/driver-active-bids.ts). A push from here would put a second copy of the tabs on the stack. The request
    // stays in the list: leaving its screen never declines it.
    // After the sheet has slid away: iOS will not leave a screen while a sheet over it is still closing.
    setTimeout(() => {
      try {
        router.dismissTo(WALLET);
      } catch {
        try {
          router.replace(WALLET);
        } catch {
          /* stay */
        }
      }
    }, 350);
  };

  return (
    <Modal animationType="slide" transparent visible={open} onRequestClose={close}>
      <View style={styles.backdrop}>
        <Pressable accessibilityLabel="Close" style={styles.flex} onPress={close} />
        <View accessibilityViewIsModal style={styles.sheet}>
          <OnLight>
            <AppText accessibilityRole="header" variant="h2">
              {TOP_UP_MESSAGE}
            </AppText>
            <Pressable accessibilityRole="button" onPress={topUp} style={({ pressed }) => [styles.yes, pressed && styles.dim]}>
              <AppText variant="label">Top up</AppText>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={close} style={({ pressed }) => [styles.no, pressed && styles.dim]}>
              <AppText variant="label">Not now</AppText>
            </Pressable>
          </OnLight>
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
  yes: {
    minHeight: 50,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.orange,
    alignItems: 'center',
    justifyContent: 'center',
  },
  no: {
    minHeight: 50,
    borderRadius: theme.radii.sm,
    borderWidth: theme.borders.thick,
    borderColor: theme.colors.black,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dim: { opacity: 0.6 },
});

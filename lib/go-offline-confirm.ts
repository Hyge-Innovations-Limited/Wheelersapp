import { Alert } from 'react-native';

import { alwaysOnNow } from '@/lib/always-online-rules';

/**
 * Go Offline asks first (Timi, 1 Jan 2027): Always online puts drivers online on open, the big button then says
 * Go Offline, and drivers tapped it from habit. True only on "Go offline".
 *
 * A driver who said Yes to Always online is not taken offline at all (option C, Timi 1 Jan 2027: bring him back
 * straight away; only turning Always online off in Settings stops it): they are told so, with a way to Settings.
 */
export function confirmGoOffline(options: { onSettings?: () => void } = {}): Promise<boolean> {
  return new Promise((resolve) => {
    if (alwaysOnNow()) {
      Alert.alert(
        'Always online is on',
        'You stay online for ride requests. To go offline, turn off Always online in Settings.',
        [
          { text: 'OK', style: 'cancel', onPress: () => resolve(false) },
          { text: 'Settings', onPress: () => { resolve(false); options.onSettings?.(); } },
        ],
        { cancelable: true, onDismiss: () => resolve(false) },
      );
      return;
    }
    Alert.alert(
      'Go offline?',
      "You won't get ride requests.",
      [
        { text: 'Stay online', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Go offline', style: 'destructive', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

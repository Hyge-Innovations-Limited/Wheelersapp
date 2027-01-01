import { Alert } from 'react-native';

/**
 * Go Offline asks first (Timi, 1 Jan 2027): Always online puts drivers online on open, the big button then says
 * Go Offline, and drivers tapped it from habit. A tapped Go Offline also stops Always online waking them, so a
 * reflex tap cost them every request until they tapped Go Online again. True only on "Go offline".
 */
export function confirmGoOffline(): Promise<boolean> {
  return new Promise((resolve) => {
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

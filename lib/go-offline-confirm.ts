import { Alert } from 'react-native';

import { alwaysOnNow, goOfflineHoursNow } from '@/lib/always-online-rules';

/** "5:40 pm": the time a Yes driver comes back online. */
function backAt(hours: number, now: number): string {
  return new Date(now + hours * 3600_000).toLocaleTimeString('en-NG', { hour: 'numeric', minute: '2-digit' });
}

/**
 * Go Offline asks first (Timi, 1 Jan 2027): Always online puts drivers online on open, the big button then says
 * Go Offline, and drivers tapped it from habit. True only on "Go offline".
 *
 * Always online on (Timi, 2 Jan 2027): the tap lasts the server's hours (3), then we bring them back. The question
 * says when. An older server that does not send the hours: the plain question.
 */
export function confirmGoOffline(now: number = Date.now()): Promise<boolean> {
  const hours = alwaysOnNow() ? goOfflineHoursNow() : null;
  const title = hours ? `Go offline for ${hours === 1 ? '1 hour' : `${hours} hours`}?` : 'Go offline?';
  const body = hours ? `We'll put you back online at ${backAt(hours, now)}.` : "You won't get ride requests.";
  return new Promise((resolve) => {
    Alert.alert(
      title,
      body,
      [
        { text: 'Stay online', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Go offline', style: 'destructive', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

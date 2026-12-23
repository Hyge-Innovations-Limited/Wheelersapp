import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { AppText } from '@/components/app-text';
import { theme } from '@/theme';

/** Blinking red "Scheduled ride · 9:30 AM". Still under Reduce Motion. */
export function ScheduledBadge({ label }: { label: string }) {
  const opacity = useSharedValue(1);
  const [still, setStill] = useState(false);

  useEffect(() => {
    let live = true;
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((reduce) => {
        if (live) setStill(reduce);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (still) {
      cancelAnimation(opacity);
      opacity.value = 1;
      return;
    }
    opacity.value = withRepeat(
      withSequence(withTiming(0.25, { duration: 550 }), withTiming(1, { duration: 550 })),
      -1,
      false,
    );
    return () => cancelAnimation(opacity);
  }, [opacity, still]);

  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));

  return (
    <Animated.View style={style} accessibilityRole="text" accessibilityLabel={label}>
      <AppText variant="monoSmall" color={theme.colors.red}>
        {label}
      </AppText>
    </Animated.View>
  );
}

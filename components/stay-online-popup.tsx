import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Modal, Pressable, StyleSheet, View } from "react-native";
import Svg, { Circle, Path, Rect } from "react-native-svg";

import { AppButton } from "@/components/app-button";
import { AppText, OnLight } from "@/components/app-text";
import { setPopupHost, type PopupIcon, type PopupSpec } from "@/lib/stay-online-popup";
import { theme } from "@/theme";

const GREEN_ICON = "#00A877";

function Icon({ name, color }: { name: PopupIcon; color: string }) {
  const common = { fill: "none", stroke: color, strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return (
    <Svg width={28} height={28} viewBox="0 0 24 24" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {name === "online" ? (
        <>
          <Path d="M12 12.5v.01" {...common} />
          <Path d="M8.5 9a5 5 0 0 1 7 0" {...common} />
          <Path d="M5.5 6a9 9 0 0 1 13 0" {...common} />
          <Path d="M12 13v7" {...common} />
        </>
      ) : null}
      {name === "location" ? (
        <>
          <Path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" {...common} />
          <Circle cx={12} cy={9.5} r={2.5} {...common} />
        </>
      ) : null}
      {name === "locationOff" ? (
        <>
          <Path d="M9.2 4.2A7 7 0 0 1 19 9.5c0 1.7-.7 3.4-1.7 5" {...common} />
          <Path d="M15.4 17.6C13.8 19.5 12 21 12 21s-7-6.2-7-11.5c0-1 .2-2 .6-2.9" {...common} />
          <Path d="M3 3l18 18" {...common} />
        </>
      ) : null}
      {name === "bell" ? (
        <>
          <Path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" {...common} />
          <Path d="M10 20a2 2 0 0 0 4 0" {...common} />
        </>
      ) : null}
      {name === "battery" ? (
        <>
          <Rect x={3} y={7} width={16} height={10} rx={2.5} {...common} />
          <Path d="M21 10.5v3" {...common} />
          <Path d="M11.5 9l-2 3h3l-2 3" {...common} />
        </>
      ) : null}
      {name === "check" ? <Path d="M5 12.5l4.5 4.5L19 7.5" {...common} /> : null}
    </Svg>
  );
}

/**
 * Draws the Stay online popups (lib/stay-online-popup.ts): a small card in the middle of a dimmed screen, one at a
 * time, with the step dots, an icon, a title, one line and the buttons. Mounted once at the root.
 */
export function StayOnlinePopupHost() {
  const [spec, setSpec] = useState<PopupSpec | null>(null);
  const resolver = useRef<((answer: boolean) => void) | null>(null);
  const scale = useRef(new Animated.Value(1)).current;

  useEffect(() => setPopupHost((next) => new Promise<boolean>((resolve) => {
    // A popup still open answers "no" first, so no caller waits forever.
    resolver.current?.(false);
    resolver.current = resolve;
    setSpec(next);
  })), []);

  useEffect(() => {
    if (!spec) return;
    let cancelled = false;
    void AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (cancelled || reduce) return;
      scale.setValue(0.94);
      Animated.timing(scale, { toValue: 1, duration: 200, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [spec, scale]);

  const answer = (value: boolean) => {
    const resolve = resolver.current;
    resolver.current = null;
    setSpec(null);
    resolve?.(value);
  };

  const ringBg = spec?.done ? theme.colors.successLight : theme.colors.orangeLight;
  const ringFg = spec?.done ? GREEN_ICON : theme.colors.orange;

  return (
    <Modal
      visible={spec !== null}
      transparent
      animationType="fade"
      statusBarTranslucent
      // Android back: the quiet button's answer when there is one; a popup that must lead on stays.
      onRequestClose={() => { if (spec?.secondary) answer(false); }}>
      <View style={styles.backdrop}>
        {spec ? (
          <Animated.View accessibilityViewIsModal style={[styles.card, { transform: [{ scale }] }]}>
            <OnLight>
              {spec.step ? (
                <View style={styles.dots} accessibilityLabel={`Step ${spec.step.at} of ${spec.step.of}`}>
                  {Array.from({ length: spec.step.of }, (_, i) => (
                    <View key={i} style={[styles.dot, i + 1 === spec.step!.at ? styles.dotOn : null]} />
                  ))}
                </View>
              ) : null}
              <View style={[styles.ring, { backgroundColor: ringBg }]}>
                <Icon name={spec.icon} color={ringFg} />
              </View>
              <AppText variant="h1" color={theme.colors.black} style={styles.title} accessibilityRole="header">{spec.title}</AppText>
              {spec.body ? <AppText variant="body" color={theme.colors.muted} style={styles.body}>{spec.body}</AppText> : null}
              <View style={styles.buttons}>
                <AppButton title={spec.primary} onPress={() => answer(true)} />
                {spec.secondary ? (
                  <Pressable onPress={() => answer(false)} style={styles.quiet} accessibilityRole="button" hitSlop={4}>
                    <AppText variant="bodyMedium" color={theme.colors.muted}>{spec.secondary}</AppText>
                  </Pressable>
                ) : null}
              </View>
            </OnLight>
          </Animated.View>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(13,13,13,0.5)", alignItems: "center", justifyContent: "center", padding: 28 },
  card: {
    width: "100%",
    maxWidth: 360,
    backgroundColor: theme.colors.white,
    borderRadius: theme.radii.xl,
    paddingTop: 28,
    paddingHorizontal: 24,
    paddingBottom: 16,
    alignItems: "center",
  },
  dots: { flexDirection: "row", gap: 5, alignItems: "center", justifyContent: "center", marginBottom: 12 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: theme.colors.borderLight },
  dotOn: { width: 18, backgroundColor: theme.colors.orange },
  ring: { width: 60, height: 60, borderRadius: 30, alignItems: "center", justifyContent: "center", alignSelf: "center", marginBottom: 12 },
  title: { textAlign: "center", fontSize: 22, lineHeight: 26, marginBottom: 8 },
  body: { textAlign: "center", lineHeight: 21 },
  buttons: { alignSelf: "stretch", gap: 4, marginTop: 20 },
  quiet: { height: 48, alignItems: "center", justifyContent: "center" },
});

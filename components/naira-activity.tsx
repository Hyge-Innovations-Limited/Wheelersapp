import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef } from "react";
import { AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, View } from "react-native";

import { rider, RText } from "@/components/rider/kit";
import type { NairaOrder } from "@/lib/api";
import { depositState, nairaGets, ngnExact, type DepositTone } from "@/lib/naira-rules";

const { colors } = rider;
const YELLOW = "#E9A800";
const YELLOW_SOFT = "#FFF4D1";

/**
 * The state of a naira deposit as a ring (Timi, 21 Dec 2026): a yellow ring that turns while the money moves, a
 * green tick once it is in, red when it did not go through. The change pops once.
 */
export function DepositRing({ tone, size = 36 }: { tone: DepositTone; size?: number }) {
  const spin = useRef(new Animated.Value(0)).current;
  const pop = useRef(new Animated.Value(1)).current;
  const was = useRef(tone);

  useEffect(() => {
    if (tone !== "processing") return;
    let loop: Animated.CompositeAnimation | null = null;
    let live = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (!live || reduce) return;
      spin.setValue(0);
      loop = Animated.loop(Animated.timing(spin, { toValue: 1, duration: 1100, easing: Easing.linear, useNativeDriver: true }));
      loop.start();
    });
    return () => {
      live = false;
      loop?.stop();
    };
  }, [tone, spin]);

  useEffect(() => {
    if (was.current === "processing" && tone !== "processing") {
      pop.setValue(0.6);
      Animated.spring(pop, { toValue: 1, friction: 4, tension: 120, useNativeDriver: true }).start();
    }
    was.current = tone;
  }, [tone, pop]);

  const box = { width: size, height: size, borderRadius: size / 2 };
  if (tone === "processing") {
    const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
    return (
      <View style={[styles.center, box, { backgroundColor: YELLOW_SOFT }]}>
        <Animated.View style={[box, styles.arc, { borderColor: YELLOW, borderTopColor: "transparent", transform: [{ rotate }] }]} />
      </View>
    );
  }
  const done = tone === "done";
  return (
    <Animated.View style={[styles.center, box, { backgroundColor: done ? colors.green : colors.danger, transform: [{ scale: pop }] }]}>
      <Ionicons color={colors.card} name={done ? "checkmark" : "close"} size={Math.round(size * 0.55)} />
    </Animated.View>
  );
}

/** One deposit row in Activity: ring, what it is and where it stands, the coins and the naira. */
export function NairaDepositRow({ order, nowMs, last, onPress }: { order: NairaOrder; nowMs: number; last?: boolean; onPress: () => void }) {
  const { tone, label } = depositState(order, nowMs);
  const gets = nairaGets(order);
  const when = new Date(order.createdAt).toLocaleDateString("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const amount = `${gets.amount.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${gets.coin}`;
  return (
    <Pressable
      accessibilityHint="Opens the deposit"
      accessibilityLabel={`Added with naira, ${amount}, ${label}`}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.row, last ? null : styles.divider, pressed ? styles.pressed : null]}
    >
      <DepositRing size={34} tone={tone} />
      <View style={styles.grow}>
        <RText numberOfLines={1} variant="bodyBold">Added with naira</RText>
        <RText color={tone === "processing" ? "#8A6200" : tone === "failed" ? colors.danger : colors.muted} numberOfLines={1} variant="small">
          {tone === "done" ? `${when} · Stellar` : label}
        </RText>
      </View>
      <View style={styles.right}>
        <RText color={tone === "done" ? colors.green : tone === "failed" ? colors.muted : colors.ink} style={[styles.mono, tone === "failed" ? styles.struck : null]} variant="smallBold">{`+${amount}`}</RText>
        <RText color={colors.muted} style={styles.mono} variant="small">{ngnExact(order.amountNgn)}</RText>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: "center", justifyContent: "center" },
  arc: { position: "absolute", borderWidth: 3 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 64, paddingVertical: 10 },
  divider: { borderBottomWidth: 1, borderBottomColor: colors.line },
  pressed: { opacity: 0.72 },
  grow: { flex: 1, minWidth: 0 },
  right: { alignItems: "flex-end" },
  mono: { fontVariant: ["tabular-nums"] },
  struck: { textDecorationLine: "line-through" },
});

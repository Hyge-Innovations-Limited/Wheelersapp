import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { RBack, rider } from "@/components/rider/kit";
import { findingSheetTop } from "@/lib/finding-sheet";

const { colors, gutter, radius } = rider;
const SHEET_MS = 280;

/**
 * Finding drivers: the map, and a panel that pulls down to show it (as Home's). Down, `peek` (the steps, the title,
 * the price) stays in view; `children` scroll under it.
 */
export function FindingSheet({
  mapHeight,
  map,
  peek,
  children,
}: {
  /** The map's height with the panel up. */
  mapHeight: number;
  /** The whole map, `height` tall; `spare`: how much of it, above and below, the panel hides with it up. */
  map: (height: number, spare: number) => ReactNode;
  peek: ReactNode;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const [rootHeight, setRootHeight] = useState(0);
  const [peekHeight, setPeekHeight] = useState(0);
  const [viewHeight, setViewHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);
  const [open, setOpen] = useState(true);

  const height = rootHeight > 0 ? rootHeight : window.height;
  const top = findingSheetTop({ height, mapHeight, peekHeight, topInset: insets.top });
  const closedOffset = peekHeight > 0 ? Math.max(0, height - top - peekHeight) : 0;
  const scrolls = contentHeight > viewHeight + 1;

  const translateY = useSharedValue(0);
  const closedY = useSharedValue(0);
  const dragStart = useSharedValue(0);
  useEffect(() => {
    closedY.value = closedOffset;
    translateY.value = withTiming(open ? 0 : closedOffset, { duration: SHEET_MS });
  }, [closedOffset, closedY, open, translateY]);

  const [headerPan, bodyPan] = useMemo(() => {
    const make = (enabled: boolean) =>
      Gesture.Pan()
        .enabled(enabled)
        .activeOffsetY([-10, 10])
        .failOffsetX([-24, 24])
        .onStart(() => {
          dragStart.value = translateY.value;
        })
        .onUpdate((event) => {
          translateY.value = Math.min(closedY.value, Math.max(0, dragStart.value + event.translationY));
        })
        .onEnd((event) => {
          const goDown = event.velocityY > 500 || (event.velocityY > -500 && translateY.value > closedY.value / 2);
          translateY.value = withTiming(goDown ? closedY.value : 0, { duration: SHEET_MS });
          runOnJS(setOpen)(!goDown);
        });
    // Where the lower part scrolls, swipes there scroll it; the top part still moves the panel.
    return [make(true), make(!scrolls)];
  }, [closedY, dragStart, scrolls, translateY]);

  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: translateY.value }] }));
  // The map's middle stays in the part the panel leaves uncovered.
  const mapStyle = useAnimatedStyle(() => ({ transform: [{ translateY: (top + translateY.value - height) / 2 }] }));

  return (
    <View onLayout={(event) => setRootHeight(event.nativeEvent.layout.height)} style={styles.root}>
      <Animated.View style={[styles.map, mapStyle]}>{map(height, Math.max(0, (height - top) / 2))}</Animated.View>

      <Animated.View style={[styles.sheet, { top }, sheetStyle]}>
        <GestureDetector gesture={headerPan}>
          <View onLayout={(event) => setPeekHeight(event.nativeEvent.layout.height)} style={styles.peek}>
            <Pressable
              accessibilityLabel={open ? "Pull down to see the map" : "Pull up"}
              accessibilityRole="button"
              accessibilityState={{ expanded: open }}
              onPress={() => setOpen((current) => !current)}
              style={styles.handleButton}>
              <View style={styles.handle} />
            </Pressable>
            {peek}
          </View>
        </GestureDetector>
        <GestureDetector gesture={bodyPan}>
          <View
            accessibilityElementsHidden={!open}
            importantForAccessibility={open ? "auto" : "no-hide-descendants"}
            style={styles.flex}>
            <ScrollView
              bounces={false}
              contentContainerStyle={styles.body}
              onContentSizeChange={(_width, next) => setContentHeight(next)}
              onLayout={(event) => setViewHeight(event.nativeEvent.layout.height)}
              scrollEnabled={scrolls}
              showsVerticalScrollIndicator={false}>
              {children}
            </ScrollView>
          </View>
        </GestureDetector>
      </Animated.View>

      <View style={[styles.back, { top: insets.top + 12 }]}>
        <RBack />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, overflow: "hidden", backgroundColor: colors.tint },
  flex: { flex: 1 },
  map: { position: "absolute", top: 0, left: 0, right: 0 },
  back: { position: "absolute", left: gutter },
  sheet: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.cream,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
  },
  peek: { gap: 14, paddingHorizontal: gutter, paddingBottom: 14 },
  handleButton: { height: 44, marginBottom: -22, alignItems: "center", justifyContent: "flex-start" },
  handle: { width: 48, height: 5, marginTop: 10, borderRadius: 3, backgroundColor: "#B8AE9E" },
  body: { flexGrow: 1, gap: 14, paddingHorizontal: gutter, paddingBottom: 12 },
});

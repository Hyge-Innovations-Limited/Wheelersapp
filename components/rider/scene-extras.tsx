import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, StyleSheet, Text, View } from "react-native";

import { brand } from "@/constants/brand";
import { theme } from "@/theme";

/**
 * Small moving pieces drawn over the car scene, each showing in a second what
 * a sentence would take longer to say: a price being agreed, a car coming to
 * a pickup, money being earned. All of them hold still for anyone who has
 * asked the phone to reduce motion.
 */

function useMotion(run: () => Animated.CompositeAnimation | null, rest: () => void) {
  useEffect(() => {
    let animation: Animated.CompositeAnimation | null = null;
    let cancelled = false;
    void AccessibilityInfo.isReduceMotionEnabled().then((still) => {
      if (cancelled) return;
      if (still) {
        rest();
        return;
      }
      animation = run();
      animation?.start();
    });
    return () => {
      cancelled = true;
      animation?.stop();
    };
    // Each caller's animation is built once, from refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/** Round fares a Lagos rider would recognise: ₦5,000 to ₦8,000 in steps of ₦500. */
const FARES = [5000, 5500, 6000, 6500, 7000, 7500, 8000];
const anotherFare = (last: number): number => {
  const choices = FARES.filter((fare) => fare !== last);
  return choices[Math.floor(Math.random() * choices.length)];
};

/**
 * A price being agreed, over and over: the rider names it, a driver takes it.
 * The whole idea of Wheelers, shown before a word is read.
 */
export function PriceTalk({ bottom }: { bottom: number }) {
  // A different round fare each time, picked at random, never the same twice running.
  const [fare, setFare] = useState(() => anotherFare(0));
  const offer = useRef(new Animated.Value(0)).current;
  const deal = useRef(new Animated.Value(0)).current;

  useMotion(
    () => {
      const round = Animated.sequence([
        Animated.timing(offer, { toValue: 1, duration: 320, easing: Easing.out(Easing.back(1.6)), useNativeDriver: true }),
        Animated.delay(700),
        Animated.timing(deal, { toValue: 1, duration: 320, easing: Easing.out(Easing.back(1.8)), useNativeDriver: true }),
        Animated.delay(1700),
        Animated.parallel([
          Animated.timing(offer, { toValue: 0, duration: 260, useNativeDriver: true }),
          Animated.timing(deal, { toValue: 0, duration: 260, useNativeDriver: true }),
        ]),
        Animated.delay(450),
      ]);
      const loop = {
        start: () => {
          const again = () =>
            round.start(({ finished }) => {
              if (!finished) return;
              setFare((current) => anotherFare(current));
              round.reset();
              again();
            });
          again();
        },
        stop: () => round.stop(),
      } as unknown as Animated.CompositeAnimation;
      return loop;
    },
    () => {
      offer.setValue(1);
      deal.setValue(1);
    },
  );

  const pop = (value: Animated.Value) => ({
    opacity: value,
    transform: [{ scale: value.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1] }) }],
  });

  return (
    <View pointerEvents="none" style={[styles.talk, { bottom }]}>
      <Animated.View style={[styles.bubble, styles.offer, pop(offer)]}>
        <Text style={styles.bubbleSmall}>You offer</Text>
        <Text style={styles.bubblePrice}>{`₦${fare.toLocaleString("en-NG")}`}</Text>
      </Animated.View>
      <Animated.View style={[styles.bubble, styles.deal, pop(deal)]}>
        <Ionicons color={brand.ink} name="checkmark-circle" size={18} />
        <Text style={styles.dealText}>Driver accepts</Text>
      </Animated.View>
    </View>
  );
}

/** Where the rider is waiting: a pin with a ring going out from it, and the car on its way there. */
export function PickupPin({ bottom, right }: { bottom: number; right: number }) {
  const ring = useRef(new Animated.Value(0)).current;
  useMotion(
    () => Animated.loop(Animated.timing(ring, { toValue: 1, duration: 1600, easing: Easing.out(Easing.quad), useNativeDriver: true })),
    () => ring.setValue(0),
  );
  return (
    <View pointerEvents="none" style={[styles.pin, { bottom, right }]}>
      <Animated.View
        style={[
          styles.ring,
          {
            opacity: ring.interpolate({ inputRange: [0, 1], outputRange: [0.55, 0] }),
            transform: [{ scale: ring.interpolate({ inputRange: [0, 1], outputRange: [0.4, 2.2] }) }],
          },
        ]}
      />
      <Ionicons color={theme.colors.orange} name="location" size={30} />
    </View>
  );
}

/** Money coming off a car at work: naira chips rising one after another. */
export function EarningCoins({ bottom }: { bottom: number }) {
  const coins = useRef([0, 1, 2].map(() => new Animated.Value(0))).current;
  useMotion(
    () =>
      Animated.loop(
        Animated.stagger(
          620,
          coins.map((coin) =>
            Animated.sequence([
              Animated.timing(coin, { toValue: 1, duration: 1500, easing: Easing.out(Easing.quad), useNativeDriver: true }),
              Animated.timing(coin, { toValue: 0, duration: 0, useNativeDriver: true }),
              Animated.delay(360),
            ]),
          ),
        ),
      ),
    () => coins[0].setValue(0.35),
  );
  return (
    <View pointerEvents="none" style={[styles.coins, { bottom }]}>
      {coins.map((coin, index) => (
        <Animated.View
          key={index}
          style={[
            styles.coin,
            { left: 34 + index * 46 },
            {
              opacity: coin.interpolate({ inputRange: [0, 0.15, 0.75, 1], outputRange: [0, 1, 1, 0] }),
              transform: [
                { translateY: coin.interpolate({ inputRange: [0, 1], outputRange: [0, -46] }) },
                { scale: coin.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0.6, 1, 1] }) },
              ],
            },
          ]}>
          <Text style={styles.coinText}>+₦</Text>
        </Animated.View>
      ))}
    </View>
  );
}

/** The back door on the car (DriveScene's car, 204 by 100), and where the person walks from and to (their middle). */
const BACK_DOOR = { left: 52, top: 25, width: 46, height: 44 };
const WALK_FROM = 236;
const WALK_TO = BACK_DOOR.left + BACK_DOOR.width / 2;
/** The person: 20 wide, 70 tall, feet on the ground under the wheels (y 99). */
const PERSON = { width: 20, height: 70 };
const SKIN = "#A0673F";

const styles = StyleSheet.create({
  doorway: { position: "absolute", ...BACK_DOOR, borderRadius: 3, backgroundColor: "#0D0D0D" },
  backDoor: {
    position: "absolute",
    ...BACK_DOOR,
    transformOrigin: "right",
    borderRadius: 3,
    borderWidth: 1,
    borderColor: "rgba(0,0,0,0.3)",
    backgroundColor: theme.colors.orange,
  },
  backDoorWindow: { position: "absolute", left: 1, top: 1, width: 42, height: 19, borderTopLeftRadius: 12, backgroundColor: "#2B2B2B" },
  backDoorHandle: { position: "absolute", left: 32, top: 26, width: 9, height: 3, borderRadius: 1.5, backgroundColor: "rgba(0,0,0,0.35)" },
  person: { position: "absolute", left: WALK_FROM - PERSON.width / 2, top: 99 - PERSON.height, ...PERSON },
  personHead: { position: "absolute", left: 2, top: 0, width: 16, height: 16, borderRadius: 8, backgroundColor: SKIN },
  personBody: { position: "absolute", left: 1, top: 18, width: 18, height: 28, borderRadius: 7, backgroundColor: "#FFF8EC" },
  personLeg: { position: "absolute", top: 44, width: 6, height: 26, borderRadius: 3, backgroundColor: "#CFC6B8", transformOrigin: "top" },
  personArm: { position: "absolute", left: 7, top: 20, width: 5, height: 24, borderRadius: 2.5, backgroundColor: SKIN, transformOrigin: "top" },
  talk: { position: "absolute", left: 0, right: 0, alignItems: "center", gap: 8 },
  bubble: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderWidth: theme.borders.thick,
    borderColor: brand.ink,
    borderRadius: 999,
  },
  offer: { backgroundColor: theme.colors.white, marginRight: 96 },
  deal: { backgroundColor: theme.colors.orange, marginLeft: 96 },
  bubbleSmall: { ...theme.typography.bodySmall, color: brand.muted },
  bubblePrice: { ...theme.typography.label, color: brand.ink, fontVariant: ["tabular-nums"] },
  dealText: { ...theme.typography.label, color: brand.ink },
  pin: { position: "absolute", width: 34, height: 34, alignItems: "center", justifyContent: "center" },
  ring: { position: "absolute", width: 30, height: 30, borderRadius: 15, backgroundColor: theme.colors.orange },
  coins: { position: "absolute", alignSelf: "center", width: 204, height: 60 },
  coin: {
    position: "absolute",
    bottom: 0,
    minWidth: 40,
    alignItems: "center",
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderWidth: theme.borders.thick,
    borderColor: brand.ink,
    borderRadius: 999,
    backgroundColor: "#D8F5E7",
  },
  coinText: { ...theme.typography.label, color: brand.ink },
});

/**
 * Someone getting into the car (Timi, 31 Dec 2026: "they see a person trying to enter the car" on Book a Ride):
 * they walk up from the right, the back door opens, they get in, it shuts; then again. Drawn on the car
 * (DriveScene `onCar`), in the car's own points, so it moves with the car as it pulls up. `startAfterMs`: once
 * the car has stopped. For anyone who asked for less motion: standing at the closed door.
 */
export function GettingIn({ startAfterMs = 0 }: { startAfterMs?: number }) {
  const show = useRef(new Animated.Value(0)).current;
  const walk = useRef(new Animated.Value(0)).current;
  const door = useRef(new Animated.Value(0)).current;
  const inside = useRef(new Animated.Value(0)).current;
  useMotion(
    () => {
      const to = (value: Animated.Value, toValue: number, duration: number, easing = Easing.inOut(Easing.quad)) =>
        Animated.timing(value, { toValue, duration, easing, useNativeDriver: true });
      return Animated.sequence([
        Animated.delay(startAfterMs),
        Animated.loop(
          Animated.sequence([
            to(show, 1, 250),
            to(walk, 1, 1600, Easing.linear),
            Animated.delay(150),
            to(door, 1, 260, Easing.out(Easing.cubic)),
            to(inside, 1, 380, Easing.in(Easing.quad)),
            to(door, 0, 260, Easing.in(Easing.cubic)),
            Animated.delay(1400),
            // Back to the start, unseen, for the next one.
            Animated.parallel([to(show, 0, 0), to(walk, 0, 0), to(inside, 0, 0)]),
          ]),
        ),
      ]);
    },
    () => {
      show.setValue(1);
      walk.setValue(1);
    },
  );

  // Six strides along the walk: legs and arm swing, the body bobs.
  const strides = [0, 1 / 12, 3 / 12, 5 / 12, 7 / 12, 9 / 12, 11 / 12, 1];
  const swing = (degrees: number) =>
    walk.interpolate({ inputRange: strides, outputRange: strides.map((_, i) => (i === 0 || i === strides.length - 1 ? "0deg" : `${i % 2 ? degrees : -degrees}deg`)) });
  const bobIn = [0, 1 / 12, 2 / 12, 3 / 12, 4 / 12, 5 / 12, 6 / 12, 7 / 12, 8 / 12, 9 / 12, 10 / 12, 11 / 12, 1];

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {/* The back door: dark inside behind it, the door itself swinging out on its front edge. */}
      <View style={styles.doorway} />
      <Animated.View
        style={[
          styles.backDoor,
          { transform: [{ perspective: 300 }, { rotateY: door.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "-70deg"] }) }] },
        ]}>
        <View style={styles.backDoorWindow} />
        <View style={styles.backDoorHandle} />
      </Animated.View>

      <Animated.View
        style={[
          styles.person,
          {
            opacity: Animated.multiply(show, inside.interpolate({ inputRange: [0, 0.7, 1], outputRange: [1, 1, 0] })),
            transform: [
              { translateX: walk.interpolate({ inputRange: [0, 1], outputRange: [0, WALK_TO - WALK_FROM] }) },
              { translateY: Animated.add(walk.interpolate({ inputRange: bobIn, outputRange: bobIn.map((_, i) => (i % 2 ? -2 : 0)) }), inside.interpolate({ inputRange: [0, 1], outputRange: [0, -8] })) },
              { scale: inside.interpolate({ inputRange: [0, 1], outputRange: [1, 0.7] }) },
            ],
          },
        ]}>
        <View style={styles.personHead} />
        <View style={styles.personBody} />
        <Animated.View style={[styles.personLeg, { left: 4, transform: [{ rotate: swing(22) }] }]} />
        <Animated.View style={[styles.personLeg, { left: 10, transform: [{ rotate: swing(-22) }] }]} />
        <Animated.View style={[styles.personArm, { transform: [{ rotate: swing(-26) }] }]} />
      </Animated.View>
    </View>
  );
}

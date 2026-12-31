import { Ionicons } from "@expo/vector-icons";
import { Redirect, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Modal, Pressable, StyleSheet, View } from "react-native";
import Animated, { FadeIn, FadeInDown, SlideInDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppButton } from "@/components/app-button";
import { AppScreen } from "@/components/app-screen";
import { AppText, OnLight } from "@/components/app-text";
import { BackArrow } from "@/components/back-arrow";
import { DriveScene } from "@/components/rider/drive-scene";
import { EarningCoins, GettingIn } from "@/components/rider/scene-extras";
import { WheelersWordmark } from "@/components/wheelers-wordmark";
import { brand } from "@/constants/brand";
import { isDriverApp, publicEntryRoute, switchAppSide } from "@/lib/app-variant";
import { theme } from "@/theme";

/** Drive: the car drives off, then the driver side. */
const DRIVE_OFF_MS = 420;

const SCENE_HEIGHT = 190;

/**
 * What a driver sends to sign up, shown before the app switches to the driver side (Timi, 31 Dec 2026: riders
 * tapped Drive by mistake and found themselves asked for a licence). The words are the sign-up steps' own.
 */
const DRIVER_NEEDS: readonly { icon: keyof typeof Ionicons.glyphMap; label: string }[] = [
  { icon: "card-outline", label: "Driver's licence" },
  { icon: "happy-outline", label: "Face check" },
  { icon: "car-outline", label: "Car details and photos" },
  { icon: "document-text-outline", label: "Car papers" },
];

type Going = null | "drive";

/** Book a Ride or Drive. Riders go on to their phone number; drivers to driver sign-in. */
export default function ChooseScreen() {
  const router = useRouter();
  // "I already have an account": the same two doors, worded for signing in.
  const returning = useLocalSearchParams<{ have?: string }>().have === "1";
  const [switching, setSwitching] = useState(false);
  const [going, setGoing] = useState<Going>(null);
  const [preview, setPreview] = useState(false);
  // Back on this screen: the cars come in again (a new scene).
  const [round, setRound] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useFocusEffect(
    useCallback(() => {
      return () => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        setGoing((was) => {
          if (was) setRound((r) => r + 1);
          return null;
        });
      };
    }, []),
  );
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  if (isDriverApp) {
    return <Redirect href={publicEntryRoute} />;
  }

  function ride() {
    setPreview(false);
    router.push("/rider-phone");
  }

  /** The car leaves with them in it, then `next`; at once for anyone who asked for less motion. */
  async function leaveThen(next: () => void) {
    if (going) return;
    setGoing("drive");
    const still = await AccessibilityInfo.isReduceMotionEnabled().catch(() => false);
    if (still) {
      next();
      return;
    }
    timer.current = setTimeout(next, DRIVE_OFF_MS);
  }

  async function switchToDriver() {
    if (switching) return;
    setSwitching(true);
    try {
      // The app restarts on the driver side and opens driver sign-in.
      await switchAppSide("driver");
    } finally {
      setSwitching(false);
    }
  }

  function drive() {
    setPreview(false);
    void leaveThen(() => void switchToDriver());
  }

  return (
    <AppScreen backgroundColor={brand.cream} contentStyle={styles.content}>
      <BackArrow />

      {/* The wordmark and type of driver sign-in, so nothing changes size on the way there. */}
      <View style={styles.top}>
        <WheelersWordmark ink="black" style={styles.orangeMark} width={180} />
        <AppText style={styles.center} variant="h2">
          {returning ? "Which account is yours?" : "Ride or drive?"}
        </AppText>
      </View>

      {/* Two doors of the same size, each showing what is behind it: on Book a Ride the
          car has pulled up and someone gets in; on Drive the car is earning. */}
      <View style={styles.doors}>
        <Door
          hint={returning ? "Sign in as a rider with your phone number" : "Book a ride and set your own price"}
          dark
          locked={going !== null}
          onPress={ride}
          order={0}
          round={round}
          subtitle={returning ? "Sign in with your phone number." : undefined}
          title="Book a Ride"
        />
        <Door
          disabled={switching}
          hint={returning ? "Sign in as a driver with your phone number" : "Earn money driving with Wheelers"}
          leaving={going === "drive"}
          locked={going !== null}
          // Signing in: a driver knows what they signed up with. New: first see what driving asks for.
          onPress={returning ? drive : () => setPreview(true)}
          order={1}
          round={round}
          subtitle={returning ? "Sign in with your phone number." : "Earn on your schedule."}
          title="Drive"
        />
      </View>

      <DriverPreview onClose={() => setPreview(false)} onDrive={drive} onRide={ride} visible={preview} />
    </AppScreen>
  );
}

/** What driving asks for, before the switch: go on as a driver, or book a ride instead. */
function DriverPreview({ visible, onDrive, onRide, onClose }: { visible: boolean; onDrive: () => void; onRide: () => void; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal animationType="none" onRequestClose={onClose} statusBarTranslucent transparent visible={visible}>
      <OnLight>
        <Animated.View entering={FadeIn.duration(180)} style={styles.backdrop}>
          <Pressable accessibilityLabel="Close" accessibilityRole="button" onPress={onClose} style={StyleSheet.absoluteFill} />
          <Animated.View entering={SlideInDown.duration(320)} style={[styles.sheet, { paddingBottom: theme.spacing.lg + insets.bottom }]}>
            <View style={styles.grabber} />
            <AppText color={brand.ink} variant="h2">
              To drive, you&apos;ll send
            </AppText>
            <View style={styles.needs}>
              {DRIVER_NEEDS.map((need, index) => (
                <Animated.View entering={FadeInDown.delay(120 + index * 70).duration(260)} key={need.label} style={styles.need}>
                  <View style={styles.needIcon}>
                    <Ionicons color={brand.ink} name={need.icon} size={20} />
                  </View>
                  <AppText color={brand.ink} variant="body">
                    {need.label}
                  </AppText>
                </Animated.View>
              ))}
            </View>
            <AppButton onPress={onDrive} title="Continue as a driver" />
            <AppButton onPress={onRide} title="I want to book a ride" variant="ghost" />
          </Animated.View>
        </Animated.View>
      </OnLight>
    </Modal>
  );
}

function Door({
  title,
  subtitle,
  hint,
  dark,
  order,
  disabled,
  leaving,
  locked,
  round,
  onPress,
}: {
  title: string;
  /** Under the title; none on Book a Ride (Timi: less on that door). */
  subtitle?: string;
  hint: string;
  /** The ink door (Book a Ride); the other is the white one (Drive). */
  dark?: boolean;
  /** 0 for the first door, 1 for the second: they arrive one after the other. */
  order: number;
  disabled?: boolean;
  /** The car drives off (the person is in it). */
  leaving?: boolean;
  /** On the way to the next screen: taps do nothing, and the door does not dim. */
  locked?: boolean;
  /** A new round brings the car in again. */
  round: number;
  onPress: () => void;
}) {
  return (
    <Animated.View entering={FadeInDown.delay(80 + order * 120).duration(380)} style={styles.doorWrap}>
      <Pressable
        accessibilityHint={hint}
        accessibilityLabel={title}
        accessibilityRole="button"
        disabled={disabled || leaving || locked}
        onPress={onPress}
        style={({ pressed }) => [styles.door, dark ? styles.doorDark : null, pressed && styles.pressed, disabled && styles.disabled]}>
        <OnLight>
        <View style={styles.doorTop}>
          <View style={styles.doorWords}>
            <AppText color={dark ? theme.colors.orange : brand.ink} variant="h2">
              {title}
            </AppText>
            {subtitle ? (
              <AppText color={dark ? "#CFC6B8" : brand.muted} variant="bodySmall">
                {subtitle}
              </AppText>
            ) : null}
          </View>
          <View style={[styles.arrow, dark ? styles.arrowDark : null]}>
            <OnLight>
            <Ionicons color={brand.ink} name="arrow-forward" size={22} />
            </OnLight>
          </View>
        </View>
        <DriveSceneAfter leaving={!!leaving} key={round} order={order} round={round} dark={dark}>
          {dark ? null : <EarningCoins bottom={106} />}
        </DriveSceneAfter>
        </OnLight>
      </Pressable>
    </Animated.View>
  );
}

/** The door's car scene. On Book a Ride (dark) the car pulls up and stays: someone gets in. */
function DriveSceneAfter({ leaving, order, round, dark, children }: { leaving: boolean; order: number; round: number; dark?: boolean; children: React.ReactNode }) {
  // Back on the screen (a new round): the car comes in at once, not after the doors' first entrance.
  const arriveDelay = round === 0 ? 200 + order * 160 : 0;
  return (
    <DriveScene
      arrive
      arriveDelay={arriveDelay}
      dash={dark ? "#3A3A3A" : brand.hairline}
      ground="transparent"
      height={SCENE_HEIGHT}
      onCar={dark ? <GettingIn startAfterMs={arriveDelay + 760} /> : null}
      parked={dark}
      leaving={leaving}
      showSkyline={false}>
      {children}
    </DriveScene>
  );
}

const styles = StyleSheet.create({
  // The clean black artwork inked orange: the orange file's edges are rough at this size.
  orangeMark: { tintColor: theme.colors.orange },
  content: { paddingTop: theme.spacing.lg, gap: theme.spacing.xl },
  top: { alignItems: "center", gap: theme.spacing.lg, paddingTop: theme.spacing.lg },
  center: { textAlign: "center" },
  doors: { flex: 1, gap: theme.spacing.md, paddingBottom: theme.spacing.lg },
  doorWrap: { flex: 1 },
  door: {
    flex: 1,
    justifyContent: "space-between",
    paddingTop: theme.spacing.lg,
    borderWidth: theme.borders.thick,
    borderColor: brand.ink,
    borderRadius: theme.radius.sm,
    backgroundColor: theme.colors.white,
    overflow: "hidden",
  },
  doorDark: { backgroundColor: brand.ink },
  doorTop: { flexDirection: "row", alignItems: "flex-start", gap: theme.spacing.md, paddingHorizontal: theme.spacing.lg },
  doorWords: { flex: 1, gap: 4 },
  arrow: {
    width: 46,
    height: 46,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: theme.borders.thick,
    borderColor: brand.ink,
    borderRadius: 23,
    backgroundColor: theme.colors.white,
  },
  arrowDark: { backgroundColor: theme.colors.orange, borderColor: theme.colors.orange },
  pressed: { opacity: 0.9, transform: [{ scale: 0.985 }] },
  disabled: { opacity: 0.6 },
  backdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.45)" },
  sheet: {
    gap: theme.spacing.md,
    paddingTop: theme.spacing.sm,
    paddingHorizontal: theme.spacing.lg,
    borderTopLeftRadius: theme.radius.lg,
    borderTopRightRadius: theme.radius.lg,
    borderWidth: theme.borders.thick,
    borderBottomWidth: 0,
    borderColor: brand.ink,
    backgroundColor: brand.cream,
  },
  grabber: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: brand.hairline, marginBottom: theme.spacing.sm },
  needs: { gap: theme.spacing.sm, marginBottom: theme.spacing.sm },
  need: { flexDirection: "row", alignItems: "center", gap: theme.spacing.md },
  needIcon: {
    width: 38,
    height: 38,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: theme.borders.thick,
    borderColor: brand.ink,
    borderRadius: 19,
    backgroundColor: theme.colors.white,
  },
});

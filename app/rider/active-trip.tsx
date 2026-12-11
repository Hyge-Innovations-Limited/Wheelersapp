import { Ionicons } from "@expo/vector-icons";
import { useIsFocused } from "@react-navigation/native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { EmergencyButton } from "@/components/emergency-button";
import { LiveMap } from "@/components/live-map";
import { RAvatar, RBack, RLink, RText, naira, rider } from "@/components/rider/kit";
import { useCallDriver } from "@/components/rider/use-call-driver";
// WAITING_PRICE off (Timi, 11 Dec 2026): the deal sheet is off.
import { WaitingCard, WaitingLine } from "@/components/rider/waiting-card";
// import { WaitingCard, WaitingDealSheet, WaitingLine } from "@/components/rider/waiting-card";
// import { waitingAskKey } from "@/lib/waiting";
import { SafetySheet } from "@/components/rider/safety-sheets";
import { SafetyTipCard, SafetyTipsSheet } from "@/components/rider/safety-tip";
import { LockIcon } from "@/components/security-icons";
import { dueSafetyMoment, safetyStageFor, type SafetyMoment } from "@/lib/rider-safety";
import { groupStopLine, groupTripTitle } from "@/lib/rider-group-trip";
import { GroupNoteBanner } from "@/components/rider/group-offer-sheet";
import { loadSafetySeen, markSafetySeen, safetySeen } from "@/lib/safety-seen";
import { estimateEtaMinutes } from "@/lib/geo";
import { useAppLocation } from "@/lib/location";
import {
  getAdditionalStopCount,
  parseRideItineraryParam,
  serializeRideItinerary,
} from "@/lib/ride-route";
import { useRideSession } from "@/lib/ride-session";
import { isTripChatOpen, useTripChatOpenRequests, useTripChatUnread } from "@/lib/trip-chat";
import { useGoHome } from "@/hooks/use-go-home";
import { useSearchAgainRedirect } from "@/hooks/use-search-again-redirect";

const { colors, fonts } = rider;

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** "Adeola Odeku Street, Victoria Island, Lagos" → "Adeola Odeku Street". */
function shortPlace(address: string | null | undefined): string {
  return (address ?? "").split(",")[0]?.trim() ?? "";
}

/** The trip from the moment a driver is confirmed until it ends: driver on the way, then the ride itself. */
export default function RiderActiveTripScreen() {
  const router = useRouter();
  const goHome = useGoHome();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const isFocused = useIsFocused();
  const { backgroundGranted, requestBackgroundLocationAccess } = useAppLocation();
  const params = useLocalSearchParams<{
    itinerary?: string | string[];
  }>();
  const fallbackItinerary = useMemo(
    () => parseRideItineraryParam(params.itinerary),
    [params.itinerary],
  );
  const { currentRide, chatMessages } = useRideSession();
  // WAITING_PRICE off (Timi, 11 Dec 2026): sendWaiting was only for the deal sheet.
  // const { currentRide, chatMessages, sendWaiting } = useRideSession();
  // Safety (Timi, 14 Nov 2026): "Before you get in" while the driver comes; "Trip started · This trip
  // is recorded" when it runs and the driver's phone records it. Each once per trip, on this screen only.
  const [seenReady, setSeenReady] = useState(false);
  const [safetySheet, setSafetySheet] = useState<SafetyMoment | null>(null);
  // Every safety tip of the ride (the card under the driver shows the one for now).
  const [tipsOpen, setTipsOpen] = useState(false);
  useEffect(() => { void loadSafetySeen().finally(() => setSeenReady(true)); }, []);
  useEffect(() => {
    if (!seenReady || safetySheet || !isFocused || !currentRide) return;
    const due = dueSafetyMoment(currentRide, safetySeen);
    if (!due) return;
    markSafetySeen(`${due}:${currentRide.rideId}`);
    // Started and recorded: "before" is past, never shown after it.
    if (due === "start") markSafetySeen(`before:${currentRide.rideId}`);
    setSafetySheet(due);
  }, [seenReady, safetySheet, isFocused, currentRide]);
  // WAITING_PRICE off (Timi, 11 Dec 2026): the waiting price sheet, its auto-open at 5 minutes and its send.
  // // The waiting price (Timi, 16 Nov 2026): when the free minutes end the sheet asks once (keep the driver
  // // waiting at a price, or cancel), and once more for each price the driver asks. Never over the safety sheet.
  // const [waitSheet, setWaitSheet] = useState(false);
  // const [waitSending, setWaitSending] = useState(false);
  // const [waitError, setWaitError] = useState<string | null>(null);
  // const [waitTick, setWaitTick] = useState(0);
  // const waitingNow = currentRide?.status === "matched" ? currentRide.waiting ?? null : null;
  // useEffect(() => {
  //   if (!waitingNow?.deal) return;
  //   const timer = setInterval(() => setWaitTick((n) => n + 1), 1000);
  //   return () => clearInterval(timer);
  // }, [waitingNow?.deal]);
  // useEffect(() => {
  //   if (!seenReady || !isFocused || waitSheet || safetySheet || !currentRide || !waitingNow) return;
  //   const key = waitingAskKey(currentRide.rideId, waitingNow);
  //   if (!key || safetySeen(key)) return;
  //   markSafetySeen(key);
  //   setWaitError(null);
  //   setWaitSheet(true);
  // }, [seenReady, isFocused, waitSheet, safetySheet, currentRide, waitingNow, waitTick]);
  // // Agreed, started or gone meanwhile: the sheet goes.
  // const dealOpen = Boolean(waitingNow?.deal && waitingNow.deal.rateNgn === null && waitingNow.stoppedAtMs === null);
  // useEffect(() => {
  //   if (waitSheet && !dealOpen) setWaitSheet(false);
  // }, [waitSheet, dealOpen]);
  // async function answerWaiting(action: "offer" | "accept", ngn: number) {
  //   if (waitSending) return;
  //   setWaitSending(true);
  //   setWaitError(null);
  //   try {
  //     await sendWaiting(action, ngn);
  //     setWaitSheet(false);
  //   } catch (failure) {
  //     setWaitError(failure instanceof Error ? failure.message : "Could not send that. Try again.");
  //   } finally {
  //     setWaitSending(false);
  //   }
  // }
  const itinerary = currentRide?.itinerary ?? fallbackItinerary;
  const extraStops = getAdditionalStopCount(itinerary);
  const serializedItinerary = serializeRideItinerary(itinerary);
  const backgroundPromptedRef = useRef(false);

  const rideId = currentRide?.rideId ?? null;
  const status = currentRide?.status;
  const hasRide = Boolean(currentRide);
  const matched = status === "matched";
  const active = status === "active";
  const live = matched || active;
  const driver = currentRide?.driver;
  const location = currentRide?.driverLocation;

  const unread = useTripChatUnread(chatMessages, rideId, "RIDER");
  // A tapped chat notification opens the chat from here.
  useTripChatOpenRequests(rideId, () => {
    if (!isTripChatOpen(rideId)) router.push("/rider-chat");
  });
  const { canCall, busy: callBusy, checking: callChecking, callDriver } = useCallDriver(currentRide);

  useEffect(() => {
    if (
      backgroundPromptedRef.current ||
      backgroundGranted ||
      (currentRide?.status !== "matched" && currentRide?.status !== "active")
    ) {
      return;
    }

    backgroundPromptedRef.current = true;
    void requestBackgroundLocationAccess();
  }, [
    backgroundGranted,
    currentRide?.status,
    requestBackgroundLocationAccess,
  ]);

  // Where the trip goes next. Only while this screen is the one showing: it
  // stays mounted behind the others, and must not pull the rider off them.
  useEffect(() => {
    if (!isFocused) return;
    if (status === "completed") {
      router.replace("/rider/trip-rating");
      return;
    }
    if (status === "cancelled") {
      Alert.alert("Ride cancelled", "This ride has been cancelled.");
      goHome();
      return;
    }
    // The driver pulled out and the search goes on: useSearchAgainRedirect moves on.
    if (status === "bidding") return;
    if (!hasRide) {
      // After a restart the trip is fetched again once the connection is up: give it a moment.
      const timer = setTimeout(() => goHome(), 3000);
      return () => clearTimeout(timer);
    }
  }, [hasRide, isFocused, router, status, goHome]);

  // The driver pulled out and the search goes on (searchingAgain): back to Finding drivers.
  useSearchAgainRedirect("replace");

  const destination = itinerary.stops[itinerary.stops.length - 1] ?? "";
  const firstName = driver?.driverName?.trim().split(/\s+/)[0];
  const headline = matched
    ? `${firstName || "Your driver"} is on the way`
    : active
      ? `Heading to ${shortPlace(destination) || "your destination"}`
      : "Finding your driver";

  // Live first: the distance arrives with every driver GPS update, so the
  // minutes tick down as the driver moves; etaSeconds is the opening value.
  const etaMinutes = !matched
    ? null
    : isNumber(location?.distanceToNextStopKm)
      ? estimateEtaMinutes(location.distanceToNextStopKm)
      : driver?.etaSeconds
        ? Math.max(1, Math.ceil(driver.etaSeconds / 60))
        : null;
  // The safety tip for where the ride is (lib/rider-safety safetyStageFor): still until the moment changes.
  const tipCard = currentRide?.safetyCards
    ? currentRide.safetyCards.byStage[safetyStageFor({ status: currentRide.status, arrived: Boolean(currentRide.waiting), etaMinutes })] ?? null
    : null;
  const kmLeft = active && isNumber(location?.distanceToNextStopKm) ? location.distanceToNextStopKm : null;
  const nextStop = shortPlace(location?.nextStopAddress);
  const chip = etaMinutes
    ? { label: "Arrives in", value: `${etaMinutes} min` }
    : kmLeft !== null
      ? { label: extraStops > 0 ? "To next stop" : "Distance left", value: `${kmLeft.toFixed(1)} km` }
      : null;

  const movement = location?.isStale
    ? "Driver location paused. Waiting for the next update."
    : kmLeft !== null
      ? `${kmLeft.toFixed(1)} km to ${nextStop || "go"}`
      : null;
  // How much of the planned distance has been driven, when the server reports both.
  const progress =
    active && isNumber(location?.totalDistanceKm) && isNumber(currentRide?.plannedDistanceKm) && currentRide.plannedDistanceKm > 0
      ? Math.min(1, Math.max(0, location.totalDistanceKm / currentRide.plannedDistanceKm))
      : null;

  const agreed = driver?.lockedFareNgn;
  const price = isNumber(agreed) ? agreed : currentRide?.fareEstimateNgn;
  const nameLine = [driver?.driverName?.trim() || "Your driver", isNumber(driver?.driverRating) ? driver.driverRating.toFixed(1) : null]
    .filter(Boolean)
    .join(" · ");

  const mapHeight = Math.round(Math.min(active ? 360 : 320, Math.max(230, windowHeight * 0.36)));

  if (!currentRide) {
    return (
      <View style={[styles.screen, styles.waiting]}>
        <StatusBar style="dark" />
        <ActivityIndicator color={colors.ink} />
        <RText color={colors.muted}>Looking for your trip</RText>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />
      <LiveMap
        destination={currentRide.route?.destination}
        driverLocation={currentRide.driverLocation}
        fitPadding={{ top: insets.top + 76, right: 28, bottom: 56, left: 28 }}
        height={mapHeight}
        initialCenter={currentRide.route?.pickup}
        pickup={currentRide.route?.pickup}
        route={currentRide.route?.route}
        stops={currentRide.route?.stops}>
        <View pointerEvents="box-none" style={[styles.mapTop, { top: insets.top + 8 }]}>
          <RBack
            onPress={() => {
              if (router.canGoBack()) router.back();
              else goHome();
            }}
          />
          {chip ? (
            <View accessibilityLabel={`${chip.label} ${chip.value}`} accessible style={styles.chip}>
              <RText color={colors.onInkMuted} style={styles.chipLabel}>
                {chip.label}
              </RText>
              <RText color={colors.orange} variant="figure">
                {chip.value}
              </RText>
            </View>
          ) : null}
        </View>
      </LiveMap>

      <ScrollView
        bounces={false}
        contentContainerStyle={[styles.sheetContent, { paddingBottom: insets.bottom + 22 }]}
        showsVerticalScrollIndicator={false}
        style={styles.sheet}>
        <View style={styles.headline}>
          <RText accessibilityRole="header" numberOfLines={2} style={styles.title} variant="heading">
            {headline}
          </RText>
          {movement ? (
            <RText accessibilityLiveRegion="polite" color={colors.muted} style={styles.sub}>
              {movement}
            </RText>
          ) : null}
        </View>

        {progress !== null ? (
          <View
            accessibilityLabel={`${Math.round(progress * 100)} percent of the trip done`}
            accessibilityRole="progressbar"
            style={styles.track}>
            <View style={[styles.fill, { width: `${Math.round(progress * 100)}%` }]} />
          </View>
        ) : null}

        {driver ? (
          <View style={styles.driver}>
            <RAvatar name={driver.driverName} photoKey={driver.driverPhotoKey} size={56} uri={driver.driverPhotoUrl} />
            <View style={styles.driverText}>
              <RText numberOfLines={1} style={styles.driverName}>
                {nameLine}
              </RText>
              {driver.vehicleModel?.trim() ? (
                <RText color={colors.muted} numberOfLines={1} variant="small">
                  {driver.vehicleModel.trim()}
                </RText>
              ) : null}
            </View>
            {driver.vehiclePlate?.trim() ? (
              <View accessibilityLabel={`Plate ${driver.vehiclePlate.trim()}`} accessible style={styles.plate}>
                <RText style={styles.plateText}>{driver.vehiclePlate.trim()}</RText>
              </View>
            ) : null}
          </View>
        ) : null}

        {live && tipCard ? (
          <View style={styles.tip}>
            <SafetyTipCard card={tipCard} />
            <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setTipsOpen(true)} style={styles.tipAll}>
              <RText color={colors.orangeText} variant="caption">See all safety tips</RText>
            </Pressable>
          </View>
        ) : null}

        {/* Waiting time: the free minutes, then the time waited, while the driver is at the pickup; after, what it came to. */}
        {matched && currentRide.waiting ? <WaitingCard waiting={currentRide.waiting} /> : null}
        {/* WAITING_PRICE off (Timi, 11 Dec 2026):
        {matched && currentRide.waiting ? (
          <WaitingCard onAnswer={() => { setWaitError(null); setWaitSheet(true); }} waiting={currentRide.waiting} />
        ) : null}
        */}
        {active && currentRide.waitingLine ? <WaitingLine text={currentRide.waitingLine} /> : null}

        {/* The trip code, until the trip starts: the driver cannot start without it. */}
        {currentRide.tripCode && matched ? (
          <View
            accessibilityLabel={`Your trip code is ${currentRide.tripCode.split("").join(" ")}. Give this code to your driver when you get in.`}
            accessible
            style={styles.code}>
            <View style={styles.codeText}>
              <View style={styles.codeLabel}>
                <LockIcon color={colors.onInkMuted} size={13} />
                <RText color={colors.onInkMuted} variant="small">
                  Your trip code
                </RText>
              </View>
              <RText color={colors.onInkSoft} style={styles.codeNote}>
                Give this code to your driver when you get in.
              </RText>
            </View>
            <RText color={colors.orange} style={styles.codeDigits}>
              {currentRide.tripCode}
            </RText>
          </View>
        ) : null}

        {/* A group ride: who else is in the car and every stop in order, yours in orange. */}
        {live && currentRide.group ? (
          <View style={styles.group}>
            <RText style={styles.groupTitle}>{groupTripTitle(currentRide.group)}</RText>
            {currentRide.group.stops.map((stop, index) => (
              <View key={`${stop.kind}:${index}`} style={styles.groupStop}>
                <View style={[styles.groupDot, stop.yours && styles.groupDotYours, stop.done && styles.groupDotDone]} />
                <RText
                  color={stop.done ? colors.muted : stop.yours ? colors.orangeText : colors.ink}
                  numberOfLines={1}
                  style={[styles.groupLine, stop.yours && styles.groupLineYours, stop.done && styles.groupLineDone]}>
                  {groupStopLine(stop)}
                </RText>
              </View>
            ))}
          </View>
        ) : null}

        {live ? (
          <View style={styles.actions}>
            {canCall || callChecking ? (
              <ActionButton
                disabled={!canCall || callBusy}
                icon="call"
                label="Call"
                onPress={callDriver}
              />
            ) : null}
            <ActionButton
              accessibilityLabel={unread > 0 ? `Chat, ${unread} unread` : "Chat"}
              badge={unread}
              icon="chatbubble-ellipses"
              label="Chat"
              onPress={() => router.push("/rider-chat")}
            />
          </View>
        ) : null}

        <View style={styles.price}>
          <View style={styles.priceText}>
            <RText color={colors.muted} style={styles.priceLabel}>
              {isNumber(agreed) ? (currentRide?.paysCash ? "Pay your driver in cash" : "Agreed price") : "Estimated price"}
            </RText>
            <RText numberOfLines={2} style={styles.priceTo}>
              To {destination}
            </RText>
          </View>
          {isNumber(price) ? (
            <RText style={styles.priceAmount} variant="figure">
              {naira(price)}
            </RText>
          ) : null}
        </View>

        <Pressable
          accessibilityLabel="Add or change stop"
          accessibilityRole="button"
          onPress={() =>
            router.push({
              pathname: "/destination-search",
              params: {
                flowMode: "trip-edit",
                itinerary: serializedItinerary,
              },
            })
          }
          style={({ pressed }) => [styles.stops, pressed ? styles.pressed : null]}>
          <Ionicons color={colors.ink} name="add-circle-outline" size={22} />
          <View style={styles.priceText}>
            <RText variant="bodyBold">Add or change stop</RText>
            {extraStops > 0 ? (
              <RText color={colors.muted} variant="small">
                {extraStops} extra stop{extraStops === 1 ? "" : "s"} on this trip
              </RText>
            ) : null}
          </View>
          <Ionicons color={colors.muted} name="chevron-forward" size={18} />
        </Pressable>

        <View style={styles.spacer} />

        <View style={styles.foot}>
          {/* Once the trip has started it can't be cancelled (the server refuses too): Support and Emergency stay. */}
          {active ? null : (
            <RLink
              accessibilityLabel="Cancel ride"
              color={colors.danger}
              onPress={() => router.push("/rider-cancel")}
              title="Cancel ride"
            />
          )}
          <RLink
            accessibilityLabel="Chat with support"
            onPress={() => router.push("/support/chat")}
            title="Support"
          />
          {/* Reaches our safety team; it only means anything while the trip is live. */}
          <EmergencyButton rideId={currentRide.rideId} role="RIDER" />
        </View>
      </ScrollView>
      {/* WAITING_PRICE off (Timi, 11 Dec 2026):
      <WaitingDealSheet
        error={waitError}
        onAccept={(ngn) => void answerWaiting("accept", ngn)}
        onCancelRide={() => {
          setWaitSheet(false);
          router.push("/rider-cancel");
        }}
        onClose={() => setWaitSheet(false)}
        onSend={(ngn) => void answerWaiting("offer", ngn)}
        sending={waitSending}
        waiting={waitSheet && dealOpen ? waitingNow : null}
      />
      */}
      {currentRide?.safetyCards ? (
        <SafetyTipsSheet cards={currentRide.safetyCards} currentKey={tipCard?.key ?? null} onClose={() => setTipsOpen(false)} open={tipsOpen} />
      ) : null}
      <SafetySheet
        button={safetySheet === "start" ? "OK" : "Got it"}
        onClose={() => setSafetySheet(null)}
        recorded={safetySheet === "start"}
        tips={safetySheet === "before" ? currentRide.safety?.before : undefined}
        title={safetySheet === "start" ? "Trip started" : safetySheet === "before" ? "Before you get in" : null}
      />
      {/* A group ride moved (Ada is in, you're next; someone left): said once. */}
      <GroupNoteBanner note={currentRide.group ? currentRide.groupNote : null} />
    </View>
  );
}

function ActionButton({
  icon,
  label,
  onPress,
  disabled,
  badge = 0,
  accessibilityLabel,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  badge?: number;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.action, disabled ? styles.dimmed : null, pressed ? styles.pressed : null]}>
      <Ionicons color={colors.ink} name={icon} size={20} />
      <RText variant="bodyBold">{label}</RText>
      {badge > 0 ? (
        <View style={styles.badge}>
          <RText color="#FFFFFF" style={styles.badgeText}>
            {badge > 9 ? "9+" : badge}
          </RText>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  codeLabel: { flexDirection: "row", alignItems: "center", gap: 6 },
  screen: { flex: 1, backgroundColor: colors.cream },
  waiting: { alignItems: "center", justifyContent: "center", gap: 12 },
  pressed: { opacity: 0.72 },
  dimmed: { opacity: 0.45 },

  mapTop: {
    position: "absolute",
    left: rider.gutter,
    right: rider.gutter,
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
  },
  chip: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 14, backgroundColor: colors.ink },
  chipLabel: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 16 },

  sheet: {
    flex: 1,
    marginTop: -24,
    backgroundColor: colors.cream,
    borderTopLeftRadius: rider.radius.sheet,
    borderTopRightRadius: rider.radius.sheet,
  },
  sheetContent: { flexGrow: 1, paddingHorizontal: rider.gutter, paddingTop: 22, gap: 14 },
  headline: { gap: 4 },
  title: { fontSize: 22, lineHeight: 25 },
  sub: { fontSize: 14, lineHeight: 20 },
  track: { height: 8, borderRadius: 4, backgroundColor: colors.line, overflow: "hidden" },
  fill: { height: 8, borderRadius: 4, backgroundColor: colors.orange },

  driver: { flexDirection: "row", alignItems: "center", gap: 12 },
  tip: { gap: 6 },
  tipAll: { alignSelf: "flex-start", paddingVertical: 2 },
  driverText: { flex: 1, minWidth: 0, gap: 2 },
  driverName: { fontFamily: fonts.bold, fontSize: 16, lineHeight: 21 },
  plate: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: colors.card,
    borderWidth: 2,
    borderColor: colors.ink,
  },
  plateText: { fontFamily: fonts.displayBold, fontSize: 16, lineHeight: 21, letterSpacing: 0.7 },

  group: { gap: 10, padding: 16, borderRadius: 20, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card },
  groupTitle: { fontFamily: fonts.bold, fontSize: 14, lineHeight: 19 },
  groupStop: { flexDirection: "row", alignItems: "center", gap: 10, minWidth: 0 },
  groupDot: { width: 10, height: 10, borderRadius: 5, borderWidth: 2, borderColor: colors.line, backgroundColor: colors.card },
  groupDotYours: { borderColor: colors.orange, backgroundColor: colors.orange },
  groupDotDone: { borderColor: colors.muted, backgroundColor: colors.muted },
  groupLine: { flex: 1, fontFamily: fonts.regular, fontSize: 14, lineHeight: 19 },
  groupLineYours: { fontFamily: fonts.bold },
  groupLineDone: { textDecorationLine: "line-through" },
  code: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    padding: 16,
    borderRadius: 20,
    backgroundColor: colors.ink,
  },
  codeText: { flex: 1, gap: 4 },
  codeNote: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 18 },
  codeDigits: {
    fontFamily: fonts.display,
    fontSize: 36,
    lineHeight: 41,
    letterSpacing: 5,
    fontVariant: ["tabular-nums"],
    flexShrink: 0,
  },

  actions: { flexDirection: "row", gap: 10 },
  action: {
    flex: 1,
    height: 54,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderRadius: rider.radius.md,
    borderWidth: 2,
    borderColor: colors.ink,
    backgroundColor: colors.card,
  },
  badge: {
    minWidth: 22,
    height: 22,
    paddingHorizontal: 6,
    borderRadius: 11,
    backgroundColor: colors.danger,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: { fontFamily: fonts.bold, fontSize: 12, lineHeight: 16 },

  price: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: rider.radius.lg,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
  },
  priceText: { flex: 1, minWidth: 0 },
  priceLabel: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 18 },
  priceTo: { fontFamily: fonts.bold, fontSize: 14, lineHeight: 19 },
  priceAmount: { fontSize: 21, lineHeight: 24, flexShrink: 0 },

  stops: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 52,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: rider.radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },

  spacer: { flexGrow: 1 },
  foot: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
});

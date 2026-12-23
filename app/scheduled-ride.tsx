import { useLocalSearchParams, useRouter, type Href } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useState } from "react";
import { ActivityIndicator, Alert, RefreshControl, StyleSheet, View } from "react-native";

import { RBack, RButton, RCard, RLink, RPill, RScreen, RText, naira, rider } from "@/components/rider/kit";
import { useHasLoaded } from "@/lib/rider-trips";
import { useScheduledRides } from "@/lib/scheduled-rides";
import { parseDate, pickupWords, routeWords, timeWords } from "@/lib/trip-words";

const { colors, fonts } = rider;

const TRIPS_UPCOMING = { pathname: "/rider/history", params: { tab: "scheduled" } } as Href;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default function ScheduledRideScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const id = first(params.id);
  const { rawItems, isLoading, error, cancelItem, refresh } = useScheduledRides(30);
  const loaded = useHasLoaded(isLoading);
  const [cancelling, setCancelling] = useState(false);
  const [pulling, setPulling] = useState(false);

  async function pullRefresh() {
    if (pulling) return;
    setPulling(true);
    try {
      await refresh();
    } finally {
      setPulling(false);
    }
  }
  const ride = rawItems.find((item) => item.id === id) ?? null;

  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace(TRIPS_UPCOMING);
  };

  if (!ride) {
    // The list holds only rides still waiting; one that has started its
    // search and matched, been cancelled, or run out is no longer in it.
    const waiting = !loaded || cancelling;
    return (
      <RScreen contentStyle={styles.screen}>
        <StatusBar style="dark" />
        <RBack onPress={goBack} />
        <View style={styles.center}>
          {waiting ? (
            <>
              <ActivityIndicator accessibilityLabel="Loading your ride" color={colors.ink} />
              <RText color={colors.muted} variant="small">
                Loading your ride
              </RText>
            </>
          ) : error ? (
            <>
              <RText color={colors.muted} style={styles.centerText} variant="small">
                This ride will show here.
              </RText>
              <RButton
                accessibilityLabel="Try again"
                onPress={() => void refresh()}
                size="md"
                style={styles.stretch}
                title="Try again"
                variant="ghost"
              />
              <RLink accessibilityLabel="Go to Trips" onPress={() => router.replace(TRIPS_UPCOMING)} title="Go to Trips" />
            </>
          ) : (
            <>
              <RText style={styles.centerText} variant="heading">
                This ride is no longer scheduled
              </RText>
              <RText color={colors.muted} style={styles.centerText} variant="small">
                It may have started, been cancelled, or its pickup time has passed. Check Trips for your rides.
              </RText>
              <RButton
                accessibilityLabel="Go to Trips"
                onPress={() => router.replace(TRIPS_UPCOMING)}
                size="md"
                style={styles.stretch}
                title="Go to Trips"
              />
            </>
          )}
        </View>
      </RScreen>
    );
  }

  const when = parseDate(ride.scheduledFor);
  // Booked ahead (23 Dec 2026): a driver is held for the pickup time and the fare is set.
  const booking = ride.booking ?? null;
  const price = booking ? booking.agreedFareNgn : ride.fareEstimateNgn;
  const hasPrice = typeof price === "number" && Number.isFinite(price);
  const searching =
    ride.status === "DISPATCHING" ||
    (ride.status === "DISPATCHED" && !booking && (ride.rideStatus === "REQUESTED" || ride.rideStatus === "MATCHING"));
  const car = booking ? [booking.vehicleModel, booking.vehiclePlate].filter(Boolean).join(" · ") : "";

  const steps = booking
    ? [
        { title: "Reminders", body: "From 1 hour before, to you and your driver." },
        {
          title: when ? `${booking.driverName} comes for ${timeWords(when)}` : `${booking.driverName} comes`,
          body: "Paid from your wallet. Cancelling is free.",
        },
      ]
    : [
        { title: "We start the search", body: "Shortly before your pickup time. You get a notification when it starts." },
        { title: "You choose your driver", body: "Open the app to see drivers' offers and accept one." },
        {
          title: when ? `Your driver comes for ${timeWords(when)}` : "Your driver comes",
          body: "You are charged only after you accept a driver.",
        },
      ];

  const confirmCancel = () => {
    Alert.alert(
      "Cancel this ride?",
      `${routeWords(ride.pickupAddress, ride.destAddress)}${when ? `\n${pickupWords(when, new Date())}` : ""}`,
      [
        { text: "Keep ride", style: "cancel" },
        {
          text: "Cancel ride",
          style: "destructive",
          onPress: () => {
            setCancelling(true);
            cancelItem(ride.id, "rider_cancelled_schedule")
              .then(() => {
                router.replace({
                  pathname: "/rider/history",
                  params: { tab: "scheduled", toast: "Scheduled ride cancelled." },
                } as Href);
              })
              .catch((cancelError: unknown) => {
                setCancelling(false);
                Alert.alert(
                  "Could not cancel this ride",
                  cancelError instanceof Error ? cancelError.message : "Please try again.",
                );
              });
          },
        },
      ],
    );
  };

  return (
    <RScreen
      bounces
      contentStyle={styles.screen}
      refreshControl={
        <RefreshControl
          colors={[colors.orange]}
          onRefresh={() => void pullRefresh()}
          refreshing={pulling}
          tintColor={colors.orange}
        />
      }
      scroll>
      <StatusBar style="dark" />
      <View style={styles.header}>
        <RBack onPress={goBack} />
        <RPill label={booking ? "Driver booked" : searching ? "Finding your driver" : "Ride scheduled"} tone="green" />
      </View>

      <View style={styles.head}>
        <View style={styles.headWords}>
          <RText color={colors.muted} variant="small">
            Pickup time
          </RText>
          <RText accessibilityRole="header" style={styles.title} variant="title">
            {when ? pickupWords(when, new Date()) : "Scheduled ride"}
          </RText>
        </View>
        {hasPrice ? (
          <RText color={colors.orangeText} style={styles.price} variant="figure">
            {naira(price)}
          </RText>
        ) : null}
      </View>

      <RCard style={styles.route} tone="card">
        <View style={styles.routeMarks}>
          <View style={styles.markFrom} />
          <View style={styles.markLine} />
          <View style={styles.markTo} />
        </View>
        <View style={styles.routeWords}>
          <RText accessibilityLabel={`Pickup: ${ride.pickupAddress}`} style={styles.address}>
            {ride.pickupAddress}
          </RText>
          <RText accessibilityLabel={`Destination: ${ride.destAddress}`} style={styles.address}>
            {ride.destAddress}
          </RText>
        </View>
      </RCard>

      {booking ? (
        <RCard style={styles.driver} tone="card">
          <RText style={styles.address}>{booking.driverName}</RText>
          {car ? (
            <RText color={colors.muted} variant="small">
              {car}
            </RText>
          ) : null}
        </RCard>
      ) : null}

      <View>
        <RText style={styles.nextLabel} variant="label">
          WHAT HAPPENS NEXT
        </RText>
        {steps.map((step, index) => {
          const last = index === steps.length - 1;
          return (
            <View key={step.title} style={styles.step}>
              <View style={styles.stepRail}>
                <View style={styles.stepDot}>
                  <RText color={colors.orange} maxFontSizeMultiplier={1} style={styles.stepNum}>
                    {index + 1}
                  </RText>
                </View>
                {last ? null : <View style={styles.stepLine} />}
              </View>
              <View style={[styles.stepWords, last ? null : styles.stepWordsGap]}>
                <RText style={styles.stepTitle}>{step.title}</RText>
                <RText color={colors.muted} variant="small">
                  {step.body}
                </RText>
              </View>
            </View>
          );
        })}
      </View>

      <View style={styles.spacer} />
      <RButton
        accessibilityLabel="Done"
        disabled={cancelling}
        onPress={() => router.replace("/rider" as Href)}
        title="Done"
      />
      <RLink
        accessibilityLabel="Cancel scheduled ride"
        accessibilityState={{ disabled: cancelling, busy: cancelling }}
        color={colors.danger}
        disabled={cancelling}
        onPress={confirmCancel}
        title={cancelling ? "Cancelling" : "Cancel scheduled ride"}
      />
    </RScreen>
  );
}

const styles = StyleSheet.create({
  screen: { paddingTop: 10, gap: 14 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  spacer: { flexGrow: 1 },
  stretch: { alignSelf: "stretch", marginTop: 8 },

  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 32 },
  centerText: { textAlign: "center" },

  head: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", gap: 12 },
  headWords: { flex: 1, minWidth: 0, gap: 2 },
  title: { fontSize: 26, lineHeight: 29 },
  price: { fontSize: 22, lineHeight: 28, flexShrink: 0 },

  route: { flexDirection: "row", gap: 14, paddingVertical: 12, paddingHorizontal: 16, borderRadius: rider.radius.lg },
  routeMarks: { alignItems: "center", paddingTop: 5, paddingBottom: 5 },
  markFrom: { width: 12, height: 12, borderRadius: 6, backgroundColor: colors.ink },
  markLine: { width: 2, flexGrow: 1, marginVertical: 4, backgroundColor: colors.line },
  markTo: { width: 12, height: 12, borderRadius: 3, backgroundColor: colors.orange },
  routeWords: { flex: 1, minWidth: 0, gap: 8 },
  driver: { gap: 2, paddingVertical: 12, paddingHorizontal: 16, borderRadius: rider.radius.lg },
  address: { fontFamily: fonts.bold, fontSize: 14, lineHeight: 20 },

  nextLabel: { paddingBottom: 8 },
  step: { flexDirection: "row", gap: 12 },
  stepRail: { alignItems: "center" },
  stepDot: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
  },
  stepNum: { fontFamily: fonts.display, fontSize: 13, lineHeight: 17 },
  stepLine: { width: 2, flexGrow: 1, backgroundColor: colors.line },
  stepWords: { flex: 1, minWidth: 0, gap: 2 },
  stepWordsGap: { paddingBottom: 12 },
  stepTitle: { fontFamily: fonts.bold, fontSize: 14, lineHeight: 20 },
});

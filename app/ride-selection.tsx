import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, AppState, Pressable, ScrollView, StyleSheet, View } from "react-native";

import {
  RBack,
  RButton,
  RCard,
  RLink,
  RScreen,
  RStepBar,
  RText,
  naira,
  rider,
} from "@/components/rider/kit";
import { PriceCard, PriceShimmer } from "@/components/rider/price-card";
import { samePriceReason } from "@/lib/price-reason";
import { AutoBookSheet } from "@/components/rider/auto-book-sheet";
import { TripDetailsBox } from "@/components/rider/trip-details-box";
import { DEFAULT_TRIP_DETAILS, tripDetailsOut, type TripDetails } from "@/lib/trip-details";
import { shouldAskAutoBook } from "@/lib/ride-pay";
import { fetchFreshBalanceNgn } from "@/lib/wallet-overview";
import { getAccessTokenWithRetry } from "@/lib/access-token";
import {
  getRideEstimate,
  isBackendConfigured,
  type RideEstimateResponse,
} from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { accountAgreedToBook, askToAcceptBeforeBooking } from "@/lib/booking-consent";
import { resolvePlaceQuery } from "@/lib/google-places";
import { createIdempotencyKey } from "@/lib/idempotency";
import {
  parseRideEstimateParam,
  serializeRideEstimate,
} from "@/lib/ride-estimate";
import {
  parseRideItineraryParam,
  serializeRideItinerary,
} from "@/lib/ride-route";
import { submitScheduledRide } from "@/lib/scheduled-rides";

const { colors } = rider;

/** While the rider is on this screen the price is asked for again this often: traffic and pricing move on the server. */
const PRICE_REFRESH_MS = 60_000;
/** A price that changed shows the loading bar this long, then the new figure, so the change is seen. */
const PRICE_CHANGE_LOADING_MS = 900;

function getLiveEstimateFareNgn(estimate: RideEstimateResponse): number | null {
  if (
    typeof estimate.fareEstimateNgn === "number" &&
    Number.isFinite(estimate.fareEstimateNgn)
  ) {
    return estimate.fareEstimateNgn;
  }
  return null;
}

function hasResolvedLiveEstimate(
  estimate: RideEstimateResponse | null,
): estimate is RideEstimateResponse &
Required<Pick<RideEstimateResponse, "pickup" | "destination" | "route">> {
  return Boolean(estimate?.pickup && estimate.destination && estimate.route);
}

function parseScheduledAtParam(
  value: string | string[] | undefined,
): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string" || raw.trim().length === 0) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

function formatScheduledAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "your selected time";
  const dayLabel = new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(date);
  const timeLabel = new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
  return `${dayLabel}, ${timeLabel}`;
}

function getFullPlaceLabel(location: unknown, fallback: string): string {
  if (location && typeof location === "object") {
    const candidate = location as {
      address?: unknown;
      formattedAddress?: unknown;
      fullAddress?: unknown;
      description?: unknown;
      name?: unknown;
      title?: unknown;
      label?: unknown;
    };

    const values = [
      candidate.fullAddress,
      candidate.formattedAddress,
      candidate.address,
      candidate.description,
      candidate.name,
      candidate.title,
      candidate.label,
    ];

    for (const value of values) {
      if (typeof value === "string" && value.trim().length > 0) {
        return value.trim();
      }
    }
  }

  return fallback.trim();
}

type RouteRowKind = "pickup" | "stop" | "destination";

/**
 * Step 1 of getting a ride: the rider names the price drivers will see.
 *
 * Opened with `scheduledAt`, the same screen confirms a ride for later
 * instead: the pickup time takes the place of the Ride now / Schedule choice
 * and nothing goes to drivers yet.
 */
export default function RideSelectionScreen() {
  const router = useRouter();
  const { getAccessToken, isReady, user } = useAuth();
  const params = useLocalSearchParams<{
    itinerary?: string | string[];
    estimate?: string | string[];
    scheduledAt?: string | string[];
  }>();
  const itinerary = useMemo(
    () => parseRideItineraryParam(params.itinerary),
    [params.itinerary],
  );
  const initialEstimate = useMemo(
    () => parseRideEstimateParam(params.estimate),
    [params.estimate],
  );
  // Only ever the server's price for this route. A guess shown first and then
  // corrected ("₦3,800", then "₦10,000") is worse than a moment of nothing.
  const [liveEstimate, setLiveEstimate] = useState<RideEstimateResponse | null>(
    hasResolvedLiveEstimate(initialEstimate) ? initialEstimate : null,
  );
  /** The price could not be fetched: said, with a way to try again, instead of a guess. */
  const [estimateFailed, setEstimateFailed] = useState(false);
  /** Why there is no price, when it is not worth trying again: "only in Lagos". */
  const [estimateRefusal, setEstimateRefusal] = useState<string | null>(null);
  const [estimateAttempt, setEstimateAttempt] = useState(0);
  /** A re-check found a new price: the loading bar shows for a moment before it. */
  const [isRepricing, setIsRepricing] = useState(false);
  const liveEstimateRef = useRef<RideEstimateResponse | null>(null);
  const hasFocusedRef = useRef(false);
  /**
   * What the rider is willing to pay. Wheelers is a bidding market: the fare
   * shown is a suggestion, and the number that actually goes to drivers is
   * this one. It follows the suggestion until the rider touches it, then it
   * is theirs.
   */
  const [offerNgn, setOfferNgn] = useState<number | null>(null);
  // While the rider types a price: what it would be, so the button shows it; a tap sends it (priceCommitRef).
  const [typedOfferNgn, setTypedOfferNgn] = useState<number | null>(null);
  const priceCommitRef = useRef<(() => number | null) | null>(null);
  // People, luggage, pet, a note: drivers see them before they bid.
  const [tripDetails, setTripDetails] = useState<TripDetails>(DEFAULT_TRIP_DETAILS);
  // Only when the server takes them (TRIP_DETAILS_BOX=on); otherwise no box and nothing sent.
  const tripBoxOn = liveEstimate?.tripDetailsBox === true;
  const tripDetailsSent = tripBoxOn ? tripDetailsOut(tripDetails) : undefined;
  const [isSubmitting, setIsSubmitting] = useState(false);
  /** The price "Auto-book a driver at ₦X?" is asking about; null while not asking. */
  const [autoBookAsk, setAutoBookAsk] = useState<number | null>(null);
  const scheduledRideIdempotencyKeyRef = useRef<string | null>(null);
  const serializedItinerary = serializeRideItinerary(itinerary);
  const scheduledAt = useMemo(
    () => parseScheduledAtParam(params.scheduledAt),
    [params.scheduledAt],
  );
  // This screen is returned to with a new time or trip (from Schedule, or after
  // changing the trip): a new booking, never a retry of the one before.
  useEffect(() => {
    scheduledRideIdempotencyKeyRef.current = null;
  }, [params.scheduledAt, serializedItinerary]);

  // Sync initial estimate only once on mount / when params change.
  // Use serialized string as dep to avoid object-reference churn.
  const serializedEstimateParam = params.estimate
    ? (Array.isArray(params.estimate) ? params.estimate[0] : params.estimate)
    : "";
  useEffect(() => {
    setLiveEstimate(hasResolvedLiveEstimate(initialEstimate) ? initialEstimate : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serializedEstimateParam, serializedItinerary]);

  /** The server's price for this trip as it stands now. Null when there is no one signed in to ask for it. */
  async function requestEstimate(): Promise<RideEstimateResponse | null> {
    const destinationLabel = itinerary.stops[itinerary.stops.length - 1];
    if (!destinationLabel) return null;
    const accessToken = await getAccessTokenWithRetry(getAccessToken);
    if (!accessToken) return null;
    const [pickup, destination, ...stops] = await Promise.all([
      resolvePlaceQuery(itinerary.pickup),
      resolvePlaceQuery(destinationLabel),
      ...itinerary.stops.slice(0, -1).map((stop) => resolvePlaceQuery(stop)),
    ]);
    return getRideEstimate({ accessToken, pickup, destination, stops });
  }
  const requestEstimateRef = useRef(requestEstimate);
  requestEstimateRef.current = requestEstimate;

  useEffect(() => {
    if (!isBackendConfigured() || !isReady || !user) {
      return;
    }

    const destinationLabel = itinerary.stops[itinerary.stops.length - 1];
    if (!destinationLabel) {
      return;
    }

    let cancelled = false;
    setEstimateFailed(false);
    setEstimateRefusal(null);

    // At once: the trip screen has usually started this same request already,
    // and addresses and prices are kept, so this joins it rather than repeating it.
    const timeout = setTimeout(async () => {
      try {
        const response = await requestEstimate();
        if (response && !cancelled) {
          setLiveEstimate(response);
        }
      } catch (error) {
        if (!cancelled) {
          setEstimateFailed(true);
          // Outside Lagos is an answer, not a hiccup: say it, and offer to change the trip instead.
          const message = error instanceof Error ? error.message : "";
          setEstimateRefusal(/only in Lagos/i.test(message) ? message : null);
        }
      }
    }, 0);

    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
    // Use serialized string to avoid object-reference re-fires
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getAccessToken, isReady, serializedItinerary, user, estimateAttempt]);

  liveEstimateRef.current = liveEstimate;

  // The price is asked for again every minute while this screen is in front,
  // and on coming back to it (from another screen or another app). When it
  // has changed, the price shows the loading bar for a moment and then the
  // new figure, as it did when the screen opened. Unchanged, nothing moves.
  useFocusEffect(
    useCallback(() => {
      if (!isBackendConfigured()) return;
      let cancelled = false;
      let busy = false;
      let reveal: ReturnType<typeof setTimeout> | undefined;

      const refresh = async () => {
        const current = liveEstimateRef.current;
        // The first price is still on its way, or failed: that request has its own loading and retry.
        if (cancelled || busy || !hasResolvedLiveEstimate(current)) return;
        busy = true;
        try {
          const next = await requestEstimateRef.current();
          if (cancelled || !next || !hasResolvedLiveEstimate(next)) return;
          const changed =
            getLiveEstimateFareNgn(next) !== getLiveEstimateFareNgn(current) ||
            next.minOfferNgn !== current.minOfferNgn;
          if (!changed) {
            // Same price, a different reason for it (or the box switched on or off): changes quietly.
            if (!samePriceReason(next.priceReason, current.priceReason) || (next.tripDetailsBox === true) !== (current.tripDetailsBox === true)) setLiveEstimate(next);
            return;
          }
          setIsRepricing(true);
          reveal = setTimeout(() => {
            if (cancelled) return;
            setLiveEstimate(next);
            setIsRepricing(false);
          }, PRICE_CHANGE_LOADING_MS);
        } catch {
          // A missed check keeps the price on screen; the next one tries again.
        } finally {
          busy = false;
        }
      };

      // On first opening the screen's own request is already asking.
      if (hasFocusedRef.current) void refresh();
      hasFocusedRef.current = true;
      const timer = setInterval(() => void refresh(), PRICE_REFRESH_MS);
      const appState = AppState.addEventListener("change", (state) => {
        if (state === "active") void refresh();
      });
      return () => {
        cancelled = true;
        clearInterval(timer);
        if (reveal) clearTimeout(reveal);
        appState.remove();
        setIsRepricing(false);
      };
    }, []),
  );

  const resolvedEstimate = hasResolvedLiveEstimate(liveEstimate)
    ? liveEstimate
    : null;
  const liveEstimateFareNgn = liveEstimate
    ? getLiveEstimateFareNgn(liveEstimate)
    : null;
  /** The price Wheelers suggests for this trip: the server's fare for the route. */
  const suggestedNgn = liveEstimateFareNgn ?? 0;

  const hasLiveFare = Boolean(resolvedEstimate && liveEstimateFareNgn !== null);
  /** No real price for this route yet (still coming, or it failed): nothing priced is shown or sent. */
  const isFareResolving = !hasLiveFare;
  /** The loading bar in place of the price: the first price on its way, or a changed one coming in. */
  const isPriceLoading = isFareResolving || isRepricing;

  // The server's own floor for this trip (the fare at 90% of the recommended
  // rate): an offer under it is refused, so the stepper stops there. Until
  // the live estimate lands, the same share of the preview price.
  const minOfferNgn =
    resolvedEstimate?.minOfferNgn ??
    Math.max(500, Math.ceil((suggestedNgn * 0.9) / 50) * 50);
  const effectiveOfferNgn = Math.max(minOfferNgn, offerNgn ?? suggestedNgn);

  const tripMinutes = resolvedEstimate
    ? Math.max(1, Math.ceil(resolvedEstimate.plannedDurationSeconds / 60))
    : null;
  const distanceLabel = resolvedEstimate ? `${resolvedEstimate.plannedDistanceKm.toFixed(1)} km` : null;

  const scheduleSummary = scheduledAt ? formatScheduledAt(scheduledAt) : null;
  const pickupFullAddress = getFullPlaceLabel(
    liveEstimate?.pickup,
    itinerary.pickup,
  );
  const destinationFullAddress = getFullPlaceLabel(
    liveEstimate?.destination,
    itinerary.stops[itinerary.stops.length - 1] ?? "",
  );

  const routeRows = useMemo(() => {
    const rows: { id: string; kind: RouteRowKind; label: string; value: string }[] = [];
    rows.push({ id: "pickup", kind: "pickup", label: "Pickup", value: pickupFullAddress });
    itinerary.stops.slice(0, -1).forEach((stop, index) => {
      rows.push({ id: `stop-${index}`, kind: "stop", label: `Stop ${index + 1}`, value: stop });
    });
    rows.push({
      id: "destination",
      kind: "destination",
      label: "Destination",
      value: destinationFullAddress,
    });
    return rows;
  }, [pickupFullAddress, destinationFullAddress, itinerary.stops]);

  useEffect(() => {
    scheduledRideIdempotencyKeyRef.current = null;
  }, [scheduledAt, serializedItinerary]);

  const estimateParam = resolvedEstimate ? serializeRideEstimate(resolvedEstimate) : undefined;

  /**
   * Opens the trip for changing. Tapping an address names which one (`edit`):
   * the screen opens with that field selected and the keyboard up. The Edit
   * link names none and opens on the destination.
   */
  const handleEditRoute = (edit?: string) => {
    // Back to the search screen this one came from, not a new one on top:
    // Back then goes price → search → home, however often the trip changes.
    // From a price opened elsewhere (rebooking from history), the search takes
    // this screen's place.
    router.dismissTo({
      pathname: "/destination-search",
      // Editing the route of a ride for later keeps it a ride for later.
      params: {
        itinerary: serializedItinerary,
        ...(scheduledAt ? { scheduledAt } : {}),
        ...(edit ? { edit } : {}),
        editAt: String(Date.now()),
      },
    });
  };

  const handleSchedule = () => {
    router.push({
      pathname: "/schedule-ride",
      params: { itinerary: serializedItinerary, ...(estimateParam ? { estimate: estimateParam } : {}) },
    });
  };

  const handleBookRide = async () => {
    // Not agreed to the Terms and Privacy Policy: the price shows, booking asks first (Timi, 2 Jan 2027).
    if (!(await accountAgreedToBook(() => getAccessTokenWithRetry(getAccessToken)))) {
      askToAcceptBeforeBooking(
        (who) => router.push({ pathname: "/legal", params: { mode: "accept", who } } as never),
        () => void handleBookRide(),
      );
      return;
    }
    if (scheduledAt) {
      // The rider's own price, as on a ride for now (25 Dec 2026): drivers see it in their feed and bid.
      const priceNgn = priceCommitRef.current?.() ?? effectiveOfferNgn;
      setIsSubmitting(true);
      try {
        if (!isBackendConfigured() || !isReady || !user) {
          throw new Error(
            "Wheelers backend is not configured for scheduled rides.",
          );
        }
        const destinationLabel = itinerary.stops[itinerary.stops.length - 1];
        if (!destinationLabel)
          throw new Error("Select a destination before scheduling this ride.");

        const accessToken = await getAccessTokenWithRetry(getAccessToken);
        if (!accessToken)
          throw new Error(
            "Could not get an access token to schedule this ride.",
          );

        const pickup =
          liveEstimate?.pickup ?? (await resolvePlaceQuery(itinerary.pickup));
        const destination =
          liveEstimate?.destination ??
          (await resolvePlaceQuery(destinationLabel));
        const stops =
          liveEstimate?.stops ??
          (await Promise.all(
            itinerary.stops.slice(0, -1).map((stop) => resolvePlaceQuery(stop)),
          ));

        await submitScheduledRide({
          getAccessToken: async () => accessToken,
          scheduledFor: scheduledAt,
          idempotencyKey:
            scheduledRideIdempotencyKeyRef.current ??
            (scheduledRideIdempotencyKeyRef.current =
              createIdempotencyKey("scheduled-ride")),
          pickup,
          destination,
          stops,
          ...(tripDetailsSent ? { tripDetails: tripDetailsSent } : {}),
          riderOfferNgn: priceNgn,
        });

        router.replace({
          pathname: "/rider/history",
          params: {
            tab: "scheduled",
            toast: `Ride scheduled for ${scheduleSummary ?? "your selected time"}.`,
          },
        });
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "Could not schedule this ride.";
        Alert.alert("Schedule failed", message);
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    // The wallet covers the price (fresh from the server): ask once whether
    // the first driver at it may be booked, and the money held, by itself.
    // Short, or the balance cannot be had: no question, no auto-booking.
    // Tapped with the keyboard still open: what is typed is the price (₦50 rounding, never under the minimum).
    const priceNgn = priceCommitRef.current?.() ?? effectiveOfferNgn;
    setIsSubmitting(true);
    const balanceNgn = await fetchFreshBalanceNgn(() => getAccessTokenWithRetry(getAccessToken));
    setIsSubmitting(false);
    if (shouldAskAutoBook({ balanceNgn, priceNgn, scheduled: false })) {
      setAutoBookAsk(priceNgn);
      return;
    }
    findDrivers(priceNgn, false);
  };

  /** The search goes out on the next screen, with the rider's answer to auto-booking. */
  const findDrivers = (priceNgn: number, autoAccept: boolean) => {
    router.push({
      pathname: "/matching",
      params: {
        itinerary: serializedItinerary,
        ...(estimateParam ? { estimate: estimateParam } : {}),
        offer: String(priceNgn),
        autoAccept: autoAccept ? "1" : "0",
        ...(tripDetailsSent ? { trip: JSON.stringify(tripDetailsSent) } : {}),
      },
    });
  };

  return (
    <RScreen contentStyle={styles.screen}>
      <StatusBar style="dark" backgroundColor={colors.cream} />

      <View style={styles.header}>
        <RBack />
        <RText variant="title" style={styles.title}>
          {scheduledAt ? "Schedule ride" : "Set your price"}
        </RText>
      </View>

      <ScrollView
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        style={styles.scroll}>
        {scheduledAt ? null : <RStepBar active={1} />}

        <RCard style={styles.routeCard}>
          <View style={styles.routeRows}>
            {routeRows.map((row, index) => (
              <Pressable
                accessibilityHint="Opens it for changing"
                accessibilityLabel={`${row.label}: ${row.value || "not set"}`}
                accessibilityRole="button"
                key={row.id}
                onPress={() => handleEditRoute(row.kind === "stop" ? String(index - 1) : row.kind)}
                style={({ pressed }) => [styles.routeRow, pressed ? styles.routeRowPressed : null]}>
                <View style={styles.routeRail}>
                  <View
                    style={[
                      styles.routeDot,
                      row.kind === "pickup"
                        ? styles.routeDotPickup
                        : row.kind === "stop"
                          ? styles.routeDotStop
                          : styles.routeDotDestination,
                    ]}
                  />
                  {index < routeRows.length - 1 ? <View style={styles.routeLine} /> : null}
                </View>
                <View style={styles.routeText}>
                  <RText variant="bodyBold" numberOfLines={2}>
                    {row.value || "Not set"}
                  </RText>
                </View>
              </Pressable>
            ))}
            <View style={styles.routeMeta}>
              {distanceLabel && tripMinutes !== null ? (
                <RText variant="smallBold" color={colors.muted} style={styles.tabular}>
                  {distanceLabel} · About {tripMinutes} min
                </RText>
              ) : (
                <PriceShimmer height={16} onInk={false} width={120} />
              )}
            </View>
          </View>
          <RLink
            accessibilityLabel="Edit route"
            color={colors.orangeText}
            onPress={() => handleEditRoute()}
            style={styles.routeEdit}
            title="Edit"
          />
        </RCard>

        {tripBoxOn ? <TripDetailsBox onChange={setTripDetails} value={tripDetails} /> : null}

        {estimateFailed && !hasLiveFare ? (
          estimateRefusal ? (
            <RCard style={styles.infoCard}>
              <Ionicons color={colors.orangeText} name="location-outline" size={24} />
              <View style={styles.infoText}>
                <RText variant="bodyBold">Not available there yet</RText>
                <RText variant="small" color={colors.muted}>
                  {estimateRefusal}
                </RText>
              </View>
              <RLink color={colors.orangeText} onPress={() => handleEditRoute()} title="Change trip" />
            </RCard>
          ) : (
            <RCard style={styles.infoCard}>
              <Ionicons color={colors.danger} name="cloud-offline-outline" size={24} />
              <View style={styles.infoText}>
                <RText variant="bodyBold">We couldn&apos;t get the price</RText>
                <RText variant="small" color={colors.muted}>
                  Check your connection, then try again.
                </RText>
              </View>
              <RLink color={colors.orangeText} onPress={() => setEstimateAttempt((count) => count + 1)} title="Try again" />
            </RCard>
          )
        ) : null}

        {scheduledAt ? (
          <>
            <PriceCard
              amountNgn={effectiveOfferNgn}
              label="Your offer"
              loading={isPriceLoading}
              minNgn={minOfferNgn}
              onChange={setOfferNgn}
              commitRef={priceCommitRef}
              onTypedAmount={setTypedOfferNgn}
              sideLabel="Suggested price"
              note={
                isPriceLoading
                  ? "Getting the price for this route."
                  : effectiveOfferNgn <= minOfferNgn
                    ? "This is the minimum offer for this trip."
                    : `Minimum offer: ${naira(minOfferNgn)}`
              }
              sideValue={naira(suggestedNgn)}
            />

            <RCard style={styles.infoCard}>
              <Ionicons color={colors.ink} name="calendar-outline" size={24} />
              <View style={styles.infoText}>
                <RText variant="bodyBold">Pickup time</RText>
                <RText variant="small" color={colors.muted}>
                  {scheduleSummary}
                </RText>
              </View>
            </RCard>
          </>
        ) : (
          <>
            <PriceCard
              amountNgn={effectiveOfferNgn}
              label="Your offer"
              loading={isPriceLoading}
              minNgn={minOfferNgn}
              onChange={setOfferNgn}
              commitRef={priceCommitRef}
              onTypedAmount={setTypedOfferNgn}
              sideLabel="Suggested price"
              note={
                isPriceLoading
                  ? "Getting the price for this route."
                  : effectiveOfferNgn <= minOfferNgn
                    ? "This is the minimum offer for this trip."
                    : `Minimum offer: ${naira(minOfferNgn)}`
              }
              sideValue={naira(suggestedNgn)}
            />

            <View style={styles.whenRow}>
              <View
                accessibilityLabel="Ride now, selected"
                accessible
                style={[styles.when, styles.whenOn]}>
                <RText variant="smallBold" color={colors.cream} style={styles.whenText}>
                  Ride now
                </RText>
              </View>
              <Pressable
                accessibilityLabel="Schedule this ride for later"
                accessibilityRole="button"
                onPress={handleSchedule}
                style={({ pressed }) => [styles.when, styles.whenOff, pressed ? styles.pressed : null]}>
                <Ionicons color={colors.ink} name="calendar-outline" size={17} />
                <RText variant="smallBold" style={styles.whenText}>
                  Schedule
                </RText>
              </Pressable>
            </View>
          </>
        )}

      </ScrollView>

      <View style={styles.footer}>
        <RButton
          // Until the server's price for this route is in, the figure is a
          // guess that may be under the minimum: nothing is sent at a guess.
          disabled={isPriceLoading}
          loading={isSubmitting}
          onPress={() => void handleBookRide()}
          title={
            isPriceLoading ? "Getting your price…" : scheduledAt ? `Schedule at ${naira(typedOfferNgn ?? effectiveOfferNgn)}` : `Find drivers at ${naira(typedOfferNgn ?? effectiveOfferNgn)}`
          }
        />
      </View>

      <AutoBookSheet
        onDismiss={() => setAutoBookAsk(null)}
        onAnswer={(autoBook) => {
          const priceNgn = autoBookAsk;
          setAutoBookAsk(null);
          if (priceNgn !== null) findDrivers(priceNgn, autoBook);
        }}
        priceNgn={autoBookAsk}
      />
    </RScreen>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, paddingHorizontal: rider.gutter, paddingTop: 12, paddingBottom: 16 },
  header: { flexDirection: "row", alignItems: "center", gap: 12, paddingBottom: 12 },
  title: { flex: 1, fontSize: 22, lineHeight: 25 },
  scroll: { flex: 1 },
  body: { gap: 12, paddingBottom: 16 },

  routeCard: { flexDirection: "row", gap: 8, paddingVertical: 14, borderRadius: 20 },
  routeRows: { flex: 1, minWidth: 0 },
  routeRow: { flexDirection: "row", gap: 14 },
  routeRail: { width: 12, alignItems: "center", paddingTop: 6 },
  routeDot: { width: 12, height: 12 },
  routeDotPickup: { borderRadius: 6, backgroundColor: colors.ink },
  routeDotStop: { borderRadius: 6, borderWidth: 2, borderColor: colors.ink, backgroundColor: colors.card },
  routeDotDestination: { borderRadius: 3, backgroundColor: colors.orange },
  routeLine: { flex: 1, width: 2, minHeight: 14, marginVertical: 4, backgroundColor: colors.line },
  routeText: { flex: 1, minWidth: 0, paddingBottom: 8 },
  routeMeta: { paddingLeft: 26, paddingTop: 2 },
  tabular: { fontVariant: ["tabular-nums"] },
  routeEdit: { alignSelf: "center" },
  routeRowPressed: { opacity: 0.55 },

  whenRow: { flexDirection: "row", gap: 10 },
  when: {
    flex: 1,
    height: 48,
    borderRadius: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  whenOn: { backgroundColor: colors.ink },
  whenOff: { borderWidth: 2, borderColor: colors.ink },
  whenText: { fontSize: 14 },

  infoCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 12,
    borderRadius: rider.radius.lg,
  },
  infoText: { flex: 1, minWidth: 0 },

  footer: { gap: 10, paddingTop: 8 },
  pressed: { opacity: 0.72 },
});

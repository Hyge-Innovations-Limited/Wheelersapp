import { GroupNoteBanner, GroupOfferSheet } from "@/components/rider/group-offer-sheet";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useIsFocused } from "@react-navigation/native";
import { useLocalSearchParams, useNavigation, useRouter, type Href } from "expo-router";
import { parseTripDetails } from "@/lib/trip-details";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

import { LiveMap } from "@/components/live-map";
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
import { FindingSheet } from "@/components/rider/finding-sheet";
import { LateOfferCard, useLateOffer } from "@/components/rider/late-offer-card";
import { OfferCard } from "@/components/rider/offer-card";
import { PaySheet } from "@/components/rider/pay-sheet";
import { StellarPaySheet } from "@/components/rider/stellar-pay-sheet";
import { useStellarWallet } from "@/components/stellar-wallet-bits";
import { stellarRideOffered } from "@/lib/stellar-ride-pay";
import type { StellarAcceptPay } from "@/lib/ride-session";
import {
  PriceCard,
  PriceCardChip,
  PriceCardNote,
} from "@/components/rider/price-card";
import { PulseCircle } from "@/components/static-map";
import { parseRideEstimateParam } from "@/lib/ride-estimate";
import { parseRideItineraryParam, serializeRideItinerary } from "@/lib/ride-route";
import { addMoneyStep, payingDriverId, releaseAccepting, trackPaySheet } from "@/lib/pay-sheet-signal";
import { useRideSession } from "@/lib/ride-session";
import { driversSawLine, endedRetryPrices, searchClock, shouldNudgeRaise, situationPrice, type SearchSituation } from "@/lib/ride-search-status";
import {
  autoAcceptAnswerParam,
  autoAcceptParam,
  autoBookLineShows,
  raiseNeedsAutoBookAnswer,
  paySheetStep,
  searchIsOver,
  shouldAskAutoBook,
  shouldSendAfterTopUp,
} from "@/lib/ride-pay";
import { AutoBookSheet } from "@/components/rider/auto-book-sheet";
import { getAccessTokenWithRetry } from "@/lib/access-token";
import { useAuth } from "@/lib/auth";
import { accountAgreedToBook, askToAcceptBeforeBooking } from "@/lib/booking-consent";
import { fetchFreshBalanceNgn, useWalletOverview } from "@/lib/wallet-overview";
import { cashOffered } from "@/lib/cash";
import { onRideBooked } from "@/lib/ride-booked";
import { useGoHome } from "@/hooks/use-go-home";

const { colors, fonts } = rider;

/** Higher prices offered after a search nobody took: 5%, 10% and 15% more, to the nearest ₦50. */
const RETRY_RAISES = [1.05, 1.1, 1.15];

/** The server's words when a wallet cannot cover the price being accepted. */
const SHORT_OF_MONEY = /insufficient|not enough|balance|top up|fund your wallet|add money/i;

/** "Yaba" from "Yaba, Lagos, Nigeria". */
function shortPlace(label: string | undefined): string {
  return (label ?? "").split(",")[0]?.trim() ?? "";
}

/**
 * Steps 2 and 3 of getting a ride, in one route.
 *
 * The rider's price goes to drivers nearby; they reply with theirs; the rider
 * picks one. What is on screen follows the ride: finding drivers, the offers
 * that have come in, changing the price, or a search nobody took.
 */
export default function MatchingScreen() {
  const router = useRouter();
  const goHome = useGoHome();
  const navigation = useNavigation();
  const { height: windowHeight } = useWindowDimensions();
  const params = useLocalSearchParams<{
    itinerary?: string | string[];
    estimate?: string | string[];
    offer?: string | string[];
    /** "1": the rider said yes to "Auto-book a driver at ₦X?" on Set your price. */
    autoAccept?: string | string[];
    /** People, luggage, pet and a note from Set your price (JSON). */
    trip?: string | string[];
  }>();
  const tripFromParams = useMemo(() => parseTripDetails(params.trip), [params.trip]);

  const itinerary = useMemo(
    () => parseRideItineraryParam(params.itinerary),
    [params.itinerary],
  );
  const initialEstimate = useMemo(
    () => parseRideEstimateParam(params.estimate),
    [params.estimate],
  );
  const serializedItinerary = useMemo(
    () => serializeRideItinerary(itinerary),
    [itinerary],
  );

  const routeSnapshot = useMemo(() => {
    if (initialEstimate?.pickup && initialEstimate.destination && initialEstimate.route) {
      return {
        pickup: initialEstimate.pickup,
        destination: initialEstimate.destination,
        stops: initialEstimate.stops ?? [],
        route: initialEstimate.route,
      };
    }
    return null;
  }, [initialEstimate]);

  const requestedOfferNgn = useMemo(() => {
    const raw = Array.isArray(params.offer) ? params.offer[0] : params.offer;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0
      ? Math.round(parsed)
      : initialEstimate?.fareEstimateNgn;
  }, [params.offer, initialEstimate?.fareEstimateNgn]);

  const {
    currentRide,
    error,
    requestRide,
    acceptOffer,
    updateOffer,
    dismissOffer,
    clearRide,
    setAutoBook,
    notifyPaySheet,
  } = useRideSession();
  const { overview: wallet, refresh: refreshWallet } = useWalletOverview();
  const { getAccessToken } = useAuth();

  const [isSubmitting, setIsSubmitting] = useState(false);
  /** The price being set in the change-price view; null while that view is closed. */
  const [draftNgn, setDraftNgn] = useState<number | null>(null);
  // While the rider types a new price: what it would be, so the button shows it; a tap sends it (priceCommitRef).
  const [typedDraftNgn, setTypedDraftNgn] = useState<number | null>(null);
  const priceCommitRef = useRef<(() => number | null) | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);
  /** The higher price picked after a search nobody took. */
  const [pickedRetryNgn, setPickedRetryNgn] = useState<number | null>(null);
  /** The price last sent to drivers from this screen. */
  const [askedNgn, setAskedNgn] = useState<number | undefined>(requestedOfferNgn);
  /** A new search waiting for the finished one to be put away. */
  const [pendingSearch, setPendingSearch] = useState<{ offerNgn?: number; autoAccept: boolean } | null>(null);
  /** The rider's answer to auto-booking for the search on screen; a retry of a failed send keeps it. */
  const autoAcceptRef = useRef(autoAcceptParam(params.autoAccept));
  /** The price "Auto-book a driver at ₦X?" is asking about before a new search; null while not asking. */
  const [autoBookAsk, setAutoBookAsk] = useState<number | null>(null);
  const [checkingWallet, setCheckingWallet] = useState(false);
  const checkingWalletRef = useRef(false);
  /** A higher price waiting on "Auto-book a driver at ₦X?" (the rider said yes at a lower one); null while not asking. */
  const [raiseAsk, setRaiseAsk] = useState<number | null>(null);
  const [requestSettled, setRequestSettled] = useState(false);
  const requestFiredRef = useRef(false);
  /** A ride that had already ended when this screen opened. */
  const staleRideIdRef = useRef<string | null>(null);
  const navigatedRef = useRef(false);
  const rideAtMountRef = useRef(currentRide);
  // A ride for later booked ahead (23 Dec 2026): it waits in Trips, Upcoming, until its pickup time.
  useEffect(
    () =>
      onRideBooked(() => {
        if (navigatedRef.current) return;
        navigatedRef.current = true;
        router.replace({ pathname: "/rider/history", params: { tab: "scheduled", toast: "Ride booked" } } as Href);
      }),
    [router],
  );
  // What this trip was searched with (from Set your price, or the search on screen when opened
  // from elsewhere): search again keeps it after the finished search is put away. Never an
  // ended ride's or another trip's details.
  const openSearchDetails =
    currentRide &&
    currentRide.status !== "cancelled" &&
    currentRide.status !== "completed" &&
    serializeRideItinerary(currentRide.itinerary) === serializedItinerary
      ? currentRide.tripDetails
      : undefined;
  const tripDetailsRef = useRef(tripFromParams ?? openSearchDetails);
  if (!tripDetailsRef.current && openSearchDetails) tripDetailsRef.current = openSearchDetails;

  const offers = useMemo(() => currentRide?.offers ?? [], [currentRide?.offers]);
  const status = currentRide?.status;
  const riderOfferNgn = currentRide?.riderOfferNgn ?? askedNgn;
  const suggestedNgn = currentRide?.suggestedFareNgn;
  const minOfferNgn = currentRide?.minOfferNgn ?? 100;
  const timedOut = currentRide?.bidTimeout === true;
  const { late, clear: clearLate } = useLateOffer(timedOut);
  const confirming = status === "matching" && Boolean(currentRide?.driver);
  const requestFailed = requestSettled && !currentRide && pendingSearch === null;
  const destination = itinerary.stops[itinerary.stops.length - 1];
  const routeLabel = [shortPlace(itinerary.pickup), shortPlace(destination)]
    .filter(Boolean)
    .join(" to ");

  const sendRequest = useCallback(
    async (offerNgn: number | undefined, autoAccept: boolean, onFailure?: () => void): Promise<void> => {
      // Not agreed to the Terms and Privacy Policy (Search again comes straight here): ask, then send.
      if (!(await accountAgreedToBook(() => getAccessTokenWithRetry(getAccessToken)))) {
        setRequestSettled(true);
        askToAcceptBeforeBooking(
          (who) => router.push({ pathname: "/legal", params: { mode: "accept", who } } as never),
          () => void sendRequest(offerNgn, autoAccept, onFailure),
        );
        return;
      }
      setRequestSettled(false);
      try {
        await requestRide(itinerary, { offerNgn, autoAccept, tripDetails: tripDetailsRef.current });
      } catch (requestError) {
        Alert.alert(
          "Could not request this ride",
          requestError instanceof Error
            ? requestError.message
            : "Something went wrong. Please try again.",
          onFailure ? [{ text: "Back", onPress: onFailure }] : undefined,
        );
      } finally {
        setRequestSettled(true);
      }
    },
    [itinerary, requestRide, getAccessToken, router],
  );

  /* ── publish the ride, exactly once ────────────────────────────────── */

  useEffect(() => {
    if (requestFiredRef.current) return;
    requestFiredRef.current = true;

    // Coming back from "Set your price" with a search still open: the request
    // is not sent twice, so the price just chosen goes out as a price change,
    // and the answer given there to auto-booking (and the price it was for)
    // goes to that search. A No is told before a higher price goes out, so
    // nothing is booked at it; a Yes after it, at the new price.
    const open = rideAtMountRef.current;
    const sameOpenSearch =
      open !== null &&
      open.status === "bidding" &&
      open.bidTimeout !== true &&
      serializeRideItinerary(open.itinerary) === serializedItinerary;
    const repriced =
      sameOpenSearch &&
      requestedOfferNgn !== undefined &&
      open.riderOfferNgn !== undefined &&
      open.riderOfferNgn !== requestedOfferNgn;
    const answered = autoAcceptAnswerParam(params.autoAccept);
    const tellAnswer =
      sameOpenSearch &&
      answered !== null &&
      (answered !== (open.autoAcceptChosen === true) || (answered && repriced));
    if (repriced || tellAnswer) {
      void (async () => {
        if (tellAnswer && answered === false) await setAutoBook(false).catch(() => undefined);
        if (repriced && requestedOfferNgn !== undefined) await updateOffer(requestedOfferNgn).catch(() => undefined);
        if (tellAnswer && answered === true) await setAutoBook(true, requestedOfferNgn).catch(() => undefined);
      })();
    }

    // A ride that already ended (cancelled, finished and never rated, or a
    // search that timed out with no driver) is still in memory: put it away,
    // then search. Left there, a "cancelled" one sent this screen home, and a
    // timed-out one for the same trip made the new request go nowhere.
    if (searchIsOver(open)) {
      staleRideIdRef.current = open.rideId;
      setAskedNgn(requestedOfferNgn);
      setPendingSearch({ offerNgn: requestedOfferNgn, autoAccept: autoAcceptRef.current });
      clearRide();
      return;
    }

    void sendRequest(requestedOfferNgn, autoAcceptRef.current, () => router.back());
    // Once per mount on purpose: re-running this on every render would publish
    // the same trip to drivers over and over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ── search again after a search nobody took ───────────────────────── */

  const searchAgain = useCallback(
    (offerNgn: number | undefined, autoAccept: boolean) => {
      void Haptics.selectionAsync();
      setDraftNgn(null);
      setPickedRetryNgn(null);
      setAskedNgn(offerNgn);
      autoAcceptRef.current = autoAccept;
      setPendingSearch({ offerNgn, autoAccept });
      // The finished search has to be put away first: a new request for the
      // same trip is ignored while the old one is still held.
      clearRide();
    },
    [clearRide],
  );

  useEffect(() => {
    if (!pendingSearch || currentRide) return;
    const { offerNgn, autoAccept } = pendingSearch;
    setPendingSearch(null);
    void sendRequest(offerNgn, autoAccept);
  }, [pendingSearch, currentRide, sendRequest]);

  /**
   * Search again after nobody took it: when the wallet (fresh) covers the
   * price, ask once whether to auto-book; otherwise search, choosing by hand.
   */
  const askThenSearchAgain = useCallback(
    async (offerNgn: number | undefined) => {
      // A second tap while the wallet is being checked does nothing.
      if (checkingWalletRef.current) return;
      checkingWalletRef.current = true;
      setCheckingWallet(true);
      const balanceNgn = await fetchFreshBalanceNgn(() => getAccessTokenWithRetry(getAccessToken));
      checkingWalletRef.current = false;
      setCheckingWallet(false);
      if (offerNgn !== undefined && shouldAskAutoBook({ balanceNgn, priceNgn: offerNgn, scheduled: false })) {
        setAutoBookAsk(offerNgn);
        return;
      }
      searchAgain(offerNgn, false);
    },
    [getAccessToken, searchAgain],
  );

  /* ── follow the ride off this screen ───────────────────────────────── */

  // Only while this screen is in front: with the trip screen already open over
  // it (a "Driver found!" tap), replacing would put Driver found on top of that.
  const isFocused = useIsFocused();
  useEffect(() => {
    if (navigatedRef.current || !status) return;

    if ((status === "matched" || status === "active") && isFocused) {
      navigatedRef.current = true;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.replace({
        pathname: "/driver-found",
        params: { itinerary: serializedItinerary },
      });
      return;
    }

    // Only a ride cancelled while this screen was searching for it sends the
    // rider home, not the leftover of an earlier one. Not while "Cancel this
    // ride?" is open over it: that screen takes the rider home itself.
    if (status === "cancelled" && currentRide?.rideId !== staleRideIdRef.current && navigation.isFocused()) {
      navigatedRef.current = true;
      goHome();
    }
  }, [status, router, serializedItinerary, currentRide?.rideId, navigation, goHome, isFocused]);

  /* ── the waiting screen's clock and raise nudge ─────────────────────── */

  // When the price now on offer went out: the raise nudge counts from here,
  // and a new price starts it again.
  const [pricedAtMs, setPricedAtMs] = useState<number | null>(null);
  const priceKey =
    status === "bidding" && currentRide ? `${currentRide.rideId}:${riderOfferNgn ?? ""}` : null;
  useEffect(() => {
    setPricedAtMs(priceKey ? Date.now() : null);
  }, [priceKey]);

  // One tick a second, only while drivers are being waited on.
  const [nowMs, setNowMs] = useState(() => Date.now());
  const waitingForOffers = status === "bidding" && !timedOut && offers.length === 0;
  useEffect(() => {
    if (!waitingForOffers) return;
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [waitingForOffers]);

  /* ── a new offer deserves to be felt, not just seen ────────────────── */

  const offerCountRef = useRef(0);
  useEffect(() => {
    if (offers.length > offerCountRef.current) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    offerCountRef.current = offers.length;
  }, [offers.length]);

  /* ── actions ───────────────────────────────────────────────────────── */

  const handleAccept = useCallback(
    async (driverId: string, shownNgn: number, method: "wallet" | "cash" | "stellar" = "wallet", stellar?: StellarAcceptPay) => {
      setIsSubmitting(true);
      try {
        await acceptOffer(driverId, shownNgn, method, stellar);
      } catch (acceptError) {
        Alert.alert(
          "Could not accept that offer",
          acceptError instanceof Error
            ? acceptError.message
            : "That driver may have moved on. Try another offer.",
        );
      } finally {
        setIsSubmitting(false);
      }
    },
    [acceptOffer],
  );

  /**
   * The offer being paid for on the pay sheet. `checked`: the balance has been
   * fetched fresh since it opened. `waitingForMoney`: the sheet asked for a
   * top-up, so the accept goes by itself when the money lands. Back clears it.
   * `fareNgn`: the price the rider said yes to. `priceChanged`: the driver
   * re-bid since, so nothing goes by itself; the rider taps Pay at the new price.
   */
  const [payFor, setPayFor] = useState<{
    driverId: string;
    fareNgn: number;
    checked: boolean;
    waitingForMoney: boolean;
    priceChanged: boolean;
  } | null>(null);

  const openPay = useCallback(
    (driverId: string, fareNgn: number) => {
      void Haptics.selectionAsync();
      setPayFor({ driverId, fareNgn, checked: false, waitingForMoney: false, priceChanged: false });
      void refreshWallet()
        .catch(() => undefined)
        .finally(() =>
          setPayFor((previous) =>
            previous && previous.driverId === driverId ? { ...previous, checked: true } : previous,
          ),
        );
    },
    [refreshWallet],
  );

  const handleDeclineAll = useCallback(() => {
    offers.forEach((offer) => dismissOffer(offer.driverId));
  }, [offers, dismissOffer]);

  /** The new price to every driver; after a yes to auto-booking at it, that too. */
  const sendPrice = useCallback(async (priceNgn: number, autoBookYes = false) => {
    setIsUpdating(true);
    try {
      await updateOffer(priceNgn);
      if (autoBookYes) await setAutoBook(true, priceNgn).catch(() => undefined);
      setAskedNgn(priceNgn);
      setDraftNgn(null);
    } catch (updateError) {
      Alert.alert(
        "Could not update your price",
        updateError instanceof Error ? updateError.message : "Please try again.",
      );
    } finally {
      setIsUpdating(false);
    }
  }, [updateOffer, setAutoBook]);

  /** A new price goes to every driver nearby and the search window starts again. */
  const handleUpdatePrice = useCallback(async () => {
    if (draftNgn === null) return;
    // Tapped with the keyboard still open: what is typed is the price (₦50 rounding, never under the minimum).
    const priceNgn = priceCommitRef.current?.() ?? draftNgn;
    if (timedOut || !currentRide) {
      void askThenSearchAgain(priceNgn);
      return;
    }
    if (priceNgn === riderOfferNgn) {
      setDraftNgn(null);
      return;
    }
    // Auto-booking was agreed at a lower price: a higher one is asked about
    // first (when the wallet covers it); nothing is booked at it unasked.
    if (raiseNeedsAutoBookAnswer({ autoAcceptChosen: currentRide.autoAcceptChosen, agreedNgn: riderOfferNgn, newNgn: priceNgn })) {
      if (checkingWalletRef.current) return;
      checkingWalletRef.current = true;
      setIsUpdating(true);
      const balanceNgn = await fetchFreshBalanceNgn(() => getAccessTokenWithRetry(getAccessToken));
      checkingWalletRef.current = false;
      setIsUpdating(false);
      if (shouldAskAutoBook({ balanceNgn, priceNgn, scheduled: false })) {
        setRaiseAsk(priceNgn);
        return;
      }
      // The wallet does not cover it (or cannot be had): auto-booking goes off first.
      await setAutoBook(false).catch(() => undefined);
    }
    await sendPrice(priceNgn);
  }, [draftNgn, timedOut, currentRide, riderOfferNgn, askThenSearchAgain, getAccessToken, setAutoBook, sendPrice]);



  // Cancelling asks why first, on the same screen as a cancel once a driver
  // is coming: it cancels the request on the server and takes the rider home.
  // "Keep ride" brings them back here, still searching.
  const handleCancel = useCallback(() => {
    router.push("/rider-cancel");
  }, [router]);

  /** Leaving a search that has already ended: nothing to cancel, only to put away. */
  const handleCloseFinished = useCallback(() => {
    navigatedRef.current = true;
    clearRide();
    goHome();
  }, [clearRide, goHome]);

  const openChangePrice = useCallback(
    (raiseBy = 0) => {
      const base = riderOfferNgn ?? suggestedNgn ?? minOfferNgn;
      setDraftNgn(Math.max(minOfferNgn, base + raiseBy));
    },
    [riderOfferNgn, suggestedNgn, minOfferNgn],
  );

  // Android's back button closes the change-price view before it leaves the screen.
  useEffect(() => {
    if (draftNgn === null) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      setDraftNgn(null);
      return true;
    });
    return () => subscription.remove();
  }, [draftNgn]);

  /* ── the error line ────────────────────────────────────────────────── */

  const balanceNgn = typeof wallet?.balanceNgn === "number" ? wallet.balanceNgn : null;
  const cheapest = offers[0];
  const needsMoney =
    error !== null &&
    (SHORT_OF_MONEY.test(error) ||
      (balanceNgn !== null && cheapest !== undefined && balanceNgn < cheapest.counterOfferNgn));

  /* ── the pay sheet ─────────────────────────────────────────────────── */

  const payOffer = payFor ? offers.find((offer) => offer.driverId === payFor.driverId) : undefined;
  // Paying from the Stellar wallet: the offer on its sheet, gone when the offer goes or its price moves.
  const { data: stellarWallet } = useStellarWallet(60_000);
  const [stellarFor, setStellarFor] = useState<{ rideId: string; driverId: string; fareNgn: number } | null>(null);
  const stellarOfferNow = stellarFor ? offers.find((offer) => offer.driverId === stellarFor.driverId) : undefined;
  const stellarOffer = stellarFor && stellarOfferNow && stellarOfferNow.counterOfferNgn === stellarFor.fareNgn && status === "bidding" ? stellarFor : null;
  useEffect(() => {
    if (stellarFor && !stellarOffer) setStellarFor(null);
  }, [stellarFor, stellarOffer]);
  const payStep =
    payOffer && status === "bidding" ? paySheetStep(balanceNgn, payOffer.counterOfferNgn) : null;
  const payStepKind = payStep?.kind ?? null;

  // The offer left the screen (withdrawn, booked elsewhere, the search ended): the sheet goes too.
  useEffect(() => {
    if (payFor && !payOffer) setPayFor(null);
  }, [payFor, payOffer]);

  // The driver changed their price while the sheet was open: it shows the new
  // price, and nothing is booked by itself any more; the rider taps Pay.
  const payOfferNgn = payOffer?.counterOfferNgn;
  useEffect(() => {
    if (payFor && payOfferNgn !== undefined && payOfferNgn !== payFor.fareNgn) {
      setPayFor({ ...payFor, fareNgn: payOfferNgn, waitingForMoney: false, priceChanged: true });
    }
  }, [payFor, payOfferNgn]);

  // Short on a fresh balance: from here the accept waits on the money.
  useEffect(() => {
    if (payFor && payFor.checked && !payFor.waitingForMoney && !payFor.priceChanged && payStepKind === "add") {
      setPayFor({ ...payFor, waitingForMoney: true });
    }
  }, [payFor, payStepKind]);

  // A transfer usually lands with a wallet:updated; the balance is asked for again as well.
  const waitingForMoney = payFor?.waitingForMoney === true;
  useEffect(() => {
    if (!waitingForMoney) return;
    const timer = setInterval(() => void refreshWallet().catch(() => undefined), 10_000);
    return () => clearInterval(timer);
  }, [waitingForMoney, refreshWallet]);

  // The money landed: the accept goes, as if Pay was tapped.
  useEffect(() => {
    if (!payFor || !payOffer) return;
    if (
      !shouldSendAfterTopUp({
        waitingForMoney: payFor.waitingForMoney,
        backedOut: false,
        balanceNgn,
        fareNgn: payOffer.counterOfferNgn,
        agreedFareNgn: payFor.fareNgn,
        rideStatus: status,
        searchEnded: timedOut,
        sending: isSubmitting,
      })
    ) {
      return;
    }
    setAcceptingFor(payFor.driverId);
    setPayFor(null);
    // The price the rider said yes to (equal to the offer's now, checked above).
    void handleAccept(payOffer.driverId, payFor.fareNgn);
  }, [payFor, payOffer, balanceNgn, status, timedOut, isSubmitting, handleAccept]);

  // The driver sees "paying now" while the rider is on this sheet, through the accept, and
  // through the add-money screen. One open, one close on every exit. A close lost while the
  // socket is down is covered by the server's 10-minute TTL.
  const [acceptingFor, setAcceptingFor] = useState<string | null>(null);
  const [addMoneyFor, setAddMoneyFor] = useState<string | null>(null);
  const wentToAddMoneyRef = useRef(false);
  useEffect(() => {
    if (releaseAccepting({ acceptingFor, isSubmitting, status })) setAcceptingFor(null);
  }, [acceptingFor, isSubmitting, status]);
  // Back from the add-money screen: held until the sheet shows again or this screen is focused again.
  useEffect(() => {
    const step = addMoneyStep({ addMoneyFor, wentAway: wentToAddMoneyRef.current, isFocused });
    wentToAddMoneyRef.current = step.wentAway;
    if (step.release) setAddMoneyFor(null);
  }, [addMoneyFor, isFocused]);
  // Keep in step with the screen() helper in __tests__/pay-sheet-signal.test.mjs.
  const payDriverId = payingDriverId({
    sheetDriverId: payStep && payFor ? payFor.driverId : null,
    acceptingFor,
    addMoneyFor,
  });
  useEffect(() => {
    if (!payDriverId) return;
    const tracker = trackPaySheet(notifyPaySheet, payDriverId);
    return () => tracker.dispose();
  }, [payDriverId, notifyPaySheet]);

  const paySheet = (
    <>
    <PaySheet
      autoBook={payFor?.priceChanged !== true}
      busy={isSubmitting}
      onBack={() => setPayFor(null)}
      onOpenAddMoney={(shortNgn) => {
        wentToAddMoneyRef.current = false;
        if (payFor) setAddMoneyFor(payFor.driverId);
        setPayFor(null);
        router.push({ pathname: "/rider-add-money", params: { depositAmount: String(shortNgn) } });
      }}
      onPay={() => {
        if (!payOffer || !payStep) return;
        setAcceptingFor(payOffer.driverId);
        setPayFor(null);
        // The price on the sheet the rider tapped, not a newer one that came in since.
        void handleAccept(payOffer.driverId, payStep.fareNgn);
      }}
      // Cash to the driver (18 Nov 2026), while the server offers it: nothing held, so a short wallet does not matter.
      // Never for a ride for later (23 Dec 2026): those are paid from the wallet.
      onPayCash={
        cashOffered(wallet) && !currentRide?.scheduledFor
          ? () => {
              if (!payOffer || !payStep) return;
              setAcceptingFor(payOffer.driverId);
              setPayFor(null);
              void handleAccept(payOffer.driverId, payStep.fareNgn, "cash");
            }
          : undefined
      }
      // The rider's own Stellar wallet (15 Dec 2026), when it is open with USDC or NGNC: its own sheet.
      onPayStellar={
        stellarRideOffered(stellarWallet) && currentRide?.rideId
          ? () => {
              const rideId = currentRide?.rideId;
              if (!payOffer || !payStep || !rideId) return;
              setStellarFor({ rideId, driverId: payOffer.driverId, fareNgn: payStep.fareNgn });
              setPayFor(null);
            }
          : undefined
      }
      step={payStep}
    />
    <StellarPaySheet
      busy={isSubmitting}
      offer={stellarOffer}
      onBack={() => setStellarFor(null)}
      onPay={(pay) => {
        if (!stellarOffer) return;
        setAcceptingFor(stellarOffer.driverId);
        setStellarFor(null);
        void handleAccept(stellarOffer.driverId, stellarOffer.fareNgn, "stellar", pay);
      }}
    />
    </>
  );

  const autoBookSheet = (
    <>
      <AutoBookSheet
        onAnswer={(autoBook) => {
          const priceNgn = autoBookAsk;
          setAutoBookAsk(null);
          if (priceNgn !== null) searchAgain(priceNgn, autoBook);
        }}
        onDismiss={() => setAutoBookAsk(null)}
        priceNgn={autoBookAsk}
      />
      <AutoBookSheet
        onAnswer={(autoBook) => {
          const priceNgn = raiseAsk;
          setRaiseAsk(null);
          if (priceNgn === null) return;
          void (async () => {
            // No: off first, so nothing is booked at the higher price.
            if (!autoBook) await setAutoBook(false).catch(() => undefined);
            await sendPrice(priceNgn, autoBook);
          })();
        }}
        onDismiss={() => setRaiseAsk(null)}
        priceNgn={raiseAsk}
      />
    </>
  );

  const errorBanner = error ? (
    <View accessibilityLiveRegion="polite" accessibilityRole="alert" style={styles.errorBanner}>
      <Ionicons color={colors.danger} name="alert-circle" size={20} />
      <RText variant="small" color={colors.danger} style={styles.errorText}>
        {error}
      </RText>
      {needsMoney ? (
        <RLink
          color={colors.danger}
          onPress={() => router.push("/rider/wallet")}
          title="Add money"
        />
      ) : null}
    </View>
  ) : null;

  const suggestedLine =
    typeof suggestedNgn === "number" && suggestedNgn > 0
      ? `Suggested price ${naira(suggestedNgn)}`
      : null;

  /* ── change your price ─────────────────────────────────────────────── */

  if (draftNgn !== null) {
    const prices = offers.map((offer) => offer.counterOfferNgn);
    const lowest = prices.length > 0 ? Math.min(...prices) : null;
    const highest = prices.length > 0 ? Math.max(...prices) : null;
    const within = prices.filter((price) => price <= draftNgn).length;
    const restarting = timedOut || !currentRide;

    return (
      <RScreen contentStyle={styles.page}>
        <StatusBar style="dark" backgroundColor={colors.cream} />
        <View style={styles.header}>
          <RBack onPress={() => setDraftNgn(null)} />
          <RText variant="title" style={styles.headerTitle}>
            Change your price
          </RText>
        </View>

        <ScrollView
          automaticallyAdjustKeyboardInsets
          contentContainerStyle={styles.pageBody}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          style={styles.flex}>
          <RStepBar active={offers.length > 0 ? 3 : 2} />
          <RText color={colors.muted}>
            Drivers nearby will see your new offer and can reply again.
          </RText>

          <PriceCard
            amountNgn={draftNgn}
            label="New offer"
            minNgn={minOfferNgn}
            onChange={setDraftNgn}
            note={
              currentRide?.minOfferNgn !== undefined
                ? draftNgn <= minOfferNgn
                  ? "This is the minimum offer for this trip."
                  : `Minimum offer: ${naira(minOfferNgn)}`
                : null
            }
            commitRef={priceCommitRef}
            onTypedAmount={setTypedDraftNgn}
            sideLabel="Current"
            sideValue={riderOfferNgn !== undefined ? naira(riderOfferNgn) : null}>
            <View style={styles.chipRow}>
              <PriceCardChip
                accessibilityLabel="Add 200 naira"
                onPress={() => setDraftNgn(draftNgn + 200)}
                title="+ ₦200"
              />
              <PriceCardChip
                accessibilityLabel="Add 500 naira"
                onPress={() => setDraftNgn(draftNgn + 500)}
                title="+ ₦500"
              />
              <PriceCardChip
                accessibilityLabel="Reset to your current offer"
                onPress={() => setDraftNgn(Math.max(minOfferNgn, riderOfferNgn ?? minOfferNgn))}
                title="Reset"
              />
            </View>
            {suggestedLine ? <PriceCardNote strong>{suggestedLine}</PriceCardNote> : null}
          </PriceCard>

          {lowest !== null && highest !== null ? (
            <RCard style={styles.askedCard}>
              <RText variant="label">WHAT DRIVERS ASKED FOR</RText>
              <View style={styles.askedRow}>
                <RText variant="small" color={colors.muted}>
                  Lowest offer
                </RText>
                <RText variant="smallBold" style={styles.tabular}>
                  {naira(lowest)}
                </RText>
              </View>
              <View style={styles.askedRow}>
                <RText variant="small" color={colors.muted}>
                  Highest offer
                </RText>
                <RText variant="smallBold" style={styles.tabular}>
                  {naira(highest)}
                </RText>
              </View>
              <RText
                accessibilityLiveRegion="polite"
                variant="caption"
                color={colors.orangeText}>
                {within === 0
                  ? "This is below every driver offer so far."
                  : `${within} of ${prices.length} driver ${prices.length === 1 ? "offer" : "offers"} so far ${within === 1 ? "is" : "are"} at or below this price.`}
              </RText>
            </RCard>
          ) : null}

          {errorBanner}
        </ScrollView>

        <View style={styles.footer}>
          <RButton
            loading={isUpdating}
            onPress={() => void handleUpdatePrice()}
            title={`${restarting ? "Search again at" : "Update price to"} ${naira(typedDraftNgn ?? draftNgn)}`}
          />
          <RLink
            onPress={() => setDraftNgn(null)}
            title={riderOfferNgn !== undefined ? `Keep ${naira(riderOfferNgn)}` : "Back"}
          />
        </View>
        {autoBookSheet}
      </RScreen>
    );
  }

  /* ── nobody took it ────────────────────────────────────────────────── */

  if (timedOut) {
    // How it ended, as the server says it; a higher price only when it would help (drivers passed or asked more).
    const ended = currentRide?.searchEnded ?? null;
    const retryPrices = endedRetryPrices(ended, riderOfferNgn, RETRY_RAISES);
    const picked =
      pickedRetryNgn !== null && retryPrices.includes(pickedRetryNgn)
        ? pickedRetryNgn
        : retryPrices[0];
    const distanceKm = currentRide?.plannedDistanceKm ?? initialEstimate?.plannedDistanceKm;
    const durationSeconds =
      currentRide?.plannedDurationSeconds ?? initialEstimate?.plannedDurationSeconds;
    const tripLine = [
      typeof distanceKm === "number" ? `${distanceKm.toFixed(1)} km` : null,
      typeof durationSeconds === "number"
        ? `about ${Math.max(1, Math.ceil(durationSeconds / 60))} min`
        : null,
    ]
      .filter(Boolean)
      .join(" · ");

    return (
      <RScreen contentStyle={styles.page}>
        <StatusBar style="dark" backgroundColor={colors.cream} />
        <View style={styles.header}>
          <RBack icon="close" label="Close" onPress={handleCloseFinished} />
        </View>

        <ScrollView
          contentContainerStyle={styles.pageBody}
          showsVerticalScrollIndicator={false}
          style={styles.flex}>
          <RStepBar active={2} />

          <Svg accessibilityElementsHidden height={96} viewBox="0 0 350 110" width="100%">
            <Path d="M0 96h350" stroke={colors.line} strokeDasharray="16 12" strokeWidth={3} />
            <Circle cx={60} cy={74} fill={colors.ink} r={16} />
            <Path d="M60 58v-22" stroke={colors.ink} strokeLinecap="round" strokeWidth={4} />
            <Circle cx={60} cy={30} fill={colors.orange} r={7} />
            <Path
              d="M212 88h92c4 0 7-3 7-7v-5c0-4-3-6-7-7l-14-3-10-11c-2-2-5-3-7-3h-29c-3 0-6 2-8 4l-7 10-12 3c-4 1-6 4-6 7v5c0 4 3 7 7 7z"
              fill="none"
              stroke="#B8AE9E"
              strokeDasharray="7 6"
              strokeWidth={3}
            />
          </Svg>

          <View style={styles.titleBlock}>
            <RText variant="display" style={styles.noDriverTitle}>
              {ended
                ? ended.title
                : riderOfferNgn !== undefined
                  ? `No driver accepted ${naira(riderOfferNgn)}`
                  : "No driver accepted your offer"}
            </RText>
            <RText color={colors.muted}>
              You have not been charged. Your trip details are saved.
            </RText>
          </View>

          {routeLabel ? (
            <RCard style={styles.tripCard}>
              <RText variant="bodyBold" numberOfLines={2}>
                {routeLabel}
              </RText>
              {tripLine ? (
                <RText variant="small" color={colors.muted}>
                  {tripLine}
                </RText>
              ) : null}
            </RCard>
          ) : null}

          {late ? <LateOfferCard late={late} leave={handleCloseFinished} onDone={clearLate} /> : null}

          {retryPrices.length > 0 ? (
            <RCard tone="ink" style={styles.retryCard}>
              <RText variant="small" color={colors.onInkMuted} style={styles.retryLabel}>
                Try a higher price
              </RText>
              <View style={styles.retryRow}>
                {retryPrices.map((price) => {
                  const on = price === picked;
                  return (
                    <Pressable
                      accessibilityLabel={naira(price)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                      key={price}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setPickedRetryNgn(price);
                      }}
                      style={({ pressed }) => [
                        styles.retryOption,
                        on ? styles.retryOptionOn : null,
                        pressed ? styles.pressed : null,
                      ]}>
                      <RText
                        adjustsFontSizeToFit
                        color={on ? colors.ink : colors.cream}
                        numberOfLines={1}
                        style={styles.retryOptionText}>
                        {naira(price)}
                      </RText>
                    </Pressable>
                  );
                })}
              </View>
              <RLink
                color={colors.orange}
                onPress={() => openChangePrice()}
                style={styles.retryOther}
                title="Enter another amount"
              />
            </RCard>
          ) : ended ? (
            <RLink onPress={() => openChangePrice()} title="Enter another amount" />
          ) : null}

          {errorBanner}
        </ScrollView>

        <View style={styles.footer}>
          {picked !== undefined ? (
            <RButton
              disabled={checkingWallet}
              onPress={() => void askThenSearchAgain(picked)}
              title={`Search again at ${naira(picked)}`}
            />
          ) : null}
          <RButton
            disabled={checkingWallet}
            onPress={() => void askThenSearchAgain(riderOfferNgn)}
            size={picked !== undefined ? "md" : "lg"}
            title={
              riderOfferNgn !== undefined
                ? `Search again at ${naira(riderOfferNgn)}`
                : "Search again"
            }
            variant={picked !== undefined ? "ghost" : "primary"}
          />
        </View>
        {autoBookSheet}
      </RScreen>
    );
  }

  /* ── the driver has been chosen; the server is confirming ──────────── */

  if (confirming) {
    return (
      <RScreen contentStyle={styles.page}>
        <StatusBar style="dark" backgroundColor={colors.cream} />
        <RStepBar active={3} />
        <View style={styles.confirming}>
          <ActivityIndicator color={colors.orange} size="large" />
          <RText variant="title" style={styles.center}>
            Confirming your driver
          </RText>
          {currentRide?.driver?.driverName ? (
            <RText color={colors.muted} style={styles.center}>
              {currentRide.driver.driverName}
              {typeof currentRide.driver.lockedFareNgn === "number"
                ? ` · ${naira(currentRide.driver.lockedFareNgn)}`
                : ""}
            </RText>
          ) : null}
        </View>
        {errorBanner}
        <RLink color={colors.danger} onPress={() => void handleCancel()} title="Cancel search" />
      </RScreen>
    );
  }

  /* ── drivers have replied ──────────────────────────────────────────── */

  if (offers.length > 0) {
    return (
      <RScreen contentStyle={styles.page}>
        <StatusBar style="dark" backgroundColor={colors.cream} />
        <RStepBar active={3} />
        <View style={styles.offersHead}>
          <RText accessibilityLiveRegion="polite" variant="title">
            {offers.length} {offers.length === 1 ? "driver offer" : "driver offers"}
          </RText>
          <RText variant="small" color={colors.muted} style={styles.tabular}>
            {routeLabel}
            {routeLabel && riderOfferNgn !== undefined ? " · " : ""}
            {riderOfferNgn !== undefined ? (
              <>
                your offer <RText variant="smallBold">{naira(riderOfferNgn)}</RText>
              </>
            ) : null}
          </RText>
          {suggestedLine ? (
            <RText variant="caption" style={styles.tabular}>
              {suggestedLine}
            </RText>
          ) : null}
        </View>

        {currentRide?.situation?.kind === "countered" ? (
          <SituationCard
            onPrice={(amount) => openChangePrice(amount - (riderOfferNgn ?? amount))}
            riderOfferNgn={riderOfferNgn}
            situation={currentRide.situation}
          />
        ) : null}

        {errorBanner}

        <ScrollView
          contentContainerStyle={styles.offerList}
          showsVerticalScrollIndicator={false}
          style={styles.flex}>
          {offers.map((offer, index) => (
            <OfferCard
              busy={isSubmitting}
              featured={index === 0}
              key={offer.driverId}
              offer={offer}
              onAccept={() => openPay(offer.driverId, offer.counterOfferNgn)}
              onDecline={() => dismissOffer(offer.driverId)}
              riderOfferNgn={riderOfferNgn}
            />
          ))}
        </ScrollView>

        <View style={styles.footer}>
          <View style={styles.footerRow}>
            <RButton
              onPress={() => openChangePrice()}
              size="md"
              style={styles.flex}
              title="Change my price"
              variant="ghost"
            />
            <RButton
              onPress={handleDeclineAll}
              size="md"
              style={styles.flex}
              title={offers.length === 1 ? "Decline" : "Decline all"}
              variant="ghost"
            />
          </View>
          <RLink color={colors.danger} onPress={() => void handleCancel()} title="Cancel search" />
        </View>
        {paySheet}
      </RScreen>
    );
  }

  /* ── finding drivers ───────────────────────────────────────────────── */

  const mapHeight = Math.round(Math.min(330, windowHeight * 0.39));
  const canReprice = status === "bidding";
  const sawLine = status === "bidding" ? driversSawLine(currentRide?.driversNotified) : null;
  // Auto-accept is automatic on the server whenever the wallet covers the price.
  // Only when the rider said yes to auto-booking for this search, on a server
  // that books by itself, and while the wallet covers the price.
  const autoBookLine =
    status === "bidding" &&
    !requestFailed &&
    riderOfferNgn !== undefined &&
    autoBookLineShows({
      autoAcceptChosen: currentRide?.autoAcceptChosen,
      autoAcceptSupported: currentRide?.autoAcceptSupported,
      balanceNgn,
      priceNgn: riderOfferNgn,
    })
      ? `A driver at ${naira(riderOfferNgn)} is booked for you`
      : null;
  const clockText = status === "bidding" && !requestFailed ? searchClock(currentRide?.bidsCloseAt, nowMs) : null;
  // What is happening with the search, as the server says it (newer servers): it replaces the two-minute nudge.
  const situation = status === "bidding" && !requestFailed && currentRide?.situation?.title ? currentRide.situation : null;
  const nudgeRaise =
    canReprice && !situation && shouldNudgeRaise({ pricedAtMs, nowMs, offerCount: offers.length });

  return (
    <RScreen
      avoidKeyboard={false}
      contentStyle={styles.mapPage}
      safeAreaEdges={["left", "right", "bottom"]}>
      <StatusBar style="dark" />

      <FindingSheet
        map={(height, spare) => (
          <LiveMap
            fitPadding={{ top: 80 + spare, right: 40, bottom: 80 + spare, left: 40 }}
            height={height}
            initialCenter={routeSnapshot?.pickup}
            destination={routeSnapshot?.destination}
            pickup={routeSnapshot?.pickup}
            route={routeSnapshot?.route}
            stops={routeSnapshot?.stops}>
            {requestFailed ? null : <SearchPulse />}
          </LiveMap>
        )}
        mapHeight={mapHeight}
        peek={
          <>
            {/* Drivers are being found: the step keeps moving while it is. */}
            <RStepBar active={2} working={!requestFailed} />

            <View style={styles.titleBlock}>
              <View style={styles.titleRow}>
                <RText variant="title" style={styles.flex}>
                  Finding drivers
                </RText>
                {clockText ? (
                  <RText
                    accessibilityLabel={`Search ends in ${clockText}`}
                    variant="figure"
                    color={colors.muted}
                    style={styles.clock}>
                    {clockText}
                  </RText>
                ) : null}
              </View>
              {/* The situation card below says what is happening: no second line here then. */}
              {situation ? null : (
                <RText accessibilityLiveRegion="polite" variant="small" color={colors.muted}>
                  {requestFailed
                    ? "We could not send your request. Check your connection and try again."
                    : sawLine
                      ? sawLine
                      : status === "bidding"
                        ? "Your offer has been sent to drivers near you."
                        : "Sending your offer to drivers near you."}
                </RText>
              )}
              {autoBookLine ? (
                <RText variant="caption" color={colors.muted} style={styles.tabular}>
                  {autoBookLine}
                </RText>
              ) : null}
            </View>

            <RCard tone="ink" style={styles.offerCard}>
              <View style={styles.offerTop}>
                <View style={styles.offerWho}>
                  <RText variant="small" color={colors.onInkMuted}>
                    Your offer
                  </RText>
                  {routeLabel ? (
                    <RText variant="small" color={colors.onInkSoft} numberOfLines={2}>
                      {routeLabel}
                    </RText>
                  ) : null}
                </View>
                {riderOfferNgn !== undefined ? (
                  <Pressable
                    accessibilityLabel={`Your offer ${naira(riderOfferNgn)}. Edit price`}
                    accessibilityRole="button"
                    disabled={!canReprice}
                    hitSlop={8}
                    onPress={() => openChangePrice()}>
                    <RText variant="figure" color={colors.orange} style={styles.offerFigure}>
                      {naira(riderOfferNgn)}
                    </RText>
                  </Pressable>
                ) : null}
              </View>
              {suggestedLine || canReprice ? (
                <View style={styles.offerMeta}>
                  <RText variant="caption" color={colors.onInkMuted} style={[styles.tabular, styles.flex]}>
                    {suggestedLine}
                  </RText>
                  {canReprice ? (
                    <Pressable
                      accessibilityLabel="Edit price"
                      accessibilityRole="button"
                      onPress={() => openChangePrice()}
                      style={({ pressed }) => [styles.editPrice, pressed ? styles.pressed : null]}>
                      <Ionicons color={colors.ink} name="pencil" size={15} />
                      <RText maxFontSizeMultiplier={1.15} style={styles.editPriceText}>
                        Edit price
                      </RText>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}
            </RCard>
          </>
        }>
        {errorBanner}

        {situation ? (
          <SituationCard
            onPrice={(amount) => openChangePrice(amount - (riderOfferNgn ?? amount))}
            riderOfferNgn={riderOfferNgn}
            situation={situation}
          />
        ) : null}

        {/* Nobody near: a higher price changes nothing, so no price buttons. */}
        {canReprice && situation?.kind !== "none_near" ? (
          <View style={styles.raise}>
            <RText
              accessibilityLiveRegion="polite"
              variant="label"
              color={nudgeRaise ? colors.orangeText : undefined}>
              {nudgeRaise ? "NO OFFERS YET · RAISE YOUR PRICE" : "WANT A FASTER ANSWER? RAISE YOUR OFFER"}
            </RText>
            <View style={styles.footerRow}>
              <RButton
                accessibilityLabel="Raise your offer by 200 naira"
                onPress={() => openChangePrice(200)}
                size="md"
                style={styles.flex}
                title="+ ₦200"
                variant="ghost"
              />
              <RButton
                accessibilityLabel="Raise your offer by 500 naira"
                onPress={() => openChangePrice(500)}
                size="md"
                style={styles.flex}
                title="+ ₦500"
                variant={nudgeRaise ? "primary" : "ghost"}
              />
              <RButton
                accessibilityLabel="Set another price"
                onPress={() => openChangePrice()}
                size="md"
                style={styles.flex}
                title="Other"
                variant="ghost"
              />
            </View>
          </View>
        ) : null}

        <View style={styles.spacer} />

        {requestFailed ? (
          <RButton
            onPress={() => setPendingSearch({ offerNgn: askedNgn, autoAccept: autoAcceptRef.current })}
            title="Try again"
          />
        ) : situation ? null : (
          <View style={styles.waiting}>
            <RText variant="bodyBold" color={colors.muted}>
              Waiting for the first offer
            </RText>
          </View>
        )}
        <RLink color={colors.danger} onPress={() => void handleCancel()} title="Cancel search" />
      </FindingSheet>
      {/* A group ride offer: riders going the same way, 25% off each seat (lib/group-offer.ts). */}
      {/* The group: a question (the offer, the selfie, a driver's price) in one sheet; what happened, as a banner. */}
      <GroupOfferSheet
        counter={currentRide?.status === "bidding" ? currentRide.groupCounter : null}
        focused={isFocused}
        offer={currentRide?.status === "bidding" ? currentRide.groupOffer : null}
        rideId={currentRide?.rideId ?? null}
      />
      <GroupNoteBanner note={currentRide?.groupNote} />
    </RScreen>
  );
}

/**
 * What is happening with the search (Timi, 21 Nov 2026): one small card, "No drivers near you right now" with the line
 * under it; a price button only when drivers passed on the price ("Offer ₦3,500") or asked more ("Match ₦3,900").
 */
function SituationCard({ situation, riderOfferNgn, onPrice }: { situation: SearchSituation; riderOfferNgn?: number; onPrice: (amountNgn: number) => void }) {
  const price = situationPrice(situation, riderOfferNgn);
  return (
    <View accessibilityLiveRegion="polite" style={styles.situation}>
      <RText variant="smallBold">{situation.title}</RText>
      {situation.line ? (
        <RText variant="caption" color={colors.muted}>
          {situation.line}
        </RText>
      ) : null}
      {price ? (
        <RButton onPress={() => onPrice(price.amountNgn)} size="md" style={styles.situationButton} title={price.label} variant="ghost" />
      ) : null}
    </View>
  );
}

/** The rings that spread from the middle of the map while drivers are being found. */
function SearchPulse() {
  return (
    <View pointerEvents="none" style={styles.pulseWrap}>
      <PulseCircle color={colors.orange} size={140} style={styles.pulseOuter} />
      <PulseCircle color={colors.orange} delay={260} size={92} style={styles.pulseInner} />
      <View style={styles.pulseDot}>
        <Ionicons color={colors.orange} name="location" size={24} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { textAlign: "center" },
  tabular: { fontVariant: ["tabular-nums"] },
  pressed: { opacity: 0.72 },
  spacer: { flexGrow: 1 },

  page: { flex: 1, paddingHorizontal: rider.gutter, paddingTop: 12, paddingBottom: 12, gap: 12 },
  pageBody: { gap: 14, paddingBottom: 16 },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  headerTitle: { flex: 1, fontSize: 22, lineHeight: 25 },
  footer: { gap: 6 },
  footerRow: { flexDirection: "row", gap: 10 },
  titleBlock: { gap: 4 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  clock: { fontSize: 20, lineHeight: 25 },

  chipRow: { flexDirection: "row", gap: 8 },
  askedCard: { gap: 8, paddingVertical: 14, borderRadius: rider.radius.lg },
  askedRow: { flexDirection: "row", justifyContent: "space-between", gap: 12 },

  noDriverTitle: { fontSize: 28, lineHeight: 30 },
  tripCard: { gap: 4, paddingVertical: 14, borderRadius: rider.radius.lg },
  retryCard: { gap: 12, padding: 18 },
  retryLabel: { fontSize: 14 },
  retryRow: { flexDirection: "row", gap: 10 },
  retryOption: {
    flex: 1,
    height: 64,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: colors.inkLine,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 6,
  },
  retryOptionOn: { borderColor: colors.orange, backgroundColor: colors.orange },
  retryOptionText: { fontFamily: fonts.display, fontSize: 18, fontVariant: ["tabular-nums"] },
  retryOther: { alignSelf: "flex-start", paddingHorizontal: 0 },

  confirming: { flex: 1, alignItems: "center", justifyContent: "center", gap: 14 },

  offersHead: { gap: 2 },
  offerList: { gap: 12, paddingBottom: 12 },

  mapPage: { flex: 1, paddingHorizontal: 0, paddingBottom: 0 },
  offerCard: { gap: 12, paddingVertical: 16, paddingHorizontal: 18 },
  offerTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  offerWho: { flex: 1, minWidth: 0, gap: 2 },
  offerFigure: { fontSize: 30, lineHeight: 33 },
  offerMeta: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  editPrice: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    height: 44,
    paddingHorizontal: 16,
    borderRadius: 22,
    backgroundColor: colors.cream,
  },
  editPriceText: { fontFamily: fonts.bold, fontSize: 14, lineHeight: 19, color: colors.ink },
  raise: { gap: 8 },
  situation: { gap: 2, paddingHorizontal: 14, paddingVertical: 12, borderRadius: rider.radius.lg, backgroundColor: colors.tint },
  situationButton: { marginTop: 8 },
  waiting: {
    height: 60,
    borderRadius: rider.radius.lg,
    backgroundColor: colors.tint,
    alignItems: "center",
    justifyContent: "center",
  },

  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 6,
    minHeight: 48,
    borderRadius: rider.radius.md,
    backgroundColor: colors.dangerSoft,
  },
  errorText: { flex: 1 },

  pulseWrap: {
    position: "absolute",
    top: "50%",
    left: "50%",
    width: 140,
    height: 140,
    marginLeft: -70,
    marginTop: -70,
    alignItems: "center",
    justifyContent: "center",
  },
  pulseOuter: { top: 0, left: 0 },
  pulseInner: { top: 24, left: 24 },
  pulseDot: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
  },
});

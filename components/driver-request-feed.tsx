import { Href, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText, OnLight } from '@/components/app-text';
import {
  isOfferStale,
  RING_WINDOW_MS,
  type MissedOffer,
  type PendingBid,
  type RideOffer,
} from '@/lib/driver-session-reducer';
import { bidChoices, bidsPerKm, formatPerKmNgn } from '@/lib/ride-fees';
import { PerKmChip } from '@/components/PerKmChip';
import { useDriverSession } from '@/lib/driver-session';
import { haversineKm } from '@/lib/geo';
import { useAppLocation } from '@/lib/location';
import { TripDetailsChips } from '@/components/TripDetailsChips';
import { ScheduledBadge } from '@/components/scheduled-badge';
import { scheduledLabel } from '@/lib/scheduled-label';
import { clearOfferFocus, subscribeOfferFocus } from '@/lib/push-routing';
import { stopRideRequestSound } from '@/lib/sounds';
import { theme } from '@/theme';
import { bidStage, PAYING_LABEL, outcomeLabel, tookRidersPrice, repricedAfterDecline } from '@/lib/bid-card-state';
import { toUserMessage } from '@/lib/error-messages';
import { isTopUpNeeded } from '@/lib/top-up-gate';

function formatNgn(amount: number): string {
  return `₦${Math.round(amount).toLocaleString('en-NG')}`;
}



function countdown(toMs: number, now: number): string | null {
  const remaining = Math.floor((toMs - now) / 1000);
  if (remaining <= 0) return null;
  // A ride for later takes offers for hours (25 Dec 2026): "3h 20m", not "200:00".
  if (remaining >= 3600) return `${Math.floor(remaining / 3600)}h ${Math.floor((remaining % 3600) / 60)}m`;
  return `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`;
}

/**
 * The driver's job feed, inDrive-style: every ride is ONE card for its whole
 * life. A new request shows the rider's price with Accept and three suggested
 * prices right on the card; once answered it lives on the Active tab as the
 * bid card, a rider counter updates that same card, and timeout/decline
 * removes it. The same ride never appears twice.
 *
 * Home is a doorbell: a request sits there for 30 seconds (the ring window),
 * then leaves — it is still open for its whole 30-minute auction on Active,
 * with the time left. Bids never sit on Home; Active is where they live.
 */
const HOME_CARD_WINDOW_MS = RING_WINDOW_MS;
const NONE: ReadonlySet<string> = new Set();
/** `onEnded`: ended requests the Ended side has (late bids on). Any other ended card (a group ride, a ride for later) stays here. */
export function DriverRequestFeed({ fullHeight = false, onEnded = NONE }: { fullHeight?: boolean; onEnded?: ReadonlySet<string> } = {}) {
  const router = useRouter();
  const { session, acceptRide, selectOffer, dismissBid, dismissMissedOffer } = useDriverSession();
  const { currentLocation } = useAppLocation();
  const [now, setNow] = useState(() => Date.now());
  const [busyRideId, setBusyRideId] = useState<string | null>(null);
  // A tapped "New ride request" push: that request's card goes first.
  const [focusRideId, setFocusRideId] = useState<string | null>(null);
  const [focusTick, setFocusTick] = useState(0);
  useEffect(() => (fullHeight ? subscribeOfferFocus((id) => { setFocusRideId(id); setFocusTick((n) => n + 1); }) : undefined), [fullHeight]);
  const scrollRef = useRef<ScrollView>(null);
  const focusSeen = useRef(false);
  const focusedInQueue = Boolean(focusRideId) && session.offers.some((o) => o.rideId === focusRideId);
  useEffect(() => {
    if (!focusRideId) return;
    focusSeen.current = false;
    scrollRef.current?.scrollTo({ y: 0, animated: false });
    // Not forever: a focus that never shows up (ride gone) is dropped after a while.
    const timer = setTimeout(() => { clearOfferFocus(); setFocusRideId(null); }, 120000);
    return () => clearTimeout(timer);
  }, [focusRideId, focusTick]);
  useEffect(() => {
    if (!focusRideId) return;
    if (focusedInQueue) { focusSeen.current = true; return; }
    // It was there and has left (taken, cancelled, bid on): stop focusing it.
    if (focusSeen.current) { clearOfferFocus(); setFocusRideId(null); }
  }, [focusRideId, focusedInQueue]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const bids = Object.values(session.pendingBids)
    .filter((bid) => {
      // Home shows a bid only once it is a trip about to start. Every open bid,
      // with its time left, and every grey story lives on the Active tab.
      if (fullHeight) return !(bid.outcome && onEnded.has(bid.offer.rideId));
      return Boolean(bid.acceptedAt);
    })
    .sort((a, b) => new Date(b.sentAt).getTime() - new Date(a.sentAt).getTime());
  const answered = new Set(bids.map((bid) => bid.offer.rideId));
  const requests = session.offers
    .filter((offer) => !answered.has(offer.rideId))
    // Home shows a request for 30 seconds, then it moves on; Active keeps every
    // open one — and the stale ones, greyed, biddable until the ride is taken.
    .filter((offer) => fullHeight || (!isOfferStale(offer, now) && now - (offer.receivedAtMs ?? now) < HOME_CARD_WINDOW_MS))
    .sort((a, b) => {
      const staleDiff = Number(isOfferStale(a, now)) - Number(isOfferStale(b, now));
      if (staleDiff !== 0) return staleDiff;
      return (distanceKm(a) ?? 99) - (distanceKm(b) ?? 99);
    });

  function distanceKm(offer: RideOffer): number | null {
    if (!currentLocation) return null;
    return haversineKm(currentLocation.lat, currentLocation.lng, offer.pickup.lat, offer.pickup.lng);
  }

  async function sendBid(offer: RideOffer, amountNgn: number) {
    if (busyRideId) return;
    setBusyRideId(offer.rideId);
    try {
      void stopRideRequestSound();
      await acceptRide(offer.rideId, amountNgn, currentLocation ?? undefined);
    } catch (err) {
      if (isTopUpNeeded(err)) return;
      Alert.alert('Could not send bid', toUserMessage(err, 'Please try again.'));
    } finally {
      setBusyRideId(null);
    }
  }

  function openDetails(rideId: string) {
    void stopRideRequestSound();
    selectOffer(rideId);
    router.push('/driver/incoming-request' as Href);
  }

  const focusedRequest = focusRideId ? requests.find((offer) => offer.rideId === focusRideId) : undefined;
  const missed = fullHeight ? session.missedOffers.filter((entry) => !onEnded.has(entry.offer.rideId)) : [];

  if (bids.length === 0 && requests.length === 0 && missed.length === 0) return null;

  return (
    <ScrollView
      ref={scrollRef}
      style={fullHeight ? styles.scrollFull : styles.scroll}
      showsVerticalScrollIndicator={false}>
      {focusedRequest ? renderRequestCard(focusedRequest) : null}
      {bids.map((bid) => renderBidCard(bid))}
      {requests.filter((offer) => offer !== focusedRequest).map((offer) => renderRequestCard(offer))}
      {missed.map((entry) => renderMissedCard(entry))}
    </ScrollView>
  );

  // ── A request that ran out unanswered: greyed, dismissible — and still
  // tappable. Opening it revives the request so the driver can bid anyway.
  function renderMissedCard(entry: MissedOffer) {
    const { offer } = entry;
    const ask = offer.riderOfferNgn ?? offer.fareEstimateNgn;
    return (
      <OnLight key={`missed-${offer.rideId}`}>
      <Pressable
        key={`missed-${offer.rideId}`}
        disabled={entry.reason === 'taken' || entry.reason === 'cancelled'}
        onPress={() => openDetails(offer.rideId)}
        style={({ pressed }) => [styles.card, styles.cardResolved, pressed && styles.pressed]}>
        <OnLight>
        <View style={styles.topRow}>
          <AppText variant="label" color={theme.colors.muted}>
            {entry.reason === 'taken'
              ? 'Taken by another driver'
              : entry.reason === 'cancelled'
                ? 'Rider cancelled'
                : 'Expired'}
          </AppText>
          <Pressable onPress={() => dismissMissedOffer(offer.rideId)} style={styles.cancelChip}>
            <AppText variant="label" color={theme.colors.muted}>✕</AppText>
          </Pressable>
        </View>
        <AppText variant="bodySmall" color={theme.colors.mutedLight} numberOfLines={1}>
          {offer.pickup.address} → {offer.destination.address} · {formatNgn(ask)}
        </AppText>
        </OnLight>
      </Pressable>
      </OnLight>
    );
  }

  // ── One life-cycle card: the bid states ─────────────────────────────────
  function renderBidCard(bid: PendingBid) {
    const { offer } = bid;
    const riderAsk = offer.riderOfferNgn ?? offer.fareEstimateNgn;
    const stage = bidStage(bid);
    const accepted = stage === 'accepted';
    const countered = stage === 'countered';
    const paying = stage === 'paying';
    // Declined is still live: red, the rider's current price, and a new bid is one tap.
    const declined = stage === 'declined';
    // Took the rider's own price: not a bid to haggle over — a yes, waiting for them to pay.
    const tookPrice = stage === 'waiting' && tookRidersPrice(bid);
    // Show a ticking clock only while the offer's own auction window is
    // still running. Past it the bid is simply OPEN — waiting on the rider —
    // not a countdown to a fake deadline half an hour away.
    const offerClockMs = new Date(offer.bidsCloseAt ?? offer.expiresAt).getTime();
    const inAuctionTail = Number.isFinite(offerClockMs) && offerClockMs > now;
    const timeLeft = inAuctionTail ? countdown(offerClockMs, now) : null;

    // Declined: the request form again — the rider's current price, Accept, the
    // three prices, Other amount — glowing red with "Declined" on it.
    if (declined) return renderRequestCard(offer, bid);

    // A resolved bid stays as its story — greyed, dismissible — instead of
    // vanishing mid-thought.
    if (bid.outcome) {
      return (
        <OnLight key={offer.rideId}>
        <View key={offer.rideId} style={[styles.card, styles.cardResolved]}>
          <OnLight>
          <View style={styles.topRow}>
            <AppText variant="label" color={theme.colors.muted}>
              {outcomeLabel(bid.outcome, bid.endReason)}
            </AppText>
            <Pressable onPress={() => dismissBid(offer.rideId)} style={styles.cancelChip}>
              <AppText variant="label" color={theme.colors.muted}>✕</AppText>
            </Pressable>
          </View>
          <AppText variant="bodySmall" color={theme.colors.mutedLight} numberOfLines={1}>
            {offer.pickup.address} → {offer.destination.address} · your bid {formatNgn(bid.amountNgn)}
          </AppText>
          </OnLight>
        </View>
        </OnLight>
      );
    }

    return (
      <OnLight key={offer.rideId}>
      <Pressable
        key={offer.rideId}
        onPress={() => router.push(`/driver/pending-bid?rideId=${encodeURIComponent(offer.rideId)}` as Href)}
        style={({ pressed }) => [
          styles.card,
          accepted ? styles.cardAccepted : countered ? styles.cardCountered : paying ? styles.cardPaying : styles.cardBid,
          pressed && styles.pressed,
        ]}>
        <OnLight>
        <View style={styles.topRow}>
          <AppText variant="h3" style={{ flexShrink: 1 }} color={accepted ? theme.colors.green : paying ? theme.colors.blue : theme.colors.black}>
            {accepted
              ? bid.paysCash ? 'Accepted · cash' : bid.riderPaid ? 'Rider paid' : 'Accepted'
              : paying
                ? PAYING_LABEL
                : countered
                  ? `Rider offers ${formatNgn(riderAsk)}`
                  : tookPrice
                    ? `You took ${formatNgn(bid.amountNgn)}`
                    : `You offered ${formatNgn(bid.amountNgn)}`}
          </AppText>
          {tookPrice ? null : !accepted && !paying && timeLeft ? (
            <AppText variant="label" color={theme.colors.black}>{timeLeft} left</AppText>
          ) : !accepted && !paying && !bid.outcome ? (
            <AppText variant="caption" color={theme.colors.muted}>Waiting</AppText>
          ) : null}
        </View>
        <AppText variant="bodySmall" color={theme.colors.muted} numberOfLines={1}>
          {offer.pickup.address} → {offer.destination.address}
        </AppText>
        {scheduledLabel(offer) ? (
          <AppText variant="caption" color={theme.colors.danger} numberOfLines={1}>
            {scheduledLabel(offer)}
          </AppText>
        ) : null}

        {accepted ? (
          <AppText variant="bodySmall" color={theme.colors.muted}>Starting your trip…</AppText>
        ) : paying ? (
          <AppText variant="bodySmall" color={theme.colors.muted}>
            {formatNgn(bid.amountNgn)} · starts once they pay
          </AppText>
        ) : countered ? (
          <View style={styles.actionsBlock}>
            <Pressable
              disabled={busyRideId === offer.rideId}
              onPress={() => void sendBid(offer, riderAsk)}
              style={({ pressed }) => [styles.acceptBtn, pressed && styles.pressed]}>
              <AppText variant="h3" color={theme.colors.white}>Accept {formatNgn(riderAsk)}</AppText>
            </Pressable>
            <View style={styles.priceRow}>
              {bidChoices(riderAsk, offer).map(({ fareNgn, ratePerKmNgn }) => (
                <OnLight key={fareNgn}>
                <Pressable
                  key={fareNgn}
                  disabled={busyRideId === offer.rideId}
                  onPress={() => void sendBid(offer, fareNgn)}
                  style={({ pressed }) => [styles.priceChip, pressed && styles.pressed]}>
                  <OnLight>
                  <AppText variant="h3" adjustsFontSizeToFit minimumFontScale={0.75} numberOfLines={1}>
                    {bidsPerKm(offer) && ratePerKmNgn !== null ? `${formatPerKmNgn(ratePerKmNgn)}/km` : formatNgn(fareNgn)}
                  </AppText>
                  {bidsPerKm(offer) ? (
                    <AppText variant="caption" color={theme.colors.muted} numberOfLines={1}>{formatNgn(fareNgn)}</AppText>
                  ) : null}
                  </OnLight>
                </Pressable>
                </OnLight>
              ))}
            </View>
          </View>
        ) : (
          <View style={styles.actionsRow}>
            {riderAsk !== bid.amountNgn ? (
              <Pressable
                disabled={busyRideId === offer.rideId}
                onPress={() => void sendBid(offer, riderAsk)}
                style={({ pressed }) => [styles.acceptBtn, pressed && styles.pressed]}>
                <AppText variant="label" color={theme.colors.white}>Accept {formatNgn(riderAsk)}</AppText>
              </Pressable>
            ) : tookPrice ? (
              <AppText variant="caption" color={theme.colors.mutedLight} style={styles.waitNote}>Waiting for the rider</AppText>
            ) : null}
            {/* Took the rider's own price: nothing to change, so no "Change bid". */}
            {tookRidersPrice(bid) ? null : (
              <OnLight>
              <Pressable
                onPress={() => router.push(`/driver/pending-bid?rideId=${encodeURIComponent(offer.rideId)}` as Href)}
                style={({ pressed }) => [styles.chip, pressed && styles.pressed]}>
                <OnLight>
                <AppText variant="label">Change bid</AppText>
                </OnLight>
              </Pressable>
              </OnLight>
            )}
          </View>
        )}
        </OnLight>
      </Pressable>
      </OnLight>
    );
  }

  // ── One life-cycle card: the fresh request state ────────────────────────
  /**
   * A request, as a form: Accept at the rider's price, three prices, Other
   * amount. `declinedBid`: the rider declined this driver's offer and the
   * trip is still open — the same form, red, saying so; any tap is a new bid.
   */
  function renderRequestCard(offer: RideOffer, declinedBid?: PendingBid) {
    const riderAsk = offer.riderOfferNgn ?? offer.fareEstimateNgn;
    const wasDeclined = Boolean(declinedBid);
    // The rider declined, then came back with a new price: live again, not red.
    const repriced = declinedBid ? repricedAfterDecline(declinedBid) : false;
    const red = wasDeclined && !repriced;
    const otherAmount = () => wasDeclined
      ? router.push(`/driver/pending-bid?rideId=${encodeURIComponent(offer.rideId)}` as Href)
      : openDetails(offer.rideId);
    const km = distanceKm(offer);
    const expiresMs = new Date(offer.expiresAt).getTime();
    const stale = !wasDeclined && isOfferStale(offer, now);
    const timeLeft = !stale && Number.isFinite(expiresMs) ? countdown(expiresMs, now) : null;

    return (
      <OnLight key={offer.rideId}>
      <View
        key={offer.rideId}
        style={[styles.card, red ? styles.cardDeclined : stale ? styles.cardStale : styles.cardRequest]}>
        <OnLight>
        <Pressable onPress={otherAmount}>
          {declinedBid ? (
            <View style={styles.declinedBadgeRow}>
              <View style={[styles.declinedBadge, repriced && styles.newPriceBadge]}>
                <AppText variant="label" color={theme.colors.white}>{repriced ? 'NEW PRICE' : 'DECLINED'}</AppText>
              </View>
              <AppText variant="caption" color={repriced ? theme.colors.muted : theme.colors.danger} numberOfLines={1} style={styles.personText}>
                {repriced
                  ? `Your ${formatNgn(declinedBid.amountNgn)} was declined · rider's new price`
                  : `Your ${formatNgn(declinedBid.amountNgn)} was declined`}
              </AppText>
            </View>
          ) : null}
          {scheduledLabel(offer) ? <ScheduledBadge label={scheduledLabel(offer) as string} /> : null}
          <View style={styles.topRow}>
            <View>
              <AppText variant="h2" color={red ? theme.colors.danger : stale ? theme.colors.muted : theme.colors.orange}>
                {formatNgn(riderAsk)}
              </AppText>
              {/* What this price is worth per km to the driver — their share after
                  the booking fee, over the trip — moving with the rider's price. */}
              <PerKmChip priceNgn={riderAsk} distanceKm={offer.plannedDistanceKm} pricingVersion={offer.pricingVersion} />
            </View>
            <View style={styles.metaRight}>
              {stale ? (
                <AppText variant="caption" color={theme.colors.muted}>
                  window ended · open until taken
                </AppText>
              ) : null}
              {fullHeight && timeLeft ? <AppText variant="label" color={theme.colors.black}>{timeLeft} left</AppText> : null}
              <AppText variant="bodySmall" color={theme.colors.muted}>
                {km === null ? '' : `${km < 10 ? km.toFixed(1) : Math.round(km)} km away`}
                {offer.plannedDistanceKm ? ` · ${offer.plannedDistanceKm.toFixed(1)} km` : ''}
                {offer.plannedDurationSeconds ? ` · ~${Math.max(1, Math.round(offer.plannedDurationSeconds / 60))} min trip` : ''}
              </AppText>
            </View>
          </View>
          <View style={styles.personRow}>
            <AppText variant="bodySmall" color={theme.colors.muted} numberOfLines={1} style={styles.personText}>
              {offer.riderName ?? 'Rider'}
              {offer.riderRating !== undefined ? ` · ${offer.riderRating.toFixed(1)} rating` : ''}
              {offer.riderTripCount !== undefined
                ? ` · ${offer.riderTripCount} ride${offer.riderTripCount === 1 ? '' : 's'}`
                : ''}
            </AppText>
            <AppText variant="caption" color={theme.colors.muted}>
              {offer.paymentMethod === 'CASH' ? 'cash' : 'wallet'}
            </AppText>
          </View>
          {offer.afterCurrentTrip ? (
            <AppText variant="caption" color={theme.colors.orange} style={styles.queuedTag}>
              NEXT RIDE · PICKS UP NEAR YOUR DROP-OFF
            </AppText>
          ) : null}
          <AppText variant="body" numberOfLines={1}>{offer.pickup.address}</AppText>
          <AppText variant="bodySmall" color={theme.colors.muted} numberOfLines={1}>
            → {offer.destination.address}
            {offer.isGroupRide ? `  · group · ${offer.riderCount ?? 2} riders` : ''}
          </AppText>
          <TripDetailsChips details={offer.tripDetails} compact noteOnOwnLine />
        </Pressable>

        {/* Group rides negotiate per seat — that lives on the details screen. */}
        {offer.isGroupRide ? (
          <View style={styles.actionsRow}>
            <Pressable
              onPress={() => openDetails(offer.rideId)}
              style={({ pressed }) => [styles.acceptBtn, pressed && styles.pressed]}>
              <AppText variant="label" color={theme.colors.white}>View seats</AppText>
            </Pressable>
          </View>
        ) : (
          // Accept at the rider's price, or one of three suggested prices — one tap either way.
          // Three rows, so nothing runs off the card: Accept on its own, the three prices
          // side by side at equal width, then the quiet ways out.
          <View style={styles.actionsBlock}>
            <Pressable
              disabled={busyRideId === offer.rideId}
              onPress={() => void sendBid(offer, riderAsk)}
              style={({ pressed }) => [styles.acceptBtn, pressed && styles.pressed]}>
              <AppText variant="h3" color={theme.colors.white}>
                Accept {formatNgn(riderAsk)}
              </AppText>
            </Pressable>
            <View style={styles.priceRow}>
              {bidChoices(riderAsk, offer).map(({ fareNgn, ratePerKmNgn }) => (
                <OnLight key={fareNgn}>
                <Pressable
                  key={fareNgn}
                  disabled={busyRideId === offer.rideId}
                  onPress={() => void sendBid(offer, fareNgn)}
                  style={({ pressed }) => [styles.priceChip, pressed && styles.pressed]}>
                  <OnLight>
                  <AppText variant="h3" adjustsFontSizeToFit minimumFontScale={0.75} numberOfLines={1}>
                    {bidsPerKm(offer) && ratePerKmNgn !== null ? `${formatPerKmNgn(ratePerKmNgn)}/km` : formatNgn(fareNgn)}
                  </AppText>
                  {bidsPerKm(offer) ? (
                    <AppText variant="caption" color={theme.colors.muted} numberOfLines={1}>{formatNgn(fareNgn)}</AppText>
                  ) : null}
                  </OnLight>
                </Pressable>
                </OnLight>
              ))}
            </View>
            <View style={styles.quietRow}>
              <Pressable onPress={otherAmount} style={({ pressed }) => [styles.quietBtn, pressed && styles.pressed]}>
                <AppText variant="label" color={theme.colors.muted}>{bidsPerKm(offer) ? 'Other rate' : 'Other amount'}</AppText>
              </Pressable>
            </View>
          </View>
        )}
        </OnLight>
      </View>
      </OnLight>
    );
  }
}

const styles = StyleSheet.create({
  // A request offered mid-trip: the driver must know it is a QUEUE, not a job
  // to abandon their rider for.
  queuedTag: {
    marginTop: 6,
    letterSpacing: 0.4,
  },
  scroll: {
    maxHeight: 380,
  },
  scrollFull: {
    flex: 1,
  },
  card: {
    backgroundColor: theme.colors.white,
    borderRadius: theme.radii.md,
    borderWidth: theme.borders.thick,
    borderColor: theme.colors.borderLight,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.md,
    marginBottom: theme.spacing.sm,
    gap: 6,
    ...theme.shadows.card,
  },
  cardRequest: {
    borderColor: theme.colors.orange,
  },
  // White while waiting; green accepted; blue paying; red declined.
  cardBid: {
    borderColor: theme.colors.borderLight,
    backgroundColor: theme.colors.white,
  },
  cardPaying: {
    borderColor: theme.colors.blue,
    backgroundColor: theme.colors.blueLight,
  },
  // Glows red: the rider said no to this price, the trip is still there.
  cardDeclined: {
    borderColor: theme.colors.danger,
    backgroundColor: theme.colors.dangerLight,
  },
  declinedBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    marginBottom: 6,
  },
  declinedBadge: {
    backgroundColor: theme.colors.danger,
    borderRadius: theme.radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  // The rider came back with a new price after declining: the badge is live orange, not red.
  newPriceBadge: {
    backgroundColor: theme.colors.orange,
  },
  cardCountered: {
    borderColor: theme.colors.orange,
    backgroundColor: theme.colors.orangeLight,
  },
  cardAccepted: {
    borderColor: theme.colors.green,
    backgroundColor: theme.colors.successLight,
  },
  cardStale: {
    borderColor: theme.colors.mutedLight,
    opacity: 0.75,
  },
  cardResolved: {
    borderColor: theme.colors.borderLight,
    backgroundColor: theme.colors.offWhite,
    opacity: 0.85,
  },
  personRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  personText: {
    flexShrink: 1,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  metaRight: {
    alignItems: 'flex-end',
    gap: 2,
    flexShrink: 1,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    marginTop: 2,
  },
  actionsBlock: {
    gap: theme.spacing.sm,
    marginTop: 4,
  },
  // The three suggested prices share the width equally; the number is the whole chip.
  priceRow: {
    flexDirection: 'row',
    gap: theme.spacing.sm,
  },
  priceChip: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    paddingHorizontal: theme.spacing.xs,
    borderRadius: theme.radii.sm,
    borderWidth: theme.borders.thick,
    borderColor: theme.colors.borderLight,
    backgroundColor: theme.colors.white,
  },
  quietRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  quietBtn: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: theme.spacing.xs,
  },
  acceptBtn: {
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radii.sm,
    borderWidth: theme.borders.thick,
    borderColor: theme.colors.green,
    backgroundColor: theme.colors.green,
  },
  bidBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: theme.spacing.lg,
    borderRadius: theme.radii.sm,
    borderWidth: theme.borders.thick,
    borderColor: theme.colors.borderLight,
    backgroundColor: theme.colors.white,
  },
  chip: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radii.sm,
    borderWidth: 1.5,
    borderColor: theme.colors.borderLight,
    backgroundColor: theme.colors.white,
  },
  cancelChip: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: theme.spacing.sm,
  },
  waitNote: {
    flex: 1,
  },
  pressed: {
    opacity: 0.6,
  },
});

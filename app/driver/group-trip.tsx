import { useIsFocused } from '@react-navigation/native';
import { Href, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
// WAITING_PRICE off (Timi, 11 Dec 2026): useCallback was only used by endAnyway.
// import { useCallback } from 'react';
import { Alert, Linking, Platform, Pressable, StyleSheet, View } from 'react-native';

import { AppButton } from '@/components/app-button';
import { AppCard } from '@/components/app-card';
import { AppScreen } from '@/components/app-screen';
import { AppText } from '@/components/app-text';
// WAITING_PRICE off (Timi, 11 Dec 2026)
// import { DriverWaitingDeal } from '@/components/driver-waiting-deal';
import { EmergencyButton } from '@/components/emergency-button';
import { StatusPill } from '@/components/StatusPill';
import { TripCallButton } from '@/components/TripCallButton';
import { TripChatButton } from '@/components/TripChatButton';
import { ArrivalLayer } from '@/components/ArrivalWarning';
import { useArrivalGuard } from '@/lib/use-arrival-guard';
import { RIDE_CHANGED_MESSAGE, seatPickup, staleIsSilent, type ArrivalGeo } from '@/lib/arrival-check';
// WAITING_PRICE off (Timi, 11 Dec 2026)
// import { ARRIVAL_SEND_LIMIT_MS, sendOnce, sendWithin } from '@/lib/arrival-check';
import { TripCodeSheet } from '@/components/TripCodeSheet';
import { TripProgressBar } from '@/components/TripProgressBar';
// WAITING_PRICE off (Timi, 11 Dec 2026)
// import { WaitingUnpaidSheet } from '@/components/WaitingUnpaidSheet';
import { actionAt, canContinueWithout, groupEarnedNgn, groupEarnings, nextGroupStop, seatOf, shortPlace, stopDone, type DriverGroupSeat, type DriverGroupStop } from '@/lib/driver-group';
import { useDriverSession } from '@/lib/driver-session';
import { toUserMessage } from '@/lib/error-messages';
import { onStartResult } from '@/lib/trip-code';
import { directionsUrl } from '@/lib/feed';
import { haversineKm } from '@/lib/geo';
import { useAppLocation } from '@/lib/location';
import { minutesSeconds, waitingClock } from '@/lib/waiting';
import { theme } from '@/theme';

const formatNgn = (amount: number) => `₦${Math.round(amount).toLocaleString('en-NG')}`;
/** Inside this, the driver is at the drop-off and Drop off needs no question. */
const DROP_NEAR_KM = 0.3;

/**
 * A group ride, on the driver's side (Timi, 17 Nov 2026): one trip through every rider's stops in order. Each rider
 * is picked up with their own Arrived and code, and dropped on their own; the next stop is the one thing on screen.
 * The trip screens (navigation, arrived, active-trip) send a group ride here.
 */
export default function DriverGroupTripScreen() {
  const router = useRouter();
  const { session, groupSeat, cancelTrip, clearCompleted, finishGroupTrip, syncActiveRide, sendGps, chatMessages, sendChatMessage } = useDriverSession();
  const { currentLocation } = useAppLocation();
  const arrival = useArrivalGuard();
  // Where the phone was when each seat's Start was tapped (by seat): kept while its trip code is answered.
  const startGeoRef = useRef<Record<string, ArrivalGeo | undefined>>({});
  // The session as it is now (the tap's closure is older): checked right before sending.
  const sessionRef = useRef(session);
  sessionRef.current = session;
  // The seat is still on this trip, and not finished.
  const seatStillOpen = (seatRideId: string) => () => {
    const live = sessionRef.current.currentRide;
    const seat = live?.group ? seatOf(live.group, seatRideId) : undefined;
    return Boolean(seat) && seat!.status !== 'COMPLETED' && seat!.status !== 'CANCELLED';
  };
  // A tap that found the seat gone or finished sends nothing: say so, and refresh from the server.
  const seatChanged = (action: 'arrive' | 'start', seatRideId: string) => () => {
    const live = sessionRef.current.currentRide;
    const seat = live?.group ? seatOf(live.group, seatRideId) : undefined;
    if (staleIsSilent(action, Boolean(live), seat?.status)) return;
    Alert.alert(RIDE_CHANGED_MESSAGE);
    void syncActiveRide();
  };
  const ride = session.currentRide;
  const group = ride?.group;

  const [nowMs, setNowMs] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [codeFor, setCodeFor] = useState<DriverGroupSeat | null>(null);
  // WAITING_PRICE off (Timi, 11 Dec 2026): the unpaid-waiting question is not asked.
  // const [unpaid, setUnpaid] = useState<{ seat: DriverGroupSeat; minutes: number; amountNgn: number } | null>(null);
  // // "Yes, start" sent and not answered yet (one tap, one start).
  // const [startingAnyway, setStartingAnyway] = useState(false);
  // // "Yes, start" is waiting for a reply: it ends on any answer, on closing the sheet, or after a time limit.
  // const anywayPendingRef = useRef<Map<string, Promise<void>>>(new Map());
  // const anywayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // const endAnyway = useCallback(() => {
  //   if (anywayTimerRef.current) clearTimeout(anywayTimerRef.current);
  //   anywayTimerRef.current = null;
  //   setStartingAnyway(false);
  // }, []);
  // useEffect(() => () => { if (anywayTimerRef.current) clearTimeout(anywayTimerRef.current); }, []);
  // Every stop done since (ms): the server's "done" is expected; after a while the driver may finish it here.
  const [allDoneSince, setAllDoneSince] = useState<number | null>(null);
  const lastGpsSentRef = useRef(0);
  // The seat being started: a waiting its rider's wallet could not cover is asked about for that seat.
  const startingSeatRef = useRef<DriverGroupSeat | null>(null);

  useEffect(() => onStartResult((result) => {
    // The server wants the rider's code this screen did not know was needed: the keypad, for that rider.
    if (result.kind === 'refused' && startingSeatRef.current) setCodeFor(startingSeatRef.current);
    // // WAITING_PRICE off (Timi, 11 Dec 2026): the 'waiting' result (WAITING_UNPAID) is never sent now.
    // if (result.kind === 'waiting' && startingSeatRef.current) {
    //   setCodeFor(null);
    //   endAnyway();
    //   setUnpaid({ seat: startingSeatRef.current, minutes: result.minutes, amountNgn: result.amountNgn });
    // }
    // if (result.kind === 'refused') endAnyway();
    // if (result.kind === 'started') {
    //   setUnpaid(null);
    //   endAnyway();
    // }
  }), []);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Gone (cancelled, or not a group ride after all): back to the map. Only the screen in front moves the driver.
  const focused = useIsFocused();
  useEffect(() => {
    if (!focused) return;
    if (!ride) router.replace('/driver/(tabs)/home' as Href);
    else if (!group && session.status !== 'completed') router.replace('/driver/(tabs)/home' as Href);
  }, [focused, ride, group, session.status, router]);

  // The trip's position, every 10 s at most (the provider already throttles).
  useEffect(() => {
    if (!currentLocation || !ride || session.status === 'completed') return;
    const now = Date.now();
    if (now - lastGpsSentRef.current < 10_000) return;
    lastGpsSentRef.current = now;
    sendGps(currentLocation.lat, currentLocation.lng);
  }, [currentLocation, ride, session.status, sendGps]);

  const allStopsDone = Boolean(group) && session.status !== 'completed' && nextGroupStop(group!) === null;
  useEffect(() => {
    if (!allStopsDone) {
      setAllDoneSince(null);
      return;
    }
    setAllDoneSince((since) => since ?? Date.now());
    // Ask the server once: it may have finished the trip while its message was lost.
    void syncActiveRide();
  }, [allStopsDone, syncActiveRide]);

  if (!ride || !group) return null;

  if (session.status === 'completed') {
    const { dropped } = groupEarnings(group);
    const earned = groupEarnedNgn(group, ride.groupEarnedNgn);
    return (
      <AppScreen backgroundColor={theme.colors.offWhite} scroll contentStyle={styles.container}>
        <StatusBar style="dark" backgroundColor={theme.colors.offWhite} />
        <AppText variant="h1" style={styles.center}>Group ride done</AppText>
        <AppCard style={styles.card}>
          {earned !== null ? (
            <>
              <AppText variant="bodySmall" color={theme.colors.muted}>YOU EARNED</AppText>
              <AppText variant="display" color={theme.colors.orange} numberOfLines={1} adjustsFontSizeToFit>
                {formatNgn(earned)}
              </AppText>
            </>
          ) : null}
          <AppText variant="bodySmall" color={theme.colors.muted}>
            {dropped} {dropped === 1 ? 'rider' : 'riders'} · Credited to wallet
          </AppText>
        </AppCard>
        <AppButton
          title="Next ride"
          onPress={() => {
            clearCompleted();
            router.replace('/driver/(tabs)/home' as Href);
          }}
        />
      </AppScreen>
    );
  }

  const next = nextGroupStop(group);
  const someoneAboard = group.seats.some((s) => s.status === 'IN_PROGRESS' || s.status === 'COMPLETED');

  const run = async (work: () => Promise<void>, fallback: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await work();
    } catch (err) {
      Alert.alert('Could not do that', toUserMessage(err, fallback));
    } finally {
      setBusy(false);
    }
  };

  const navigateTo = (stop: DriverGroupStop) =>
    void Linking.openURL(directionsUrl({ lat: stop.lat, lng: stop.lng, name: stop.address }, Platform.OS));

  const start = (seat: DriverGroupSeat) => {
    startingSeatRef.current = seat;
    // WAITING_PRICE off (Timi, 11 Dec 2026): "Yes, start" (startAnyway) is not offered.
    // (the old start took options?: { startAnyway?: boolean })
    //   if (options?.startAnyway) {
    //     if (startingAnyway) return;
    //     setStartingAnyway(true);
    //     if (anywayTimerRef.current) clearTimeout(anywayTimerRef.current);
    //     anywayTimerRef.current = setTimeout(endAnyway, ARRIVAL_SEND_LIMIT_MS);
    //   }
    //   if (options?.startAnyway) {
    //     void run(async () => {
    //       try {
    //         await sendWithin(sendOnce(anywayPendingRef.current, `anyway:${seat.rideId}`, () => groupSeat('start', seat.rideId, undefined, { ...options, geo: startGeoRef.current[seat.rideId] })));
    //       } catch (err) {
    //         endAnyway();
    //         throw err;
    //       }
    //     }, 'Could not start. Try again.');
    //     return;
    //   }
    void run(async () => {
      try {
        const sent = await arrival.check(
          seatPickup(group, seat.rideId),
          async (geo) => {
            startGeoRef.current[seat.rideId] = geo;
            // With a code, nothing is sent yet: the code sheet sends it.
            if (seat.tripCodeRequired) return;
            await groupSeat('start', seat.rideId, undefined, { geo });
          },
          { key: `start:${seat.rideId}`, onBegin: () => { startGeoRef.current[seat.rideId] = undefined; }, onGeo: (geo) => { startGeoRef.current[seat.rideId] = geo; }, stillCurrent: seatStillOpen(seat.rideId), onStale: seatChanged('start', seat.rideId) },
        );
        if (sent && seat.tripCodeRequired) setCodeFor(seat);
      } catch (err) {
        // endAnyway(); // WAITING_PRICE off (Timi, 11 Dec 2026)
        throw err;
      }
    }, 'Could not start. Try again.');
  };

  const drop = (stop: DriverGroupStop, seat: DriverGroupSeat) => {
    const far = currentLocation ? haversineKm(currentLocation.lat, currentLocation.lng, stop.lat, stop.lng) > DROP_NEAR_KM : false;
    const go = () => void run(() => groupSeat('drop', seat.rideId), 'Could not drop off. Try again.');
    if (!far) return go();
    Alert.alert(`Drop off ${seat.riderName} here?`, `You are not at ${shortPlace(stop.address)} yet.`, [
      { text: 'Not yet', style: 'cancel' },
      { text: 'Drop off', onPress: go },
    ]);
  };

  const skip = (seat: DriverGroupSeat) =>
    Alert.alert(`Go on without ${seat.riderName}?`, 'Their seat is cancelled, free.', [
      { text: 'Keep waiting', style: 'cancel' },
      { text: 'Go on', style: 'destructive', onPress: () => void run(() => groupSeat('skip', seat.rideId), 'Could not do that. Try again.') },
    ]);

  const leave = () =>
    Alert.alert('Cancel this group ride?', 'Every rider will be told.', [
      { text: 'Keep it', style: 'cancel' },
      { text: 'Cancel ride', style: 'destructive', onPress: () => void run(() => cancelTrip(ride.rideId), 'Could not cancel. Try again.') },
    ]);

  return (
    <ArrivalLayer warningUp={arrival.warningUp} warning={arrival.warning}>
    <AppScreen backgroundColor={theme.colors.offWhite} scroll contentStyle={styles.container}>
      <StatusBar style="dark" backgroundColor={theme.colors.offWhite} />
      <View style={styles.header}>
        <StatusPill dotColor={theme.colors.orange} label={`GROUP RIDE · ${group.seats.length} RIDERS`} variant="dark" />
        {someoneAboard ? <EmergencyButton role="DRIVER" rideId={ride.rideId} compact /> : null}
      </View>

      {next ? (
        <NextStop
          key={`${next.stop.rideId}:${next.stop.kind}`}
          stop={next.stop}
          seat={next.seat}
          nowMs={nowMs}
          busy={busy}
          checking={arrival.checking}
          chatMessages={chatMessages}
          sendChatMessage={sendChatMessage}
          onNavigate={() => navigateTo(next.stop)}
          onArrive={() => void run(() => arrival.check(seatPickup(group, next.seat.rideId), (geo) => groupSeat('arrive', next.seat.rideId, undefined, { geo }), { key: `arrive:${next.seat.rideId}`, stillCurrent: seatStillOpen(next.seat.rideId), onStale: seatChanged('arrive', next.seat.rideId) }).then(() => undefined), 'Could not mark arrived. Try again.')}
          onStart={() => start(next.seat)}
          onDrop={() => drop(next.stop, next.seat)}
          onSkip={() => skip(next.seat)}
          // onAnswerWaiting={(action, ngn) => answerWaiting(action, ngn, next.seat.rideId)} // WAITING_PRICE off (Timi, 11 Dec 2026)
        />
      ) : (
        <AppCard style={styles.card}>
          {allDoneSince !== null && nowMs - allDoneSince > 8000 ? (
            <>
              <AppText variant="bodyMedium" color={theme.colors.muted}>Last drop done.</AppText>
              <AppButton title="Done" onPress={finishGroupTrip} />
            </>
          ) : (
            <AppText variant="bodyMedium" color={theme.colors.muted}>Closing the trip…</AppText>
          )}
        </AppCard>
      )}

      {/* Every stop in order: behind you, next, still to come. */}
      <AppCard style={styles.card}>
        {group.stops.map((stop, index) => {
          const seat = seatOf(group, stop.rideId);
          const done = stopDone(stop, seat);
          const isNext = next?.stop === stop;
          const verb = stop.kind === 'pickup' ? 'Pick up' : 'Drop off';
          const gone = seat?.status === 'CANCELLED';
          return (
            <View key={`${stop.rideId}:${stop.kind}:${index}`} style={styles.stopRow}>
              <View style={[styles.dot, isNext ? styles.dotNext : done ? styles.dotDone : null]} />
              <AppText
                variant={isNext ? 'bodyMedium' : 'bodySmall'}
                color={done ? theme.colors.muted : theme.colors.black}
                style={[styles.flex, done && styles.struck]}
                numberOfLines={1}>
                {verb} {seat?.riderName ?? 'Rider'} · {shortPlace(stop.address)}
              </AppText>
              {gone ? <AppText variant="bodySmall" color={theme.colors.muted}>Cancelled</AppText> : null}
            </View>
          );
        })}
      </AppCard>

      {!someoneAboard ? (
        <Pressable onPress={leave} style={styles.cancelLink} disabled={busy}>
          <AppText variant="bodySmall" color={theme.colors.muted}>Cancel group ride</AppText>
        </Pressable>
      ) : null}

      <TripCodeSheet
        visible={codeFor !== null}
        rideId={codeFor?.rideId ?? ''}
        riderName={codeFor?.riderName}
        onClose={() => setCodeFor(null)}
        onSubmit={(code) => (codeFor ? groupSeat('start', codeFor.rideId, code || undefined, { geo: startGeoRef.current[codeFor.rideId] }) : Promise.resolve())}
        onStarted={() => setCodeFor(null)}
      />
      {/* WAITING_PRICE off (Timi, 11 Dec 2026): the unpaid-waiting question is not asked.
      <WaitingUnpaidSheet
        visible={unpaid !== null}
        minutes={unpaid?.minutes ?? 0}
        amountNgn={unpaid?.amountNgn ?? 0}
        starting={startingAnyway}
        onYes={() => {
          if (unpaid) start(unpaid.seat, { startAnyway: true });
        }}
        onNo={() => { setUnpaid(null); endAnyway(); }}
      />
      */}
    </AppScreen>
    </ArrivalLayer>
  );
}

function NextStop({
  stop,
  seat,
  nowMs,
  busy,
  checking,
  chatMessages,
  sendChatMessage,
  onNavigate,
  onArrive,
  onStart,
  onDrop,
  onSkip,
  // onAnswerWaiting, // WAITING_PRICE off (Timi, 11 Dec 2026)
}: {
  stop: DriverGroupStop;
  seat: DriverGroupSeat;
  nowMs: number;
  busy: boolean;
  /** The arrival check is running (the button says so); other work shows plain "Submitting…". */
  checking: boolean;
  chatMessages: ReturnType<typeof useDriverSession>['chatMessages'];
  sendChatMessage: ReturnType<typeof useDriverSession>['sendChatMessage'];
  onNavigate: () => void;
  onArrive: () => void;
  onStart: () => void;
  onDrop: () => void;
  onSkip: () => void;
  // onAnswerWaiting: (action: 'offer' | 'accept', ngn: number) => Promise<void>; // WAITING_PRICE off (Timi, 11 Dec 2026)
}) {
  const action = actionAt(stop, seat);
  const verb = stop.kind === 'pickup' ? 'Pick up' : 'Drop off';
  const wait = action === 'code' && seat.waiting ? waitingClock(seat.waiting, nowMs) : null;

  return (
    <AppCard style={styles.card}>
      <View style={styles.row}>
        <View style={styles.flex}>
          <AppText variant="h2" numberOfLines={1}>{verb} {seat.riderName}</AppText>
          <AppText variant="bodySmall" color={theme.colors.muted} numberOfLines={2}>{stop.address}</AppText>
        </View>
        <AppText variant="mono" color={theme.colors.green}>{formatNgn(seat.seatPriceNgn)}</AppText>
      </View>

      {action !== 'drop' ? (
        <View style={styles.row}>
          <TripChatButton rideId={seat.rideId} role="DRIVER" messages={chatMessages} onSend={sendChatMessage} otherName={seat.riderName} style={styles.flex} />
          <TripCallButton rideId={seat.rideId} otherRole="RIDER" otherName={seat.riderName} style={styles.flex} />
        </View>
      ) : null}

      {wait && seat.waiting ? (
        <>
          <TripProgressBar
            fillColor={wait.stopped ? theme.colors.mutedLight : wait.free ? theme.colors.green : theme.colors.orange}
            label={wait.stopped ? `Waiting stopped · ${minutesSeconds(wait.waitedSeconds)}` : wait.free ? `Free wait: ${minutesSeconds(wait.freeLeftSeconds)} left` : `Waiting ${minutesSeconds(wait.waitedSeconds)}`}
            progress={seat.waiting.freeSeconds > 0 ? Math.min(1, wait.waitedSeconds / seat.waiting.freeSeconds) : 1}
          />
          {/* WAITING_PRICE off (Timi, 11 Dec 2026): <DriverWaitingDeal nowMs={nowMs} onAnswer={onAnswerWaiting} waiting={seat.waiting} /> */}
        </>
      ) : null}

      {action === 'arrive' ? (
        <View style={styles.row}>
          <AppButton title="Navigate" variant="ghost" onPress={onNavigate} style={styles.flex} />
          <AppButton title="Arrived" onPress={onArrive} loading={busy} loadingTitle={checking ? 'Checking…' : undefined} style={styles.flex} />
        </View>
      ) : action === 'code' ? (
        <>
          <AppButton title={`Start · ${seat.riderName}`} onPress={onStart} loading={busy} loadingTitle={checking ? 'Checking…' : 'Starting…'} />
          {canContinueWithout(seat, nowMs) ? (
            <AppButton title={`Go on without ${seat.riderName}`} variant="danger" onPress={onSkip} disabled={busy} />
          ) : null}
        </>
      ) : action === 'drop' ? (
        <View style={styles.row}>
          <AppButton title="Navigate" variant="ghost" onPress={onNavigate} style={styles.flex} />
          <AppButton title="Drop off" onPress={onDrop} loading={busy} style={styles.flex} />
        </View>
      ) : null}
    </AppCard>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, gap: theme.spacing.lg, paddingTop: theme.spacing.lg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  center: { textAlign: 'center' },
  card: { gap: theme.spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm },
  flex: { flex: 1, minWidth: 0 },
  stopRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm },
  dot: { width: 10, height: 10, borderRadius: 5, borderWidth: 2, borderColor: theme.colors.borderLight },
  dotNext: { borderColor: theme.colors.orange, backgroundColor: theme.colors.orange },
  dotDone: { borderColor: theme.colors.green, backgroundColor: theme.colors.green },
  struck: { textDecorationLine: 'line-through' },
  cancelLink: { alignItems: 'center', paddingVertical: 12 },
});

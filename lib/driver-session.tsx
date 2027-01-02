import { router } from 'expo-router';
import { Alert, AppState, type AppStateStatus } from 'react-native';
import { bidCeilingNgn } from '@/lib/bid-limits';
import { useAuth } from '@/lib/auth';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  getBackendWebSocketUrl,
  getDriverActiveRide,
  getDriverBids,
  getDriverScheduledRequests,
  isBackendConfigured,
  type DriverActiveRide,
} from '@/lib/api';
import { reportRequestSeen } from '@/lib/request-seen';
import { getAccessTokenWithRetry } from '@/lib/access-token';
import { parseWaiting } from '@/lib/waiting';
import { geoPayload, type ArrivalGeo } from '@/lib/arrival-check';
import { sendWaitingDeal } from '@/lib/waiting-deal-api';
import { startDriverLivenessUpdates, stopDriverLivenessUpdates } from '@/lib/background-location';
import { armWake, disarmWake, onWokeOnline } from '@/lib/background-wake';
import { readOnlineIntent, rememberOnline } from '@/lib/driver-online-intent';
import { OFF_STATE, alwaysOnNow, fetchAutoOnline, gateShown, goOfflineHoursNow, noteAlwaysOn, noteGoOnlineTap, pausedNow, postManualOffline, postReadiness, readPhone, shouldAutoOnline } from '@/lib/always-online';
import * as Location from 'expo-location';
import { cancelAlertFor } from '@/lib/cancel-copy';
import type { FaceScanAnswer } from '@/lib/driver-face-check';
import { riderCancelledNotice, showDriverNotice } from '@/lib/driver-notice';
import { pauseStandbyUpdates, resumeStandbyIfEnabled } from '@/lib/standby-location';
import {
  applyActiveRideSnapshot,
  mergeListedOffers,
  defaultDriverSession,
  dismissBid as dismissBidState,
  dismissMissedOffer as dismissMissedOfferState,
  getString,
  hydrateBidRecords,
  pruneExpiredBids,
  rehydrateMarket,
  selectOfferState,
  recordBid,
  reduceDriverSession,
  nextRouteChime,
  ringDeadlineMs,
  type DriverSessionState,
  type GroupSeat,
} from '@/lib/driver-session-reducer';
import { seatOf, updateSeat } from '@/lib/driver-group';
import { playBidAlertChime } from '@/lib/sounds';
import { drainRecordingUploads, recordingRideId, startTripRecording, stopTripRecording } from '@/lib/trip-recorder';
import { createReconnectBackoff } from '@/lib/reconnect-backoff';
import { lateRequest, type EndedRequest } from '@/lib/late-bids';
import { estimateEtaSeconds, haversineKm } from '@/lib/geo';
import { applyWalletLive, noteSocketClosed, noteSocketOpened, onWalletUpdated } from '@/lib/wallet-live';
import { invalidateCached } from '@/lib/cache-store';
import { emitCallEvent, isCallMessage } from '@/lib/live-call/events';
import { markTripChatClosed } from '@/lib/trip-chat';
import { emitStartResult, isTripCodeError } from '@/lib/trip-code';
import { emitKycRequired, knownDriverKyc } from '@/lib/driver-kyc';
import { toUserMessage } from '@/lib/error-messages';
import { driverOwed } from '@/lib/cash';
import { askTopUp, DRIVER_OWES_CODE, TOP_UP_MESSAGE, TopUpNeeded } from '@/lib/top-up-gate';
import { setOtaBusyProbe } from '@/lib/ota-updates';
import { useWalletOverview } from '@/lib/wallet-overview';
import {
  hideRideBubble,
  hideRideOverlay,
  onRideOverlayAction,
  pulseRideBubble,
  resetRideBubble,
  rideBubbleWanted,
  showRideBubble,
  showRideOverlay,
  takeRideOverlayAction,
} from '@/lib/ride-overlay';

/** On this phone too, not only on the server: an unapproved driver never goes online or bids. */
function blockedForKyc(): boolean {
  if (knownDriverKyc() === 'APPROVED') return false;
  Alert.alert('Verification needed', 'Finish your verification and wait for approval before you can drive.');
  emitKycRequired();
  return true;
}

/** "Top up your wallet to continue", on the screen in front; a plain alert when that screen has no sheet. */
function showTopUp(): void {
  if (askTopUp()) return;
  Alert.alert(TOP_UP_MESSAGE, undefined, [
    { text: 'Not now', style: 'cancel' },
    // One pop back to the tabs that also switches to Wallet (never a second copy of the tabs over a trip screen).
    {
      text: 'Top up',
      onPress: () => {
        try {
          router.dismissTo('/driver/(tabs)/wallet' as never);
        } catch {
          router.push('/driver/(tabs)/wallet' as never);
        }
      },
    },
  ]);
}

/** Where the live market snapshot survives JS reloads. */
const MARKET_STORAGE_KEY = 'wheelers.driver.market.v1';

export type {
  DriverRide,
  DriverSessionState,
  DriverStatus,
  GroupSeat,
  PendingBid,
  RideOffer,
} from '@/lib/driver-session-reducer';

type DriverConnectionState = 'disconnected' | 'connecting' | 'connected';

export type ChatMessage = {
  id: string;
  rideId: string;
  senderId: string;
  senderRole: 'RIDER' | 'DRIVER';
  content: string;
  /** "call": "Missed call", "Call · 3:12", written by the server. */
  kind?: 'text' | 'call';
  createdAt: string;
};

type DriverSessionContextValue = {
  isConfigured: boolean;
  connectionState: DriverConnectionState;
  session: DriverSessionState;
  chatMessages: ChatMessage[];
  error: string | null;
  /** source 'auto': not a tap (Always online on open); a Go Offline tap or the 2 h pause refuses it. */
  goOnline: (lat: number, lng: number, options?: { source?: 'auto' }) => Promise<void>;
  goOffline: () => Promise<void>;
  /** Always online: the server paused this driver (5 requests passed) until then; null when not paused. */
  autoPausedUntil: string | null;
  acceptRide: (
    rideId: string,
    counterOfferNgn?: number,
    origin?: { lat: number; lng: number },
  ) => Promise<void>;
  bidOnSeat: (
    seat: GroupSeat,
    amountNgn?: number,
    origin?: { lat: number; lng: number },
  ) => Promise<void>;
  rejectRide: (rideId: string) => Promise<void>;
  /**
   * Give up an assigned trip (rider no-show, wrong pickup, can't reach them).
   * The ride goes back to the rider to re-match.
   */
  cancelTrip: (rideId: string, reason?: string) => Promise<void>;
  /**
   * Ask the backend which ride (if any) this driver is assigned to and adopt
   * it. Returns true when an active ride was found.
   */
  syncActiveRide: () => Promise<boolean>;
  /** Swipe away a resolved (expired/lost) bid card. */
  dismissBid: (rideId: string) => void;
  dismissMissedOffer: (rideId: string) => void;
  /** Rate the rider after a trip — feeds their rider rating. */
  rateRider: (rideId: string, riderId: string, rating: number) => Promise<void>;
  /** Open one of the queued requests. */
  selectOffer: (rideId: string) => void;
  /** Open an ended request to bid on it again (it is not put in the queue). */
  openLateRequest: (request: EndedRequest) => boolean;
  /** Close the open request without rejecting it — it stays in the queue. */
  closeOffer: () => void;
  /** `geo`: where the phone is (lib/arrival-check.ts); old servers ignore it. */
  arriveAtPickup: (rideId: string, geo?: ArrivalGeo) => Promise<void>;
  /** The face scan's answer from POST /drivers/face-check: passed or over, the session moves as the socket would. */
  faceScanResult: (rideId: string, answer: FaceScanAnswer) => void;
  /** `tripCode`: the 4 digits the rider gave, when the server asks for them. */
  // WAITING_PRICE off (Timi, 11 Dec 2026): startAnyway is no longer sent; the option stays for switching back.
  startTrip: (rideId: string, tripCode?: string, options?: { startAnyway?: boolean; geo?: ArrivalGeo }) => Promise<void>;
  /** The waiting price (Timi, 16 Nov 2026): accept the rider's price a minute, or counter with another. Throws with the server's words. `rideId`: a group ride's seat (default: the current ride). */
  answerWaiting: (action: 'offer' | 'accept', ngn: number, rideId?: string) => Promise<void>;
  /** Every seat is done but the server's "done" never came: finish the group ride on this phone. */
  finishGroupTrip: () => void;
  /** One rider's seat of a group ride (lib/driver-session.tsx): Arrived, Start with their code, Drop off, or Continue without them. */
  // WAITING_PRICE off (Timi, 11 Dec 2026): startAnyway is no longer sent; the option stays for switching back.
  groupSeat: (action: GroupSeatAction, seatRideId: string, tripCode?: string, options?: { startAnyway?: boolean; geo?: ArrivalGeo }) => Promise<void>;
  endTrip: (rideId: string) => Promise<void>;
  sendGps: (lat: number, lng: number) => void;
  sendChatMessage: (rideId: string, content: string) => Promise<void>;
  /** One Live call message (call:start, call:signal…) on this session's socket. */
  sendCallMessage: (type: string, payload: Record<string, unknown>) => Promise<void>;
  clearCompleted: () => void;
};

export type GroupSeatAction = 'arrive' | 'start' | 'drop' | 'skip';

type GatewayMessage = {
  type?: string;
  payload?: Record<string, unknown>;
};


/**
 * How long a ride the driver just finished (or cancelled) stays off-limits to
 * the active-ride sync. The gateway acks "end"/"cancel" immediately, but the
 * DB row is written by ride-service a moment later — a foreground sync in
 * that gap would happily re-adopt the trip the driver just closed.
 */
const recentlyEndedTtlMs = 5 * 60_000;

const defaultContext: DriverSessionContextValue = {
  isConfigured: false,
  connectionState: 'disconnected',
  session: defaultDriverSession,
  chatMessages: [],
  error: null,
  goOnline: async (_lat: number, _lng: number) => { throw new Error('Driver session unavailable.'); },
  goOffline: async () => { throw new Error('Driver session unavailable.'); },
  autoPausedUntil: null,
  acceptRide: async (_rideId: string, _counterOfferNgn?: number) => { throw new Error('Driver session unavailable.'); },
  bidOnSeat: async () => { throw new Error('Driver session unavailable.'); },
  selectOffer: (_rideId: string) => {},
  openLateRequest: () => false,
  closeOffer: () => {},
  rejectRide: async () => { throw new Error('Driver session unavailable.'); },
  cancelTrip: async () => { throw new Error('Driver session unavailable.'); },
  syncActiveRide: async () => false,
  dismissBid: () => undefined,
  dismissMissedOffer: () => undefined,
  rateRider: async () => { throw new Error('Driver session unavailable.'); },
  arriveAtPickup: async () => { throw new Error('Driver session unavailable.'); },
  faceScanResult: () => undefined,
  startTrip: async () => { throw new Error('Driver session unavailable.'); },
  answerWaiting: async () => { throw new Error('Driver session unavailable.'); },
  groupSeat: async () => { throw new Error('Driver session unavailable.'); },
  finishGroupTrip: () => undefined,
  endTrip: async () => { throw new Error('Driver session unavailable.'); },
  sendGps: () => undefined,
  sendChatMessage: async () => { throw new Error('Driver session unavailable.'); },
  sendCallMessage: async () => { throw new Error('Not connected.'); },
  clearCompleted: () => undefined,
};

const DriverSessionContext = createContext<DriverSessionContextValue>(defaultContext);

/** Where the phone last was (Always online on open): a fix up to 10 minutes old, else a quick one, else none. */
async function lastKnownSpot(): Promise<{ lat: number; lng: number } | null> {
  try {
    const granted = (await Location.getForegroundPermissionsAsync()).granted;
    if (!granted) return null;
    const fix = (await Location.getLastKnownPositionAsync({ maxAge: 10 * 60_000 }))
      ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
    return fix ? { lat: fix.coords.latitude, lng: fix.coords.longitude } : null;
  } catch {
    return null;
  }
}

export function DriverSessionProvider({ children }: { children: ReactNode }) {
  const { user, isReady, getAccessToken } = useAuth();
  /** For the popup reports (shown, ignored): the newest token getter, read when the report is sent. */
  const reportTokenRef = useRef(() => getAccessTokenWithRetry(getAccessToken));
  useEffect(() => {
    reportTokenRef.current = () => getAccessTokenWithRetry(getAccessToken);
  }, [getAccessToken]);
  const [autoPausedUntil, setAutoPausedUntil] = useState<string | null>(null);
  /** A Go Online tap is connecting: the reconnect's automatic re-send waits for the tap's own message. */
  const manualOnlineRef = useRef(false);
  // Owing Wheelers past the cash limit (lib/top-up-gate.ts): requests still come; a bid opens "Top up your wallet to
  // continue". Read from the wallet the phone already keeps live, so the popup is instant and nothing is sent.
  const { overview: walletOverview } = useWalletOverview();
  const owesPastLimitRef = useRef(false);
  owesPastLimitRef.current = driverOwed(walletOverview)?.paused === true;

  const [connectionState, setConnectionState] = useState<DriverConnectionState>('disconnected');
  const [session, setSession] = useState<DriverSessionState>(defaultDriverSession);
  const [error, setError] = useState<string | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);

  const socketRef = useRef<WebSocket | null>(null);
  const connectPromiseRef = useRef<Promise<WebSocket> | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Waits 1s, 2s, 4s ... up to 30s between attempts, each scattered at random.
  const backoffRef = useRef(createReconnectBackoff());
  const shouldMaintainConnectionRef = useRef(false);
  /** The driver pressed Go Online and has not pressed Go Offline since. */
  const wantsOnlineRef = useRef(false);
  const lastAlertRef = useRef<{ message: string; at: number }>({ message: '', at: 0 });
  const lastOnlineCoordsRef = useRef<{ lat: number; lng: number } | null>(null);
  const userRef = useRef(user);
  const sessionRef = useRef(session);
  const lastRouteChangeKeyRef = useRef<string | null>(null);
  const connectRef = useRef<(() => Promise<WebSocket>) | null>(null);
  // The message handler is made before the sync: it reaches it through this.
  const syncActiveRideRef = useRef<(() => Promise<boolean>) | null>(null);
  const recentlyEndedRef = useRef<Map<string, number>>(new Map());

  const markRideEnded = useCallback((rideId: string | undefined) => {
    if (!rideId) return;
    recentlyEndedRef.current.set(rideId, Date.now());
    // A trip ended: today's earnings, the history and the stats all changed.
    invalidateCached('earnings');
    invalidateCached('driver-history');
    invalidateCached('driver');
  }, []);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  // An update never restarts the app over a trip or a bid waiting on a rider (lib/ota-updates.ts).
  // A bid for later waits hours, so it does not hold an update back.
  useEffect(() => {
    setOtaBusyProbe('driver', () => {
      const now = sessionRef.current;
      if (now.currentRide) return true;
      return Object.values(now.pendingBids).some((bid) => !bid.outcome && !bid.offer.scheduled);
    });
    return () => setOtaBusyProbe('driver', null);
  }, []);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const handleGatewayMessage = useCallback(
    (message: GatewayMessage) => {
      const { type, payload } = message;
      if (!type || !payload) return;

      // Anything about a Live call goes to the call screen, and only there.
      if (isCallMessage(type, payload)) {
        emitCallEvent(type, payload);
        return;
      }

      // WAITING_PRICE off (Timi, 11 Dec 2026): WAITING_UNPAID is never sent now, so there is no "Yes, start" question.
      // // Waiting time the rider's wallet could not cover: the driver is asked (Yes, start / No). The meter stopped.
      // if (type === 'error' && payload.requestType === 'ride:start' && payload.code === 'WAITING_UNPAID') {
      //   const details = (payload.details && typeof payload.details === 'object' ? payload.details : {}) as Record<string, unknown>;
      //   const stoppedAt = getString(details.stoppedAt) ?? null;
      //   const stoppedAtMs = stoppedAt ? Date.parse(stoppedAt) : NaN;
      //   if (Number.isFinite(stoppedAtMs)) {
      //     setSession((prev) =>
      //       prev.currentRide?.waiting
      //         ? { ...prev, currentRide: { ...prev.currentRide, waiting: { ...prev.currentRide.waiting, stoppedAtMs } } }
      //         : prev,
      //     );
      //   }
      //   emitStartResult({
      //     kind: 'waiting',
      //     minutes: typeof details.minutes === 'number' ? details.minutes : 0,
      //     amountNgn: typeof details.amountNgn === 'number' ? details.amountNgn : 0,
      //     stoppedAt,
      //   });
      //   return;
      // }
      // The waiting price moved (the rider's offer, an agreement): the meter's new terms.
      if (type === 'ride:waiting') {
        const waiting = parseWaiting(payload.waiting);
        const waitingRideId = getString(payload.rideId);
        if (waiting && waitingRideId) {
          setSession((prev) => {
            const ride = prev.currentRide;
            if (!ride) return prev;
            if (ride.rideId === waitingRideId) return { ...prev, currentRide: { ...ride, waiting } };
            // A group ride: one rider's seat.
            if (ride.group && seatOf(ride.group, waitingRideId)) {
              return { ...prev, currentRide: { ...ride, group: updateSeat(ride.group, waitingRideId, { waiting }) } };
            }
            return prev;
          });
        }
        return;
      }
      // Continue without them was refused (still free minutes, they agreed a price): the server's words.
      if (type === 'group:skip:rejected') {
        Alert.alert('Not yet', getString(payload.message) ?? 'Wait for this rider a little longer.');
        return;
      }
      if (type === 'group:skip:accepted') return;
      // The trip code: a refusal goes to the keypad, not an alert over it.
      if (type === 'error' && payload.requestType === 'ride:start' && isTripCodeError(payload.code)) {
        emitStartResult({ kind: 'refused', code: payload.code as string, message: getString(payload.message) ?? 'Ask the rider for their trip code.' });
        return;
      }
      if (type === 'ride:start:accepted') {
        emitStartResult({ kind: 'started', rideId: getString(payload.rideId) });
      }
      // Support started the trip without the code: the Start button stops asking.
      if (type === 'trip:code:unlocked') {
        const unlockedRideId = getString(payload.rideId);
        if (unlockedRideId) {
          setSession((prev) =>
            prev.currentRide?.rideId === unlockedRideId
              ? { ...prev, currentRide: { ...prev.currentRide, tripCodeRequired: false } }
              : prev,
          );
          emitStartResult({ kind: 'unlocked', rideId: unlockedRideId });
        }
        return;
      }

      // Always online: an automatic online the server refused (the driver tapped Go Offline, or is paused), or the
      // server pausing them now. Offline here only: nothing is sent, so it is never recorded as their own tap.
      if ((type === 'error' && (payload.code === 'OFF_BY_DRIVER' || payload.code === 'PAUSED')) || type === 'driver:auto_paused') {
        shouldMaintainConnectionRef.current = false;
        wantsOnlineRef.current = false;
        lastOnlineCoordsRef.current = null;
        void stopDriverLivenessUpdates().catch(() => undefined);
        setSession((prev) => (prev.currentRide ? prev : defaultDriverSession));
        const until = getString(payload.pausedUntil);
        if (until) setAutoPausedUntil(until);
        else if (payload.code === 'PAUSED') {
          void getAccessTokenWithRetry(getAccessToken)
            .then((token) => (token ? fetchAutoOnline(token) : null))
            .then((state) => setAutoPausedUntil(state?.pausedUntil ?? null))
            .catch(() => undefined);
        }
        return;
      }

      if (type === 'error' && payload.code === 'KYC_REQUIRED') {
        // The server will not put an unapproved driver on shift: undo the
        // optimistic "online", stop the heartbeat, and go to verification.
        shouldMaintainConnectionRef.current = false;
        wantsOnlineRef.current = false;
        lastOnlineCoordsRef.current = null;
        void stopDriverLivenessUpdates().catch(() => undefined);
        setSession(defaultDriverSession);
        Alert.alert('Verification needed', getString(payload.message) ?? 'Finish your verification before you can drive.');
        emitKycRequired();
        return;
      }

      if (type === 'error' && payload.code === 'PAPERS_REQUIRED') {
        // The server will not put a driver on shift with papers missing or
        // expired: undo the optimistic "online" and point them at what to send.
        shouldMaintainConnectionRef.current = false;
        wantsOnlineRef.current = false;
        lastOnlineCoordsRef.current = null;
        void stopDriverLivenessUpdates().catch(() => undefined);
        setSession(defaultDriverSession);
        Alert.alert(
          'Your papers are needed',
          getString(payload.message) ?? 'Send your papers before you go online.',
          [
            { text: 'Not now', style: 'cancel' },
            { text: 'Open Your papers', onPress: () => router.push('/driver/docs' as never) },
          ],
        );
        return;
      }

      // The server refused a bid because the driver owes past the cash limit (this phone's copy of the wallet was
      // old): the same popup, and the wallet is fetched again so the next tap knows.
      if (type === 'error' && payload.code === DRIVER_OWES_CODE) {
        invalidateCached('wallet');
        showTopUp();
        const rejectedRideId = getString(payload.rideId);
        if (rejectedRideId) {
          setSession((prev) => reduceDriverSession(prev, 'ride:bid_withdrawn', { rideId: rejectedRideId, reason: 'rejected' }) ?? prev);
        }
        return;
      }

      if (type === 'error') {
        // Nothing on the driver screens rendered `error`, so a rejected bid
        // ("finish your current trip", "request no longer open", "above the
        // ₦500/km cap") was invisible and the bid card stayed optimistic.
        const message = getString(payload.message) ?? 'Driver session error.';
        setError(message);
        const now = Date.now();
        if (message !== lastAlertRef.current.message || now - lastAlertRef.current.at > 3_000) {
          lastAlertRef.current = { message, at: now };
          Alert.alert('Wheelers', message);
        }
        const rejectedRideId = getString(payload.rideId);
        if (rejectedRideId) {
          setSession((prev) => reduceDriverSession(prev, 'ride:bid_withdrawn', { rideId: rejectedRideId, reason: 'rejected' }) ?? prev);
        }
        return;
      }

      if (type === 'chat:message') {
        const messageId = getString(payload.messageId);
        const rideId = getString(payload.rideId);
        const senderId = getString(payload.senderId);
        const senderRole = getString(payload.senderRole) as 'RIDER' | 'DRIVER' | undefined;
        const content = getString(payload.content);
        const createdAt = getString(payload.createdAt);
        if (!messageId || !rideId || !senderId || !senderRole || !content) return;

        const msg: ChatMessage = {
          id: messageId,
          rideId,
          senderId,
          senderRole,
          content,
          kind: getString(payload.kind) === 'call' ? 'call' : 'text',
          createdAt: createdAt ?? new Date().toISOString(),
        };
        setChatMessages((prev) => {
          if (prev.some((m) => m.id === msg.id)) return prev;
          return [...prev, msg];
        });
        return;
      }

      // The trip ended: its chat closes on this screen at once.
      if (type === 'chat:closed') {
        markTripChatClosed(getString(payload.rideId));
        return;
      }

      if (type === 'wallet:live') {
        applyWalletLive(payload);
        return;
      }

      if (type === 'wallet:updated') {
        onWalletUpdated();
        return;
      }

      if (
        type === 'ride:cancelled' ||
        type === 'ride:face_check:failed' ||
        type === 'ride:cancel:accepted' ||
        type === 'ride:end:accepted' ||
        type === 'ride:completed'
      ) {
        markRideEnded(getString(payload.rideId) ?? sessionRef.current.currentRide?.rideId);
      }
      // A group ride: every seat done ends the trip; a seat moving brings the server's view of the whole trip.
      if (type === 'ride:group_done') {
        markRideEnded(getString(payload.tripId));
        if ((typeof payload.ridersDropped === 'number' ? payload.ridersDropped : 0) === 0) Alert.alert('Group ride over', 'Every rider left.');
      }
      if (type === 'ride:group_update') void syncActiveRideRef.current?.();

      // The rider changed the route: one chime per change, not on a redelivery.
      if (type === 'ride:route:updated' && sessionRef.current.currentRide) {
        const { chime, key } = nextRouteChime(
          lastRouteChangeKeyRef.current,
          payload,
          sessionRef.current.currentRide.rideId,
        );
        lastRouteChangeKeyRef.current = key;
        if (chime) void playBidAlertChime();
      }

      // The rider cancelled a request or bid still on screen: the card goes, a short notice says why.
      const cancelledNotice = riderCancelledNotice(sessionRef.current, type, payload);
      if (cancelledNotice) showDriverNotice(cancelledNotice);

      // Everything else is a session transition — see driver-session-reducer.
      // sessionRef can lag one render: with no trip in the ref the alert shows; if an old trip (even a completed one) is still in
      // the ref, this one cancel is silent.
      const sessionBeforeMessage = sessionRef.current;
      setSession((prev) => reduceDriverSession(prev, type, payload) ?? prev);

      // The face scan did not pass (or could not run): the ride went to another driver, in the server's words.
      if (type === 'ride:face_check:failed') {
        const said = getString(payload.reason) ?? 'The ride went to another driver.';
        setError(said);
        Alert.alert('Face check', said);
      }

      if (type === 'ride:cancelled') {
        // In words, never a code — nothing when the driver cancelled it themselves, nothing for a ride that is not this trip.
        const notice = cancelAlertFor(sessionBeforeMessage, { rideId: getString(payload.rideId), reason: getString(payload.reason), cancelledBy: getString(payload.cancelledBy) });
        if (notice) {
          setError(notice.body);
          Alert.alert(notice.title, notice.body);
        }
      }
    },
    [markRideEnded, getAccessToken],
  );

  const scheduleReconnect = useCallback(() => {
    if (!shouldMaintainConnectionRef.current || !userRef.current || reconnectTimerRef.current) {
      return;
    }
    reconnectTimerRef.current = setTimeout(() => {
      reconnectTimerRef.current = null;
      if (!shouldMaintainConnectionRef.current || !userRef.current) return;
      void connect().catch(() => undefined);
    }, backoffRef.current.nextDelayMs());
  }, []);

  const syncActiveRide = useCallback(async (): Promise<boolean> => {
    if (!isBackendConfigured() || !userRef.current) return false;
    let accessToken: string | null = null;
    try {
      accessToken = await getAccessTokenWithRetry(getAccessToken);
    } catch {
      return false;
    }
    if (!accessToken) return false;

    let ride: DriverActiveRide | null;
    try {
      ride = (await getDriverActiveRide({ accessToken })).ride;
    } catch (err) {
      console.warn('[driver-session] active ride sync failed', err instanceof Error ? err.message : String(err));
      return false;
    }

    if (!ride) return false;

    const endedAt = recentlyEndedRef.current.get(ride.rideId);
    if (endedAt !== undefined && Date.now() - endedAt < recentlyEndedTtlMs) {
      // We closed this trip moments ago; the backend just hasn't caught up.
      return false;
    }

    setSession((prev) => applyActiveRideSnapshot(prev, ride));

    // A trip needs the socket: GPS, arrive/start/end, the rider's messages.
    // After a cold start the driver hasn't pressed "Go Online", so nothing
    // else would open it — and nothing would reconnect it if it dropped.
    if (!shouldMaintainConnectionRef.current) {
      shouldMaintainConnectionRef.current = true;
      void connectRef.current?.().catch(() => undefined);
    }
    return true;
  }, [getAccessToken]);

  const backfillBids = useCallback(async (): Promise<void> => {
    if (!isBackendConfigured() || !userRef.current) return;
    try {
      const accessToken = await getAccessTokenWithRetry(getAccessToken);
      if (!accessToken) return;
      const { items } = await getDriverBids({ accessToken, limit: 10 });
      setSession((prev) => hydrateBidRecords(prev, items, Date.now()));
    } catch {
      // backfill is best-effort; the socket remains the source of truth
    }
  }, [getAccessToken]);

  const connect = useCallback(async (): Promise<WebSocket> => {
    if (!isBackendConfigured() || !isReady || !user) {
      throw new Error('Not configured or not signed in.');
    }

    const existingSocket = socketRef.current;
    if (existingSocket && existingSocket.readyState === WebSocket.OPEN) {
      return existingSocket;
    }

    if (connectPromiseRef.current) {
      return connectPromiseRef.current;
    }

    const wsBaseUrl = getBackendWebSocketUrl();
    if (!wsBaseUrl) {
      throw new Error('Wheelers is not available right now. Please try again later.');
    }

    setConnectionState('connecting');
    clearReconnectTimer();

    connectPromiseRef.current = (async () => {
      const accessToken = await getAccessTokenWithRetry(getAccessToken);
      if (!accessToken) {
        throw new Error('Could not get access token.');
      }

      const wsUrl = `${wsBaseUrl}?token=${encodeURIComponent(accessToken)}`;
      const socket = new WebSocket(wsUrl);

      return new Promise<WebSocket>((resolve, reject) => {
        const timeout = setTimeout(() => {
          socket.close();
          reject(new Error('WebSocket connection timed out.'));
        }, 10_000);

        socket.onopen = () => {
          clearTimeout(timeout);
          backoffRef.current.opened();
          socketRef.current = socket;
          connectPromiseRef.current = null;
          setConnectionState('connected');
          setError(null);
          // Back after a drop: the wallet once; after a long one the trips, earnings and history too.
          noteSocketOpened(Date.now(), () => {
            invalidateCached('earnings');
            invalidateCached('driver-history');
            invalidateCached('driver');
          });
          // A reconnect while the driver believes they're online must
          // re-announce — the backend re-sends any ride requests that opened
          // (or were missed) during the connection gap. Without this, a
          // network blip silently cost the driver every request in flight.
          const lastOnline = lastOnlineCoordsRef.current;
          if (shouldMaintainConnectionRef.current && lastOnline && wantsOnlineRef.current) {
            // Make sure the pocket heartbeat is running with current settings.
            // A no-op when it already is; after an app update it replaces a
            // task started with old options.
            void getAccessTokenWithRetry(getAccessToken)
              .then((token) => (token ? startDriverLivenessUpdates(token) : undefined))
              .catch(() => undefined);
            if (sessionRef.current.currentRide) {
              // Mid-trip: announcing "online" put this driver back in the
              // matching pool and flipped ON_RIDE to ONLINE. A position ping
              // keeps them alive without re-listing them.
              socket.send(JSON.stringify({
                type: 'driver:gps',
                payload: { rideId: sessionRef.current.currentRide.rideId, ...lastOnline, timestamp: new Date().toISOString() },
              }));
            } else if (!manualOnlineRef.current) {
              // Not a tap: a Go Offline tap or the 2 h pause made on the server refuses it (source 'auto').
              // Skipped while a Go Online tap is connecting: its own (manual) message follows, and an 'auto' one
              // sent first would be refused for the very Go Offline that tap is undoing.
              socket.send(JSON.stringify({ type: 'driver:online', payload: { ...lastOnline, groupTrips: true, faceChecks: true, source: 'auto' } }));
            }
          }
          // The gateway also re-sends ride:matched for an assigned ride on
          // connect; this REST check is the belt to that brace — it survives
          // an older gateway and a dropped first frame.
          void syncActiveRide();
          void backfillBids();
          resolve(socket);
        };

        socket.onmessage = (event) => {
          try {
            const parsed = JSON.parse(String(event.data)) as GatewayMessage;
            handleGatewayMessage(parsed);
          } catch {
            // ignore
          }
        };

        socket.onerror = () => {
          clearTimeout(timeout);
          if (connectPromiseRef.current && socketRef.current !== socket) {
            // A newer socket is already being opened; this is the old one.
            reject(new Error('WebSocket connection error.'));
            return;
          }
          connectPromiseRef.current = null;
          setConnectionState('disconnected');
          scheduleReconnect();
          reject(new Error('WebSocket connection error.'));
        };

        socket.onclose = () => {
          clearTimeout(timeout);
          noteSocketClosed();
          // Only the CURRENT socket's close means we are disconnected. A
          // timed-out socket closing after its replacement opened used to
          // null the live ref, stop GPS, and open a third, orphaned socket.
          if (socketRef.current !== null && socketRef.current !== socket) return;
          socketRef.current = null;
          connectPromiseRef.current = null;
          setConnectionState('disconnected');
          scheduleReconnect();
        };
      });
    })();

    try {
      return await connectPromiseRef.current;
    } catch (err) {
      connectPromiseRef.current = null;
      setConnectionState('disconnected');
      scheduleReconnect();
      throw err;
    }
  }, [backfillBids, clearReconnectTimer, getAccessToken, handleGatewayMessage, isReady, scheduleReconnect, syncActiveRide, user]);

  useEffect(() => {
    connectRef.current = connect;
    syncActiveRideRef.current = syncActiveRide;
  }, [connect, syncActiveRide]);

  const sendEnvelope = useCallback(
    async (type: string, payload: Record<string, unknown>): Promise<void> => {
      const socket = await connect();
      if (socket.readyState !== WebSocket.OPEN) {
        throw new Error('Driver session is not connected.');
      }
      socket.send(JSON.stringify({ type, payload }));
    },
    [connect],
  );

  // Trip voice recording: from the trip's start to its end, when the server, the driver's
  // switch, the microphone and this build all allow it (nothing happens otherwise).
  const recordingDeps = useMemo(
    () => ({ getAccessToken: () => getAccessTokenWithRetry(getAccessToken) }),
    [getAccessToken],
  );
  const tripRideId = session.status === 'active' ? session.currentRide?.rideId ?? null : null;
  useEffect(() => {
    if (tripRideId) void startTripRecording(tripRideId, recordingDeps).catch(() => false);
    else void stopTripRecording(recordingDeps).catch(() => undefined);
  }, [tripRideId, recordingDeps]);
  // Each minute: send what is waiting, and if the trip is on but not recording (no signal at its start), try again.
  useEffect(() => {
    if (!user) return;
    void drainRecordingUploads(recordingDeps).catch(() => 0);
    const timer = setInterval(() => {
      void drainRecordingUploads(recordingDeps).catch(() => 0);
      if (tripRideId && recordingRideId() !== tripRideId) void startTripRecording(tripRideId, recordingDeps).catch(() => false);
    }, 60_000);
    return () => clearInterval(timer);
  }, [user, recordingDeps, tripRideId]);

  const goOnline = useCallback(async (lat: number, lng: number, options?: { source?: 'auto' }) => {
    console.log('[driver-session] goOnline called with', { lat, lng, source: options?.source ?? 'manual' });
    if (blockedForKyc()) return;
    // Their own Go Online ends the pause on the server; the app forgets it too.
    const manual = options?.source !== 'auto';
    if (manual) {
      setAutoPausedUntil(null);
      manualOnlineRef.current = true;
      // The server takes this tap as the Yes to Always online (when it says so).
      noteGoOnlineTap();
    }
    shouldMaintainConnectionRef.current = true;
    wantsOnlineRef.current = true;
    lastOnlineCoordsRef.current = { lat, lng };
    // Kept on the phone: closing the app does not take them off shift.
    void rememberOnline(lat, lng);
    // Going online is the driver asking, not a retry: connect now, from the first step.
    backoffRef.current.reset();
    try {
      await connect();
      console.log('[driver-session] connected, sending driver:online');
      // groupTrips: this app drives group rides (its group screen, a code per rider): the server may send it one.
      // faceChecks: this app scans the driver's face before a ride (app/driver/face-check.tsx).
      try {
        await sendEnvelope('driver:online', { lat, lng, groupTrips: true, faceChecks: true, ...(manual ? {} : { source: 'auto' }) });
      } finally {
        if (manual) manualOnlineRef.current = false;
      }
      console.log('[driver-session] driver:online sent');
      // The pocket heartbeat: keeps this driver alive in matching when the
      // app backgrounds and the socket dies. Best-effort by design.
      // The rough off-shift updates stop first so the two never run together.
      void pauseStandbyUpdates()
        .then(() => getAccessTokenWithRetry(getAccessToken))
        .then((token) => (token ? startDriverLivenessUpdates(token) : undefined))
        .catch(() => undefined);
      setSession((prev) => ({ ...prev, status: prev.currentRide ? prev.status : 'online' }));
      setError(null);
    } catch (err) {
      // The tap's message never went: the retry's reconnect re-sends as usual.
      manualOnlineRef.current = false;
      console.log('[driver-session] connection failed, will retry', err instanceof Error ? err.message : String(err));
      scheduleReconnect();
    }
  }, [connect, sendEnvelope, scheduleReconnect, getAccessToken]);

  const goOffline = useCallback(async () => {
    const socket = socketRef.current;
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'driver:offline', payload: { reason: 'manual' } }));
    } else {
      // No socket: the server still learns it was their own tap (Always online leaves them offline).
      void getAccessTokenWithRetry(getAccessToken)
        .then((token) => (token ? postManualOffline(token) : undefined))
        .catch(() => undefined);
    }
    shouldMaintainConnectionRef.current = false;
    wantsOnlineRef.current = false;
    lastOnlineCoordsRef.current = null;
    // Off shift: hand over to "nearby ride alerts" — a no-op unless the driver
    // switched it on in Settings.
    void stopDriverLivenessUpdates()
      .then(() => getAccessTokenWithRetry(getAccessToken))
      .then((token) => (token ? resumeStandbyIfEnabled(token) : undefined))
      .catch(() => undefined);
    clearReconnectTimer();
    socketRef.current = null;
    if (socket) socket.close();
    connectPromiseRef.current = null;
    setConnectionState('disconnected');
    setSession(defaultDriverSession);
    setError(null);
    // Always online: the server pauses the tap for its hours, then brings them back. Home shows until when.
    const hours = alwaysOnNow() ? goOfflineHoursNow() : null;
    if (hours) setAutoPausedUntil(new Date(Date.now() + hours * 3600_000).toISOString());
  }, [clearReconnectTimer, getAccessToken]);

  const acceptRide = useCallback(
    async (rideId: string, counterOfferNgn?: number, origin?: { lat: number; lng: number }) => {
      // Bids come from the feed card as often as from the open request modal
      // now — resolve the offer from wherever it lives.
      if (blockedForKyc()) throw new Error('Finish your verification before you can bid.');
      // Taking the rider's price, naming their own, a counter, Bid again: all come through here.
      if (owesPastLimitRef.current) {
        showTopUp();
        throw new TopUpNeeded();
      }
      const { currentOffer, offers, pendingBids } = sessionRef.current;
      const offer =
        (currentOffer?.rideId === rideId ? currentOffer : undefined) ??
        offers.find((queued) => queued.rideId === rideId) ??
        // Re-bidding/accepting on a countered negotiation: the request lives
        // on the bid card by then, not in the queue.
        pendingBids[rideId]?.offer;
      if (!offer) {
        throw new Error('No matching ride offer to accept.');
      }

      const amountNgn = counterOfferNgn ?? offer.riderOfferNgn ?? offer.fareEstimateNgn;

      // No band on a bid — only a typo guard, ten times the rider's price, matching the server.
      const cap = bidCeilingNgn(offer.riderOfferNgn ?? offer.fareEstimateNgn);
      if (cap !== null && amountNgn > cap) {
        throw new Error(`That is more than ten times the rider's price — check the amount.`);
      }

      // Real ETA from live GPS (or the backend's match-time seed) — the
      // server recomputes from its own copy too, but never send the old
      // hardcoded 300 that told every rider "5 min away".
      const pickupKm = origin
        ? haversineKm(origin.lat, origin.lng, offer.pickup.lat, offer.pickup.lng)
        : offer.pickupDistanceKm;
      const etaSeconds =
        pickupKm !== undefined ? estimateEtaSeconds(pickupKm) : offer.pickupEtaSeconds ?? 300;

      await sendEnvelope('driver:accept', {
        rideId,
        riderId: offer.riderId,
        driverName: 'Driver',
        driverRating: 5.0,
        vehiclePlate: 'N/A',
        vehicleModel: 'N/A',
        etaSeconds,
        agreedFareNgn: amountNgn,
        ...(offer.late ? { late: true } : {}),
      });

      // Remember the bid past the offer card's 30s life — the rider has
      // minutes to answer, and ride:matched must survive that gap.
      setSession((prev) => recordBid(prev, offer, amountNgn));
    },
    [sendEnvelope],
  );

  /**
   * Bid on ONE seat of a group ride. Reuses the driver:accept envelope with
   * the member's own ride id — the backend routes it to that rider alone.
   */
  const bidOnSeat = useCallback(
    async (seat: GroupSeat, amountNgn?: number, origin?: { lat: number; lng: number }) => {
      // A seat of a group ride is a bid like any other: owing past the cash limit, top up first.
      if (owesPastLimitRef.current) {
        showTopUp();
        throw new TopUpNeeded();
      }
      const finalAmount = amountNgn ?? seat.offerNgn;
      const pickupKm = origin
        ? haversineKm(origin.lat, origin.lng, seat.pickup.lat, seat.pickup.lng)
        : undefined;
      const etaSeconds = pickupKm !== undefined ? estimateEtaSeconds(pickupKm) : 300;

      await sendEnvelope('driver:accept', {
        rideId: seat.rideId,
        riderId: seat.riderId,
        driverName: 'Driver',
        driverRating: 5.0,
        vehiclePlate: 'N/A',
        vehicleModel: 'N/A',
        etaSeconds,
        agreedFareNgn: finalAmount,
      });
    },
    [sendEnvelope],
  );

  const rejectRide = useCallback(
    async (rideId: string) => {
      await sendEnvelope('driver:reject', {
        rideId,
        riderId: sessionRef.current.currentOffer?.riderId ?? '',
        reason: 'manual_reject',
      });
    },
    [sendEnvelope],
  );

  const cancelTrip = useCallback(
    async (rideId: string, reason?: string) => {
      await sendEnvelope('ride:cancel', {
        rideId,
        ...(reason ? { reason } : {}),
      });
      // A group ride is cleared only by the server's yes (it refuses while a rider is in the car): never here.
      if (sessionRef.current.currentRide?.rideId === rideId && sessionRef.current.currentRide.group) return;
      // The ack (ride:cancel:accepted) clears the trip too; doing it here as
      // well means the screen moves on even if that frame is lost.
      markRideEnded(rideId);
      setSession((prev) => reduceDriverSession(prev, 'ride:cancel:accepted', { rideId }) ?? prev);
    },
    [markRideEnded, sendEnvelope],
  );

  // Every rider of the group ride is dropped or gone but the server's "done" never came (a lost message): the screen
  // finishes it here, with what the phone knows, and the next sync has nothing to bring back.
  const finishGroupTrip = useCallback(() => {
    const ride = sessionRef.current.currentRide;
    if (!ride?.group) return;
    const dropped = ride.group.seats.filter((s) => s.status === 'COMPLETED').length;
    markRideEnded(ride.rideId);
    setSession((prev) => reduceDriverSession(prev, 'ride:group_done', { tripId: ride.rideId, ridersDropped: dropped }) ?? prev);
  }, [markRideEnded]);

  const faceScanResult = useCallback((rideId: string, answer: FaceScanAnswer) => {
    // Shadow: the trip goes on whatever the answer; the scan is just done.
    const shadow = sessionRef.current.currentRide?.faceCheck?.mode === 'shadow';
    if (answer.status === 'passed' || shadow) {
      setSession((prev) => reduceDriverSession(prev, 'ride:face_check:passed', { rideId }) ?? prev);
    } else if (answer.status === 'failed' || answer.status === 'expired' || answer.status === 'error') {
      markRideEnded(rideId);
      setSession((prev) => reduceDriverSession(prev, 'ride:face_check:failed', { rideId }) ?? prev);
    } else if (answer.status === 'retry') {
      setSession((prev) => (prev.currentRide?.rideId === rideId && prev.currentRide.faceCheck
        ? { ...prev, currentRide: { ...prev.currentRide, faceCheck: { ...prev.currentRide.faceCheck, challenge: answer.challenge, triesLeft: answer.triesLeft } } }
        : prev));
    }
  }, [markRideEnded]);

  const arriveAtPickup = useCallback(
    async (rideId: string, geo?: ArrivalGeo) => {
      await sendEnvelope('ride:arrived', { rideId, ...geoPayload(geo) });
      // Only this ride: a trip that ended while the check ran must not be marked arrived.
      setSession((prev) => (prev.currentRide?.rideId === rideId ? { ...prev, status: 'arrived' } : prev));
    },
    [sendEnvelope],
  );

  const startTrip = useCallback(
    async (rideId: string, tripCode?: string, options?: { startAnyway?: boolean; geo?: ArrivalGeo }) => {
      const ride = sessionRef.current.currentRide;
      await sendEnvelope('ride:start', {
        rideId,
        riderId: ride?.riderId ?? '',
        lockedFareNgn: ride?.fareNgn ?? 0,
        ...(tripCode ? { tripCode } : {}),
        // WAITING_PRICE off (Timi, 11 Dec 2026): without canConfirmWaiting the server never stops Start for waiting.
        // // This app can ask the driver about waiting the rider's wallet could not cover (and "Yes, start").
        // canConfirmWaiting: true,
        // ...(options?.startAnyway ? { startAnyway: true } : {}),
        ...geoPayload(options?.geo),
      });
    },
    [sendEnvelope],
  );

  const endTrip = useCallback(
    async (rideId: string) => {
      const ride = sessionRef.current.currentRide;
      await sendEnvelope('ride:end', {
        rideId,
        riderId: ride?.riderId ?? '',
        fareNgn: ride?.fareNgn,
        endedBy: 'both_confirmed',
      });
    },
    [sendEnvelope],
  );

  const sendGps = useCallback(
    (lat: number, lng: number) => {
      const socket = socketRef.current;
      if (!socket || socket.readyState !== WebSocket.OPEN) return;
      // With a ride: full trip telemetry keyed by rideId. Without one: an
      // idle position ping so the backend's copy of where this driver is
      // doesn't stay frozen at wherever they went online — matching and the
      // pickup distances riders see depend on it.
      const ride = sessionRef.current.currentRide;
      lastOnlineCoordsRef.current = { lat, lng };
      socket.send(
        JSON.stringify({
          type: 'driver:gps',
          payload: ride
            ? { rideId: ride.rideId, lat, lng, timestamp: new Date().toISOString() }
            : { lat, lng, timestamp: new Date().toISOString() },
        }),
      );
    },
    [],
  );

  const sendChatMessage = useCallback(
    async (rideId: string, content: string) => {
      await sendEnvelope('chat:send', { rideId, content });
    },
    [sendEnvelope],
  );

  const sendCallMessage = useCallback(
    async (type: string, payload: Record<string, unknown>): Promise<void> => {
      await sendEnvelope(type, payload);
    },
    [sendEnvelope],
  );

  // Tapping must never delete. This used to prune expired offers on the way
  // in, so tapping a stale card removed it instead of opening it.
  const selectOffer = useCallback((rideId: string) => {
    setSession((prev) => selectOfferState(prev, rideId));
  }, []);

  const openLateRequest = useCallback((request: EndedRequest) => {
    const offer = lateRequest(request, Date.now());
    if (!offer) return false;
    setSession((prev) => ({ ...prev, currentOffer: offer }));
    return true;
  }, []);

  const closeOffer = useCallback(() => {
    setSession((prev) => ({ ...prev, currentOffer: null }));
  }, []);

  const dismissMissedOffer = useCallback((rideId: string) => {
    setSession((prev) => dismissMissedOfferState(prev, rideId));
  }, []);

  const dismissBid = useCallback((rideId: string) => {
    setSession((prev) => dismissBidState(prev, rideId));
  }, []);

  const rateRider = useCallback(
    async (rideId: string, riderId: string, rating: number) => {
      await sendEnvelope('feedback:submit', {
        rideId,
        revieweeId: riderId,
        rating,
        reviewerRole: 'DRIVER',
      });
    },
    [sendEnvelope],
  );

  const clearCompleted = useCallback(() => {
    markRideEnded(sessionRef.current.currentRide?.rideId);
    setSession((prev) => ({
      ...prev,
      status: 'online',
      offers: [],
      currentOffer: null,
      currentRide: null,
      pendingBids: {},
    }));
    setChatMessages([]);
    setError(null);
  }, [markRideEnded]);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    if (!isBackendConfigured() || !isReady || !user) {
      shouldMaintainConnectionRef.current = false;
      clearReconnectTimer();
      connectPromiseRef.current = null;
      setConnectionState('disconnected');
      const socket = socketRef.current;
      socketRef.current = null;
      if (socket) socket.close();
      return;
    }
  }, [clearReconnectTimer, isReady, user]);

  // The app was closed (swiped away) while the driver was online: put them
  // straight back online on launch, as they left it. The server re-sends what
  // is still open with each search's own clock, so nothing starts over.
  const onlineRestoredRef = useRef(false);
  useEffect(() => {
    if (!isBackendConfigured() || !isReady || !user || onlineRestoredRef.current) return;
    onlineRestoredRef.current = true;
    void (async () => {
      // Online when the app was closed (the last 12 h): back online at once, as before Always online existed;
      // the server's Always online state is read alongside, never in front of it.
      // Put online by the app, not a tap: say so, or the big button reads Go Offline and gets tapped from habit
      // (Timi, 1 Jan 2027: most shifts ended by a Go Offline tap within 2 minutes).
      const sayOnline = () => { if (wantsOnlineRef.current) showDriverNotice("You're online", 'good'); };
      const recent = await readOnlineIntent();
      if (recent && !wantsOnlineRef.current) {
        console.log('[driver-session] restoring online after the app was closed');
        void goOnline(recent.lat, recent.lng, { source: 'auto' }).then(sayOnline).catch(() => undefined);
      }
      // Always online (plan 2027-01-01, step 8): the server's state. Old server or no network: off.
      const token = await getAccessTokenWithRetry(getAccessToken).catch(() => null);
      const state = token ? await fetchAutoOnline(token) : OFF_STATE;
      if (token) noteAlwaysOn(state);
      if (token && gateShown(state)) void readPhone().then((phone) => postReadiness(token, phone)).catch(() => undefined);
      // Background wakes (Phase 2 build): armed while they said Yes, with this open's fresh token; off otherwise.
      // No answer from the server reads as off, so it is only disarmed on a real answer.
      if (token && state.enabled) void armWake(token);
      else if (token && state.mode !== 'off' && !state.enabled) void disarmWake();
      setAutoPausedUntil(pausedNow(state, Date.now()) ? state.pausedUntil : null);
      const always = shouldAutoOnline(state, Date.now());
      if (recent) return;
      // A driver who said Yes is not taken off by the 12 h limit on the remembered choice.
      const intent = always ? await readOnlineIntent(Date.now(), Number.POSITIVE_INFINITY) : null;
      if (wantsOnlineRef.current) return;
      if (intent) {
        console.log('[driver-session] restoring online after the app was closed');
        await goOnline(intent.lat, intent.lng, { source: 'auto' }).then(sayOnline).catch(() => undefined);
        return;
      }
      // Always online: an approved driver who said Yes goes online on open, no tap.
      if (!always || knownDriverKyc() !== 'APPROVED') return;
      const spot = await lastKnownSpot();
      if (!spot || wantsOnlineRef.current) return;
      console.log('[driver-session] Always online: going online on open');
      await goOnline(spot.lat, spot.lng, { source: 'auto' }).then(sayOnline).catch(() => undefined);
    })();
  }, [isReady, user, goOnline, getAccessToken]);

  // A background wake put the driver online while this app was alive behind another one: the session follows,
  // so opening it shows Online with requests coming (the server already has them online; a second online is harmless).
  useEffect(() => {
    return onWokeOnline((spot) => {
      if (wantsOnlineRef.current) return;
      void goOnline(spot.lat, spot.lng, { source: 'auto' }).catch(() => undefined);
    });
  }, [goOnline]);

  // A cold start mid-trip: the phone died, the app was killed, the driver
  // reinstalled. The backend still has them on a ride — pick it back up
  // without waiting for "Go Online".
  useEffect(() => {
    if (!isBackendConfigured() || !isReady || !user) return;
    void syncActiveRide();
  }, [isReady, user, syncActiveRide]);

  // A dropped ride:bid_timeout frame must not leave "waiting for rider" on
  // screen forever. One sweep, all the linger rules — stale offers stay
  // biddable through theirs; a second prune here used to delete them.
  useEffect(() => {
    const timer = setInterval(() => {
      setSession((prev) => pruneExpiredBids(prev, Date.now()));
    }, 15_000);
    return () => clearInterval(timer);
  }, []);

  // The market (requests, bids, missed cards) survives a JS reload: persist
  // on change, rehydrate once on mount. Live socket truth always wins.
  const marketHydratedRef = useRef(false);
  useEffect(() => {
    void (async () => {
      try {
        const raw = await AsyncStorage.getItem(MARKET_STORAGE_KEY);
        if (raw) {
          const snapshot = JSON.parse(raw) as unknown;
          setSession((prev) => rehydrateMarket(prev, snapshot, Date.now()));
        }
      } catch {
        // a bad snapshot is not worth a crash
      } finally {
        marketHydratedRef.current = true;
      }
    })();
  }, []);

  const marketOffers = session.offers;
  const marketBids = session.pendingBids;
  const marketMissed = session.missedOffers;
  useEffect(() => {
    if (!marketHydratedRef.current) return;
    AsyncStorage.setItem(
      MARKET_STORAGE_KEY,
      JSON.stringify({ offers: marketOffers, pendingBids: marketBids, missedOffers: marketMissed }),
    ).catch(() => {});
  }, [marketOffers, marketBids, marketMissed]);

  // A parked driver gets no GPS fixes (both platforms filter by distance),
  // so nothing refreshed lastSeenAt and the backend dropped them from
  // matching after 90 s, then rejected the rider's "pay" as "driver
  // unavailable". Re-send the last known position every 30 s while online.
  useEffect(() => {
    const timer = setInterval(() => {
      const coords = lastOnlineCoordsRef.current;
      if (!shouldMaintainConnectionRef.current || !coords) return;
      sendGps(coords.lat, coords.lng);
    }, 30_000);
    return () => clearInterval(timer);
  }, [sendGps]);

  // Rides for later near the driver (25 Dec 2026: in the normal feed, like Bolt): read while online with the app
  // open, every minute and on coming back to it. Quiet cards (mergeListedOffers); an older server has no list.
  const sessionOnline = session.status !== 'offline';
  useEffect(() => {
    if (!sessionOnline || !isBackendConfigured()) return;
    let stopped = false;
    const load = async () => {
      if (stopped || AppState.currentState !== 'active') return;
      const coords = lastOnlineCoordsRef.current;
      if (!coords || !userRef.current) return;
      try {
        const accessToken = await getAccessTokenWithRetry(getAccessToken);
        if (!accessToken || stopped) return;
        const { items } = await getDriverScheduledRequests({ accessToken, lat: coords.lat, lng: coords.lng });
        if (!stopped) setSession((prev) => mergeListedOffers(prev, Array.isArray(items) ? items : [], Date.now()));
      } catch {
        // No connection, or a server without the list: nothing listed.
      }
    };
    const first = setTimeout(() => void load(), 3_000);
    const timer = setInterval(() => void load(), 60_000);
    const subscription = AppState.addEventListener('change', (next: AppStateStatus) => {
      if (next === 'active') void load();
    });
    return () => {
      stopped = true;
      clearTimeout(first);
      clearInterval(timer);
      subscription.remove();
    };
  }, [sessionOnline, getAccessToken]);

  // Coming back from the background is exactly when a match was missed: the
  // socket is dead while the app is suspended, and the rider paid meanwhile.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next: AppStateStatus) => {
      if (next !== 'active') return;
      if (!shouldMaintainConnectionRef.current || !userRef.current) return;
      void syncActiveRide();
    });
    return () => subscription.remove();
  }, [syncActiveRide]);

  // Android, another app in front: a new request is shown over it (lib/ride-overlay.ts).
  // One card per request, the newest; it goes when the request does.
  const overlaidRef = useRef<{ rideId: string | null; seen: Set<string> }>({ rideId: null, seen: new Set() });
  useEffect(() => {
    const overlaid = overlaidRef.current;
    const waiting = session.offers.filter((offer) => !session.pendingBids[offer.rideId]);
    if (overlaid.rideId && !waiting.some((offer) => offer.rideId === overlaid.rideId)) {
      hideRideOverlay(overlaid.rideId);
      overlaid.rideId = null;
    }
    const fresh = waiting.filter((offer) => !overlaid.seen.has(offer.rideId));
    for (const offer of fresh) overlaid.seen.add(offer.rideId);
    for (const rideId of overlaid.seen) {
      if (!session.offers.some((offer) => offer.rideId === rideId)) overlaid.seen.delete(rideId);
    }
    if (AppState.currentState === 'active' || session.status === 'offline') return;
    const newest = fresh[fresh.length - 1];
    if (!newest) return;
    if (showRideOverlay(newest, ringDeadlineMs(newest) - Date.now())) reportRequestSeen(reportTokenRef.current, newest.rideId, 'popup_shown');
    pulseRideBubble();
    overlaid.rideId = newest.rideId;
  }, [session.offers, session.pendingBids, session.status]);

  // The Wheelers bubble (Android, lib/ride-overlay.ts): on the side of the screen while the
  // driver is online and in another app; gone inside Wheelers and when offline. Going online
  // again brings back a bubble that was dragged to the ✕.
  const bubbleOnline = session.status !== 'offline';
  const bubbleTrip = Boolean(session.currentRide);
  const bubbleWasOnlineRef = useRef(false);
  useEffect(() => {
    if (bubbleOnline && !bubbleWasOnlineRef.current) resetRideBubble();
    bubbleWasOnlineRef.current = bubbleOnline;
    let live = true;
    const place = async (state: AppStateStatus) => {
      if (!bubbleOnline || state === 'active') {
        hideRideBubble();
        return;
      }
      // Asked again after the wait: the driver may have come back to Wheelers meanwhile.
      if ((await rideBubbleWanted()) && live && AppState.currentState !== 'active') showRideBubble(bubbleTrip);
    };
    void place(AppState.currentState);
    const subscription = AppState.addEventListener('change', (next: AppStateStatus) => void place(next));
    return () => {
      live = false;
      subscription.remove();
    };
  }, [bubbleOnline, bubbleTrip]);
  useEffect(() => () => hideRideBubble(), []);

  // What the driver pressed on the card: Wheelers is in front by then.
  const handleOverlayChoice = useCallback(async () => {
    const choice = takeRideOverlayAction();
    if (!choice) return;
    // A card from a push (app closed): the request reaches the session a moment after the app opens. Not online,
    // or it never comes (taken, gone, an offline alert or nudge): Home, where Go online is.
    if (!sessionRef.current.offers.some((offer) => offer.rideId === choice.rideId)) {
      const until = Date.now() + 8_000;
      while (Date.now() < until && sessionRef.current.status !== 'offline' && !sessionRef.current.offers.some((offer) => offer.rideId === choice.rideId)) {
        await new Promise((done) => setTimeout(done, 400));
      }
      if (!sessionRef.current.offers.some((offer) => offer.rideId === choice.rideId)) {
        router.navigate('/driver/(tabs)/home' as never);
        return;
      }
    }
    const open = () => {
      selectOffer(choice.rideId);
      router.push('/driver/incoming-request' as never);
    };
    if (choice.action === 'open') {
      open();
      return;
    }
    try {
      await acceptRide(choice.rideId, undefined, lastOnlineCoordsRef.current ?? undefined);
      router.navigate('/driver/(tabs)/home' as never);
    } catch (failure) {
      if (sessionRef.current.offers.some((offer) => offer.rideId === choice.rideId)) open();
      Alert.alert('Not accepted', toUserMessage(failure, 'That request may have been taken. Check it and try again.'));
    }
  }, [acceptRide, selectOffer]);

  useEffect(() => {
    const stopListening = onRideOverlayAction((event) => {
      if (event.action === 'ignore') reportRequestSeen(reportTokenRef.current, event.rideId, 'popup_ignored');
      void handleOverlayChoice();
    });
    const subscription = AppState.addEventListener('change', (next: AppStateStatus) => {
      if (next !== 'active') return;
      // Back in the app: its own screens show the requests now.
      hideRideOverlay();
      overlaidRef.current.rideId = null;
      void handleOverlayChoice();
    });
    void handleOverlayChoice();
    return () => {
      stopListening();
      subscription.remove();
    };
  }, [handleOverlayChoice]);

  const answerWaiting = useCallback(async (action: 'offer' | 'accept', ngn: number, seatRideId?: string) => {
    const ride = sessionRef.current.currentRide;
    if (!ride) throw new Error('No trip.');
    const rideId = seatRideId ?? ride.rideId;
    const accessToken = await getAccessTokenWithRetry(getAccessToken);
    const waiting = await sendWaitingDeal(accessToken, rideId, action, ngn);
    if (!waiting) return;
    setSession((prev) => {
      const current = prev.currentRide;
      if (!current) return prev;
      if (current.rideId === rideId) return { ...prev, currentRide: { ...current, waiting } };
      if (current.group && seatOf(current.group, rideId)) return { ...prev, currentRide: { ...current, group: updateSeat(current.group, rideId, { waiting }) } };
      return prev;
    });
  }, [getAccessToken]);

  const groupSeat = useCallback(
    async (action: GroupSeatAction, seatRideId: string, tripCode?: string, options?: { startAnyway?: boolean; geo?: ArrivalGeo }) => {
      const group = sessionRef.current.currentRide?.group;
      const seat = group ? seatOf(group, seatRideId) : undefined;
      if (!seat) throw new Error('This rider is not on your trip.');
      if (action === 'arrive') {
        await sendEnvelope('ride:arrived', { rideId: seat.rideId, ...geoPayload(options?.geo) });
      } else if (action === 'start') {
        await sendEnvelope('ride:start', {
          rideId: seat.rideId,
          riderId: seat.riderId,
          lockedFareNgn: seat.seatPriceNgn,
          paymentMethod: 'WALLET',
          ...(tripCode ? { tripCode } : {}),
          // WAITING_PRICE off (Timi, 11 Dec 2026): see startTrip.
          // canConfirmWaiting: true,
          // ...(options?.startAnyway ? { startAnyway: true } : {}),
          ...geoPayload(options?.geo),
        });
      } else if (action === 'drop') {
        await sendEnvelope('ride:end', { rideId: seat.rideId, riderId: seat.riderId, fareNgn: seat.seatPriceNgn, endedBy: 'both_confirmed' });
      } else {
        await sendEnvelope('group:skip', { rideId: seat.rideId });
      }
    },
    [sendEnvelope],
  );

  const value = useMemo<DriverSessionContextValue>(
    () => ({
      isConfigured: isBackendConfigured(),
      connectionState,
      session,
      chatMessages,
      error,
      goOnline,
      goOffline,
      autoPausedUntil,
      acceptRide,
      bidOnSeat,
      rejectRide,
      cancelTrip,
      syncActiveRide,
      dismissBid,
      dismissMissedOffer,
      rateRider,
      selectOffer,
      openLateRequest,
      closeOffer,
      arriveAtPickup,
      faceScanResult,
      startTrip,
      answerWaiting,
      groupSeat,
      finishGroupTrip,
      endTrip,
      sendGps,
      sendChatMessage,
      sendCallMessage,
      clearCompleted,
    }),
    [
      connectionState,
      session,
      chatMessages,
      error,
      goOnline,
      goOffline,
      autoPausedUntil,
      acceptRide,
      bidOnSeat,
      rejectRide,
      cancelTrip,
      syncActiveRide,
      dismissBid,
      dismissMissedOffer,
      rateRider,
      selectOffer,
      openLateRequest,
      closeOffer,
      arriveAtPickup,
      faceScanResult,
      startTrip,
      answerWaiting,
      groupSeat,
      finishGroupTrip,
      endTrip,
      sendGps,
      sendChatMessage,
      sendCallMessage,
      clearCompleted,
    ],
  );

  return (
    <DriverSessionContext.Provider value={value}>
      {children}
    </DriverSessionContext.Provider>
  );
}

export function useDriverSession(): DriverSessionContextValue {
  return useContext(DriverSessionContext);
}

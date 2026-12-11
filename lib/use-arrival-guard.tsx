import { useIsFocused } from '@react-navigation/native';
import { createElement, useCallback, useEffect, useRef, useState, type ReactElement } from 'react';

import { ArrivalWarning } from '@/components/ArrivalWarning';
import { guardedCheck, runArrivalCheck, sendOnce, sendWithin, type SentRecord, type ArrivalChoice, type ArrivalGeo } from '@/lib/arrival-check';
import { readDriverArrivalFix } from '@/lib/location';

type Point = { lat: number; lng: number };

export type ArrivalCheckOptions = {
  /** Runs only when a check really starts (not on a second tap while one runs). */
  onBegin?: () => void;
  /** Still the same ride and status when it is time to send? Otherwise nothing is sent. */
  stillCurrent?: () => boolean;
  /**
   * What is being sent: action + ride (+ seat), e.g. `arrive:<rideId>`. A second check with the same key reuses a
   * send still pending (after the 15 s limit) or already done, so a late success plus a retap never sends twice.
   */
  key?: string;
};

/**
 * Before "I've arrived" / "Start trip" is sent: reads the phone's fix, and past the radius (or a fake fix) shows
 * the warning first (drawn in the screen). `check` resolves true when `send` ran, false on "Go to pickup" (nothing
 * sent), when a check is already running, or when the ride is no longer current; it throws when `send` fails.
 * `checking` is true from the start until sent or answered. If the screen unmounts or loses focus while the
 * warning is open, it answers "Go to pickup" (nothing sent), so "Checking…" never stays.
 */
export function useArrivalGuard(): {
  check: (pickup: Point | null | undefined, send: (geo?: ArrivalGeo) => Promise<void>, options?: ArrivalCheckOptions) => Promise<boolean>;
  checking: boolean;
  warningUp: boolean;
  warning: ReactElement;
} {
  const focused = useIsFocused();
  const [shown, setShown] = useState<{ metres: number; mocked: boolean } | null>(null);
  // Which button was tapped: it spins, both lock.
  const [answered, setAnswered] = useState<ArrivalChoice | null>(null);
  const [checking, setChecking] = useState(false);
  const busyRef = useRef(false);
  const sentRef = useRef<SentRecord | null>(null);
  const answerRef = useRef<((choice: ArrivalChoice) => void) | null>(null);

  const check = useCallback(
    (pickup: Point | null | undefined, send: (geo?: ArrivalGeo) => Promise<void>, options?: ArrivalCheckOptions) =>
      guardedCheck(busyRef, options?.onBegin, async () => {
        setChecking(true);
        try {
          return await runArrivalCheck({
            pickup,
            readFix: readDriverArrivalFix,
            // Gives up after 15 s (throws), so the card can never stay on "Sending…".
            send: (geo) => sendWithin(sendOnce(sentRef, options?.key, () => send(geo))),
            stillCurrent: options?.stillCurrent,
            ask: (metres, mocked) =>
              new Promise<ArrivalChoice>((resolve) => {
                answerRef.current = resolve;
                setAnswered(null);
                setShown({ metres, mocked });
              }),
          });
        } finally {
          answerRef.current = null;
          setShown(null);
          setAnswered(null);
          setChecking(false);
        }
      }),
    [],
  );

  const answer = useCallback((choice: ArrivalChoice) => {
    const resolve = answerRef.current;
    if (!resolve) return;
    answerRef.current = null; // the first tap only
    setAnswered(choice);
    resolve(choice);
  }, []);

  // Leaving the screen with the warning open is "Go to pickup".
  useEffect(() => {
    if (!focused) answerRef.current?.('go');
  }, [focused]);
  useEffect(() => () => answerRef.current?.('go'), []);

  const onGo = useCallback(() => answer('go'), [answer]);
  const onHere = useCallback(() => answer('here'), [answer]);
  const warning = createElement(ArrivalWarning, {
    distanceM: shown?.metres ?? null,
    mocked: shown?.mocked ?? false,
    answered,
    onGo,
    onHere,
  });
  return { check, checking, warningUp: shown !== null, warning };
}

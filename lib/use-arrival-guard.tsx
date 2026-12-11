import { createElement, useCallback, useRef, useState, type ReactElement } from 'react';

import { ArrivalWarning } from '@/components/ArrivalWarning';
import { runArrivalCheck, type ArrivalChoice, type ArrivalGeo } from '@/lib/arrival-check';
import { readDriverArrivalFix } from '@/lib/location';

type Point = { lat: number; lng: number };

/** If the modal's own "finished closing" never comes (Android has none), carry on after this. */
const CLOSE_FALLBACK_MS = 400;

/**
 * Before "I've arrived" / "Start trip" is sent: reads the phone's fix, and past the radius (or a fake fix) shows
 * the warning first. `check` resolves true when `send` ran, false on "Go to pickup" (nothing sent) or when a check
 * is already running, and throws when `send` fails. `onBegin` runs only when a check really starts.
 * `checking` is true from the start until it is sent or answered. `closed()` resolves once the warning modal has
 * finished closing (so another modal can open on iOS).
 */
export function useArrivalGuard(): {
  check: (pickup: Point | null | undefined, send: (geo?: ArrivalGeo) => Promise<void>, onBegin?: () => void) => Promise<boolean>;
  checking: boolean;
  closed: () => Promise<void>;
  warning: ReactElement;
} {
  const [shown, setShown] = useState<{ metres: number; mocked: boolean } | null>(null);
  const [locked, setLocked] = useState(false);
  const [checking, setChecking] = useState(false);
  const busyRef = useRef(false);
  const answerRef = useRef<((choice: ArrivalChoice) => void) | null>(null);
  const warnedRef = useRef(false);
  const dismissedRef = useRef<(() => void) | null>(null);

  const check = useCallback(async (pickup: Point | null | undefined, send: (geo?: ArrivalGeo) => Promise<void>, onBegin?: () => void) => {
    if (busyRef.current) return false;
    busyRef.current = true;
    warnedRef.current = false;
    setChecking(true);
    onBegin?.();
    try {
      return await runArrivalCheck({
        pickup,
        readFix: readDriverArrivalFix,
        send,
        ask: (metres, mocked) =>
          new Promise<ArrivalChoice>((resolve) => {
            answerRef.current = resolve;
            warnedRef.current = true;
            setLocked(false);
            setShown({ metres, mocked });
          }),
      });
    } finally {
      busyRef.current = false;
      answerRef.current = null;
      setShown(null);
      setLocked(false);
      setChecking(false);
    }
  }, []);

  const closed = useCallback(
    () =>
      new Promise<void>((resolve) => {
        if (!warnedRef.current) return resolve();
        warnedRef.current = false;
        const done = () => {
          dismissedRef.current = null;
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(done, CLOSE_FALLBACK_MS);
        dismissedRef.current = done;
      }),
    [],
  );

  const answer = useCallback((choice: ArrivalChoice) => {
    const resolve = answerRef.current;
    if (!resolve) return;
    answerRef.current = null; // the first tap only
    setLocked(true);
    resolve(choice);
  }, []);

  const warning = createElement(ArrivalWarning, {
    distanceM: shown?.metres ?? null,
    mocked: shown?.mocked ?? false,
    locked,
    onGo: () => answer('go'),
    onHere: () => answer('here'),
    onDismiss: () => dismissedRef.current?.(),
  });
  return { check, checking, closed, warning };
}

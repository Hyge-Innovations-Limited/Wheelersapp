import { createElement, useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { Platform } from 'react-native';

import { ArrivalWarning } from '@/components/ArrivalWarning';
import { guardedCheck, runArrivalCheck, waitForWarningClosed, type ArrivalChoice, type ArrivalGeo } from '@/lib/arrival-check';
import { readDriverArrivalFix } from '@/lib/location';

type Point = { lat: number; lng: number };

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
  // True once React has really set the warning hidden; the close timer counts from then.
  const hiddenRef = useRef(true);
  const whenHiddenRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    hiddenRef.current = shown === null;
    if (shown === null) {
      const start = whenHiddenRef.current;
      whenHiddenRef.current = null;
      start?.();
    }
  }, [shown]);

  const check = useCallback(async (pickup: Point | null | undefined, send: (geo?: ArrivalGeo) => Promise<void>, onBegin?: () => void) => {
    return guardedCheck(busyRef, onBegin, async () => {
    warnedRef.current = false;
    setChecking(true);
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
      answerRef.current = null;
      setShown(null);
      setLocked(false);
      setChecking(false);
    }
    });
  }, []);

  const closed = useCallback(() => {
    const warned = warnedRef.current;
    warnedRef.current = false;
    return waitForWarningClosed({
      warned,
      platform: Platform.OS,
      onDismiss: (done) => {
        dismissedRef.current = done;
      },
      whenHidden: (start) => {
        if (hiddenRef.current) start();
        else whenHiddenRef.current = start;
      },
    });
  }, []);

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

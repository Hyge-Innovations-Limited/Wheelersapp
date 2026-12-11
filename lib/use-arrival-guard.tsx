import { createElement, useCallback, useRef, useState, type ReactElement } from 'react';

import { ArrivalWarning } from '@/components/ArrivalWarning';
import { runArrivalCheck, type ArrivalChoice, type ArrivalGeo } from '@/lib/arrival-check';
import { readDriverArrivalFix } from '@/lib/location';

type Point = { lat: number; lng: number };

/**
 * Before "I've arrived" / "Start trip" is sent: reads the phone's fix, and past the radius (or a fake fix) shows
 * the warning first. `check` resolves true when `send` ran, false on "Go to pickup" (nothing sent), and throws
 * when `send` fails. A second tap while it is working does nothing.
 */
export function useArrivalGuard(): {
  check: (pickup: Point | null | undefined, send: (geo?: ArrivalGeo) => Promise<void>) => Promise<boolean>;
  warning: ReactElement;
} {
  const [distanceM, setDistanceM] = useState<number | null>(null);
  const [locked, setLocked] = useState(false);
  const busyRef = useRef(false);
  const answerRef = useRef<((choice: ArrivalChoice) => void) | null>(null);

  const check = useCallback(async (pickup: Point | null | undefined, send: (geo?: ArrivalGeo) => Promise<void>) => {
    if (busyRef.current) return false;
    busyRef.current = true;
    try {
      return await runArrivalCheck({
        pickup,
        readFix: readDriverArrivalFix,
        send,
        ask: (metres) =>
          new Promise<ArrivalChoice>((resolve) => {
            answerRef.current = resolve;
            setLocked(false);
            setDistanceM(metres);
          }),
      });
    } finally {
      busyRef.current = false;
      answerRef.current = null;
      setDistanceM(null);
      setLocked(false);
    }
  }, []);

  const answer = useCallback((choice: ArrivalChoice) => {
    const resolve = answerRef.current;
    if (!resolve) return;
    answerRef.current = null; // the first tap only
    setLocked(true);
    resolve(choice);
  }, []);

  const warning = createElement(ArrivalWarning, {
    distanceM,
    locked,
    onGo: () => answer('go'),
    onHere: () => answer('here'),
  });
  return { check, warning };
}

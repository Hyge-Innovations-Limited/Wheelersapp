/**
 * What a driver reads when a trip is cancelled. Never a machine reason
 * ("driver_cancelled", "rider_no_show") — a person's words, or nothing.
 */

/** Reasons the server sends as codes, in words. */
const REASON_WORDS: Record<string, string> = {
  rider_no_show: "The rider didn't show up.",
  driver_no_show: "The trip was cancelled because you didn't reach the pickup.",
  timeout: 'The trip timed out.',
  payment_failed: "The rider's payment didn't go through.",
};

/** A code looks like `snake_case` or `SHOUTING_CASE`; a rider's own words don't. */
function looksLikeCode(reason: string): boolean {
  return /^[a-z0-9]+(_[a-z0-9]+)+$/i.test(reason) || /^[A-Z0-9_]+$/.test(reason);
}

/**
 * The alert for a cancelled trip, or null when there should be none: the
 * driver cancelled it themselves, and they already know.
 */
export function driverCancelNotice(payload: { reason?: string; cancelledBy?: string }): { title: string; body: string } | null {
  if (payload.cancelledBy === 'driver' || payload.reason === 'driver_cancelled') return null;
  const reason = payload.reason?.trim();
  const said = reason
    ? REASON_WORDS[reason] ?? (looksLikeCode(reason) ? null : `They said: “${reason}”`)
    : null;
  if (payload.cancelledBy === 'system') {
    return { title: 'Trip cancelled', body: said ?? 'This trip was cancelled. You can keep taking other requests.' };
  }
  return {
    title: 'The rider cancelled',
    body: said ? `The rider cancelled this trip. ${said}` : 'The rider cancelled this trip. You can keep taking other requests.',
  };
}

/**
 * The alert for one ride:cancelled message, read against the session as it was BEFORE the message. While a trip is on screen,
 * only a cancel of that trip (or one with no rideId) or of a seat in its group gets the alert, so rider-written words never sit
 * over a live trip. With no trip on screen the alert shows as before.
 */
export function cancelAlertFor(
  before: { currentRide?: { rideId: string; group?: { seats: { rideId: string }[] } | null } | null },
  payload: { rideId?: string; reason?: string; cancelledBy?: string },
): { title: string; body: string } | null {
  const rideId = payload.rideId;
  const ride = before.currentRide;
  // Quiet only over a live trip, for a ride that is neither it nor one of its seats. With no trip on screen (e.g. a paid bid
  // card whose booking fell through) the alert shows as it always did.
  const otherRideOverTrip = !!ride && !!rideId && ride.rideId !== rideId && !ride.group?.seats.some((s) => s.rideId === rideId);
  return otherRideOverTrip ? null : driverCancelNotice(payload);
}

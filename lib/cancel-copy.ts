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

const REASON_MAX = 140;

/** A reason as one plain line a rider cannot dress up: no lone surrogates, no quote marks, no blank fillers, no control, format or bidi
 *  characters (a ZWJ only between emoji), at most 3 combining marks in a row, one space between words, at most 140 characters. */
function cleanReason(raw: string): string {
  const oneLine = raw
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    .replace(/[“”„‟″‶«»〝〞〟＂"❝❞〃ʺ״🙶🙷🙸]/gu, "'")
    .replace(/[\u115F\u1160\u3164\uFFA0\u2800]/gu, ' ')
    .replace(/(?<![\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F])\u200D|\u200D(?!\p{Extended_Pictographic})|(?!\u200D)[\p{Cc}\p{Cf}]/gu, (c) => (/\s/u.test(c) ? ' ' : ''))
    .replace(/(?![\u200D\p{M}\p{Extended_Pictographic}])[\p{Cn}\p{Default_Ignorable_Code_Point}]/gu, '')
    .replace(/(\p{M}{3})\p{M}+/gu, '$1')
    .replace(/(^|\s)\p{M}+/gu, '$1')
    .replace(/\s+/gu, ' ')
    .trim();
  const cps = Array.from(oneLine);
  if (cps.length <= REASON_MAX) return oneLine;
  // Cut between whole characters: never inside a mark, joiner, skin tone or flag.
  const continues = (cp: string | undefined) => !!cp && (cp === '\u200D' || cp === '\uFE0F' || /^[\p{M}\p{Emoji_Modifier}]$/u.test(cp));
  let n = REASON_MAX;
  while (n > 0 && (continues(cps[n]) || cps[n - 1] === '\u200D')) n -= 1;
  let flags = 0;
  while (n - 1 - flags >= 0 && /^[\u{1F1E6}-\u{1F1FF}]$/u.test(cps[n - 1 - flags])) flags += 1;
  if (flags % 2 === 1) n -= 1;
  // One character longer than the whole cap: nothing honest to show.
  if (n === 0) return '';
  return `${cps.slice(0, n).join('').trimEnd()}…`;
}

/**
 * The alert for a cancelled trip, or null when there should be none: the
 * driver cancelled it themselves, and they already know. The reason is the rider's
 * to write, so it never decides that: only cancelledBy 'driver', or a 'driver_cancelled'
 * code that is not from the rider, means the driver did it.
 */
export function driverCancelNotice(payload: { reason?: string; cancelledBy?: string }): { title: string; body: string } | null {
  if (payload.cancelledBy === 'driver' || (payload.reason === 'driver_cancelled' && payload.cancelledBy !== 'rider')) return null;
  const reason = payload.reason ? cleanReason(payload.reason) : '';
  // No rider client sends a reason code (riders send a listed sentence or their own words), so a rider's code is never put in
  // system words: it is read as text, and a code-looking text gets no "They said" line.
  const code = payload.cancelledBy !== 'rider' && reason && Object.prototype.hasOwnProperty.call(REASON_WORDS, reason) ? REASON_WORDS[reason] : null;
  const said = reason
    ? code ?? (looksLikeCode(reason) ? null : `They said: “${reason}”`)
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

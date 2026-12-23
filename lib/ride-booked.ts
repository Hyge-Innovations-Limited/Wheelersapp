/**
 * A ride for later booked ahead (23 Dec 2026): the server holds the driver for the pickup time and nothing is live
 * yet. The search screen hears it here and goes to the ride in Trips, Upcoming, with a short note.
 */
export type RideBooked = { rideId: string; scheduledFor?: string; driverName?: string };

type Listener = (booked: RideBooked) => void;
const listeners = new Set<Listener>();

export function noteRideBooked(payload: Record<string, unknown>): void {
  if (typeof payload.rideId !== 'string') return;
  const booked: RideBooked = {
    rideId: payload.rideId,
    ...(typeof payload.scheduledFor === 'string' ? { scheduledFor: payload.scheduledFor } : {}),
    ...(typeof payload.driverName === 'string' ? { driverName: payload.driverName } : {}),
  };
  for (const listener of [...listeners]) {
    try {
      listener(booked);
    } catch {
      // One screen's trouble is not another's.
    }
  }
}

export function onRideBooked(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

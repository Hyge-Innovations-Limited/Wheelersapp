import { ApiError, apiRequest } from '@/lib/api';
import { parseEnded, parseLate, type EndedRequest, type LateView } from '@/lib/late-bids';

/** A driver's ended requests; not on (or an older server): enabled false, and the Active tab is as it was. */
export async function getEndedRequests(accessToken: string, rideIds: string[]): Promise<{ enabled: boolean; items: EndedRequest[] }> {
  try {
    return parseEnded(await apiRequest('POST', '/drivers/ended-requests', { accessToken, body: { rideIds: rideIds.slice(0, 30) }, fallbackError: 'Could not load ended requests.' }));
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return { enabled: false, items: [] };
    throw error;
  }
}

/** The rider's latest ended search with a driver on it, or null. */
export async function getLateOffers(accessToken: string): Promise<LateView | null> {
  try {
    return parseLate(await apiRequest('GET', '/rides/late-offers', { accessToken, fallbackError: 'Could not load that.' }));
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export function reopenLate(accessToken: string, rideId: string): Promise<{ rideId: string; waitingFor: string[] }> {
  return apiRequest('POST', '/rides/late-offers/reopen', { accessToken, body: { rideId }, fallbackError: 'Could not open that. Try again.' });
}

export function closeLate(accessToken: string, rideId: string): Promise<{ closed: boolean }> {
  return apiRequest('POST', '/rides/late-offers/close', { accessToken, body: { rideId }, fallbackError: 'Could not close that. Try again.' });
}

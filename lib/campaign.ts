/**
 * Pure driver campaign helpers: popup safety gate and quest display strings.
 * No React Native imports, so the app's node tests can bundle this file.
 */
export const CAMPAIGN_POPUP_STORAGE_PREFIX = 'wheelers:campaign-popup-dismissed:';

export function campaignPopupStorageKey(slug: string): string {
  return `${CAMPAIGN_POPUP_STORAGE_PREFIX}${slug}`;
}

export interface PopupGateInput {
  /** The server says the campaign is active, in window and this driver has not dismissed it. */
  serverShouldShow: boolean;
  /** This device already dismissed it. */
  locallyDismissed: boolean;
  /** The app is in the foreground. */
  appActive: boolean;
  /** An active ride (or trip screen) is underway: never cover it. */
  hasActiveRide: boolean;
  /** A request or bid card is on the Home screen. */
  hasOffers: boolean;
  /** The home screen is the focused, visible route. */
  onHome: boolean;
}

/** Show the promo only on a safe Home screen: foreground, no ride, no request card, not dismissed. */
export function canShowCampaignPopup(input: PopupGateInput): boolean {
  return (
    input.serverShouldShow &&
    !input.locallyDismissed &&
    input.appActive &&
    !input.hasActiveRide &&
    !input.hasOffers &&
    input.onHome
  );
}

export function formatCampaignHours(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  if (hours <= 0) return `${minutes}m`;
  return `${hours}h ${minutes}m`;
}

/** "Sat, Dec 27" for a Lagos day key (YYYY-MM-DD). */
export function formatCampaignDay(day: string): string {
  const date = new Date(`${day}T12:00:00.000Z`);
  if (!Number.isFinite(date.getTime())) return day;
  return date.toLocaleDateString('en-NG', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatCampaignNaira(amount: number): string {
  return `₦${Math.round(amount).toLocaleString('en-NG')}`;
}

/** Progress percentage capped at 100, for the quest bar. */
export function questProgressPercent(daysQualified: number, requiredDays: number): number {
  if (requiredDays <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((daysQualified / requiredDays) * 100)));
}

/** Day status label used on the quest row. */
export type QuestDayState = 'qualified' | 'today' | 'missed' | 'upcoming';

export function questDayState(day: string, today: string, qualified: boolean): QuestDayState {
  if (qualified) return 'qualified';
  if (day === today) return 'today';
  if (day < today) return 'missed';
  return 'upcoming';
}

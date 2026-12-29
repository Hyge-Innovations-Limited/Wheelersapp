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

/** Away this long, coming back counts as opening the app again (an every-open popup shows again). */
export const CAMPAIGN_REOPEN_AFTER_MS = 5 * 60_000;

/** Back in the foreground after `awayMs` in the background: a new open? */
export function isNewAppOpen(awayMs: number | null): boolean {
  return awayMs !== null && awayMs >= CAMPAIGN_REOPEN_AFTER_MS;
}

/**
 * The quest whose popup to show: the first the server says to show and this phone has not put away. An every-open
 * quest is never put away for good; a once-only one is, by the stored dismissal.
 */
export function pickCampaignPopup<T extends { campaign: { slug: string }; popup: { shouldShow: boolean; everyOpen?: boolean } }>(
  quests: T[],
  locallyDismissed: (slug: string) => boolean,
): T | null {
  return quests.find((q) => q.popup.shouldShow && (q.popup.everyOpen || !locallyDismissed(q.campaign.slug))) ?? null;
}

/** The quest card's reward words: fee credit or wallet cash, and "any 7 of 14" when the window is longer. */
export function questRewardWords(input: {
  kind?: string;
  amountNgn: number;
  requiredDays: number;
  requiredHours: number;
  windowDays: number;
}): { label: string; rule: string; paid: (day: string | null) => string; processing: string; locked: string } {
  const amount = formatCampaignNaira(input.amountNgn);
  const anyDays = input.windowDays > input.requiredDays;
  const rule = anyDays
    ? `${input.requiredHours}h/day on any ${input.requiredDays} of ${input.windowDays} days`
    : `${input.requiredHours}h/day for ${input.requiredDays} days`;
  if (input.kind === 'FEE_CREDIT') {
    return {
      label: 'Your fee credit',
      rule,
      paid: (day) => `${amount} fee credit added${day ? ` on ${day}` : ''}. It pays your Wheelers fees.`,
      processing: `You qualified! Your ${amount} fee credit is on its way.`,
      locked: `Complete ${anyDays ? 'any ' : 'all '}${input.requiredDays} days to unlock your ${amount} fee credit. Online time counts while you are online and ready for rides.`,
    };
  }
  return {
    label: 'Your bonus',
    rule,
    paid: (day) => `${amount} was credited to your wallet${day ? ` on ${day}` : ''}.`,
    processing: `You qualified! Your ${amount} bonus is being credited to your wallet.`,
    locked: `Complete ${anyDays ? 'any' : 'all'} ${input.requiredDays} days to unlock your ${amount} bonus automatically. Online time is counted by Wheelers while you are online and ready for rides.`,
  };
}

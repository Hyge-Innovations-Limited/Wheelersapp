import AsyncStorage from '@react-native-async-storage/async-storage';
import { Href, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { CampaignPromoPopup } from '@/components/campaign-promo-popup';
import { getAccessTokenWithRetry } from '@/lib/access-token';
import { dismissCampaignPopup, getDriverQuests, type DriverQuest } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { canShowCampaignPopup, campaignPopupStorageKey, isNewAppOpen, pickCampaignPopup } from '@/lib/campaign';
import { useDriverSession } from '@/lib/driver-session';

/**
 * Watches the driver's active campaigns while Home is focused. Anything that
 * looks like a ride or request on screen keeps the promo away, and a dismissal
 * is stored on the device (instant) and on the server (every device).
 * An every-open quest (Timi, 29 Dec 2026: "anytime they open the app they see
 * the quest") is only put away until the next open: the app starting, or coming
 * back after 5 minutes or more away.
 */
export function CampaignPromoGate() {
  const router = useRouter();
  const { getAccessToken } = useAuth();
  const { session } = useDriverSession();
  const [quest, setQuest] = useState<DriverQuest | null>(null);
  const [focused, setFocused] = useState(false);
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const [dismissedSlug, setDismissedSlug] = useState<string | null>(null);
  const [localDismissed, setLocalDismissed] = useState(false);
  const [open, setOpen] = useState(false);
  const loadingRef = useRef(false);
  const awaySinceRef = useRef<number | null>(null);

  const hasActiveRide = Boolean(session.currentRide);
  const hasOffers = session.offers.length > 0 || Object.keys(session.pendingBids).length > 0;

  const load = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    try {
      const token = await getAccessTokenWithRetry(getAccessToken);
      if (!token) return;
      const { quests } = await getDriverQuests({ accessToken: token });
      const showable = quests.filter((item) => item.popup.shouldShow);
      const stored = new Set<string>();
      for (const item of showable) {
        if (item.popup.everyOpen) continue;
        const local = await AsyncStorage.getItem(campaignPopupStorageKey(item.campaign.slug)).catch(() => null);
        if (local) stored.add(item.campaign.slug);
      }
      // A once-only promo put away on this phone no longer hides the next quest.
      const candidate = pickCampaignPopup(showable, (slug) => stored.has(slug));
      if (!candidate) {
        setQuest(null);
        return;
      }
      setLocalDismissed(!candidate.popup.everyOpen && stored.has(candidate.campaign.slug));
      setQuest(candidate);
    } catch {
      // A promo must never show an error over the map; next focus tries again.
    } finally {
      loadingRef.current = false;
    }
  }, [getAccessToken]);

  // While Home is on screen (and again whenever the app returns to the
  // foreground): fetch the latest campaign state. A short beat lets the
  // session restore an active ride first, so a promo can never flash over it.
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      const timer = setTimeout(() => {
        if (AppState.currentState === 'active') void load();
      }, 900);
      return () => {
        clearTimeout(timer);
        setFocused(false);
      };
    }, [load]),
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      const active = state === 'active';
      setAppActive(active);
      if (!active) {
        if (awaySinceRef.current === null) awaySinceRef.current = Date.now();
        return;
      }
      const awayMs = awaySinceRef.current === null ? null : Date.now() - awaySinceRef.current;
      awaySinceRef.current = null;
      // Opened again: an every-open quest put away last time may show again (a once-only one stays put away).
      if (isNewAppOpen(awayMs)) setDismissedSlug(null);
      if (focused) void load();
    });
    return () => sub.remove();
  }, [focused, load]);

  // Finish a ride or clear offers: look again, this time on a safe screen.
  useEffect(() => {
    if (focused && appActive && !hasActiveRide && !hasOffers) void load();
  }, [focused, appActive, hasActiveRide, hasOffers, load]);

  const slug = quest?.campaign.slug ?? null;
  const shouldShow = Boolean(
    quest &&
      canShowCampaignPopup({
        serverShouldShow: quest.popup.shouldShow,
        locallyDismissed: localDismissed || dismissedSlug === slug,
        appActive,
        hasActiveRide,
        hasOffers,
        onHome: focused,
      }),
  );

  // Show only once per mount/load: opening the modal sets `open`; closing it
  // stores the slug so a re-render or refetch cannot pop it back up.
  useEffect(() => {
    if (shouldShow && !open && dismissedSlug !== slug) setOpen(true);
    // Anything that ends the safe screen (ride, request, leaving Home, background) closes it at once.
    if (!shouldShow && open) setOpen(false);
  }, [shouldShow, open, dismissedSlug, slug]);

  const persistDismiss = useCallback(async () => {
    if (!quest) return;
    const campaignSlug = quest.campaign.slug;
    setOpen(false);
    setDismissedSlug(campaignSlug);
    // Every-open: hidden until the next open only, so nothing is stored on the phone.
    if (!quest.popup.everyOpen) {
      setLocalDismissed(true);
      void AsyncStorage.setItem(campaignPopupStorageKey(campaignSlug), new Date().toISOString()).catch(() => {});
    }
    try {
      const token = await getAccessTokenWithRetry(getAccessToken);
      if (token) await dismissCampaignPopup({ accessToken: token, slug: campaignSlug });
    } catch {
      // Saved on the device already; the server catches up next time.
    }
  }, [getAccessToken, quest]);

  const onViewQuest = useCallback(() => {
    void persistDismiss();
    router.push('/driver/(tabs)/quests' as Href);
  }, [persistDismiss, router]);

  if (!quest) return null;
  return (
    <CampaignPromoPopup
      visible={open && shouldShow && !hasActiveRide}
      popup={quest.campaign.popup}
      onDismiss={() => void persistDismiss()}
      onViewQuest={onViewQuest}
    />
  );
}

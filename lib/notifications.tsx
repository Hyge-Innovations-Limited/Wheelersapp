import { reportDevice } from "@/lib/device-report";
import { useAuth } from "@/lib/auth";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { router, type Href } from "expo-router";
import { Alert, AppState, Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { isDriverApp } from "@/lib/app-variant";
import { isTripChatOpen, requestOpenTripChat } from "@/lib/trip-chat";
import { quietDriverNews } from "@/lib/driver-push-quiet";
import { focusDriverOffer, handleTapResponse } from "@/lib/push-routing";
import { requestCurrentCall } from "@/lib/live-call/events";
import { liveCallSupported } from "@/lib/live-call/native";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useCallback,
  type ReactNode,
} from "react";

import { getAccessTokenWithRetry } from "@/lib/access-token";
import { reportRequestSeen, requestPushRideId } from "@/lib/request-seen";
import {
  isBackendConfigured,
  listNotifications,
  markNotificationsRead,
  registerPushToken,
  type AppNotification,
} from "@/lib/api";

const NOTIFICATION_DISCLOSURE_DECLINED_KEY = "wheelers.notifications.disclosureDeclined";

/**
 * Play "Prominent Disclosure & Consent": every runtime permission prompt must
 * be immediately preceded by an in-app disclosure with an affirmative action.
 * The notification prompt used to fire cold on first mount.
 */
function showNotificationDisclosure(): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      "Turn on notifications?",
      isDriverApp
        ? "Wheelers Driver sends notifications to alert you about new ride requests, rider messages, and payments — so you never miss a job while the app is in the background."
        : "Wheelers sends notifications about your ride: driver found, driver arriving, trip updates, and payments.",
      // Apple (App Review 5.1.1(iv)): the screen before the permission prompt
      // must always lead to it — no "Not now"; the answer is given in Apple's
      // prompt. Android keeps the choice here.
      Platform.OS === "ios"
        ? [{ text: "Continue", onPress: () => resolve(true) }]
        : [
            { text: "Not now", style: "cancel", onPress: () => resolve(false) },
            { text: "Continue", onPress: () => resolve(true) },
          ],
      Platform.OS === "ios"
        ? { cancelable: false }
        : { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}


type NotificationsContextValue = {
  notifications: AppNotification[];
  unreadCount: number;
  permissionGranted: boolean;
  /** force: ask again after "Not now" (Android). disclosed: the caller's popup already said why; straight to the OS prompt. */
  requestNotificationAccess: (options?: { force?: boolean; disclosed?: boolean }) => Promise<void>;
  refreshNotifications: () => Promise<void>;
  markAllRead: () => Promise<void>;
};

const defaultValue: NotificationsContextValue = {
  notifications: [],
  unreadCount: 0,
  permissionGranted: false,
  requestNotificationAccess: async () => undefined,
  refreshNotifications: async () => undefined,
  markAllRead: async () => undefined,
};

const NotificationsContext = createContext<NotificationsContextValue>(defaultValue);

Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    // A message for the chat already on screen: it is right there, no banner.
    const data = notification.request.content.data as Record<string, unknown> | undefined;
    const quiet =
      (data?.type === "chat:message" && typeof data.rideId === "string" && isTripChatOpen(data.rideId)) ||
      // The app is open and can ring: the call screen is already up.
      (data?.type === "call:incoming" && liveCallSupported && AppState.currentState === "active") ||
      // Driver ride news with the app on screen: the screen already shows it.
      quietDriverNews(data?.type, isDriverApp, AppState.currentState);
    return {
      shouldPlaySound: !quiet,
      shouldSetBadge: false,
      shouldShowBanner: !quiet,
      shouldShowList: !quiet,
    };
  },
});

export function AppNotificationsProvider({ children }: { children: ReactNode }) {
  const { getAccessToken, isReady, user } = useAuth();
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [permissionGranted, setPermissionGranted] = useState(false);

  const registerDeviceToken = useCallback(
    async (accessToken: string): Promise<void> => {
      try {
        const projectId =
          Constants.expoConfig?.extra?.eas?.projectId ??
          Constants.easConfig?.projectId;
        const expoPushToken = (
          await Notifications.getExpoPushTokenAsync(
            projectId ? { projectId } : undefined,
          )
        ).data;

        await registerPushToken({
          accessToken,
          expoPushToken,
          platform: Platform.OS,
          deviceName: `${Platform.OS}-${String(Platform.Version)}`,
          appOwnership: Constants.appOwnership ?? undefined,
          enabled: true,
        });
      } catch {
        // Push token registration can fail on simulators or incomplete Expo setup.
      }
    },
    [],
  );

  const refreshNotifications = useCallback(async (): Promise<void> => {
    if (!isReady || !user || !isBackendConfigured()) {
      return;
    }

    const accessToken = await getAccessTokenWithRetry(getAccessToken);
    if (!accessToken) {
      return;
    }

    const response = await listNotifications({ accessToken, limit: 100 });
    setNotifications(response.items);
  }, [getAccessToken, isReady, user]);

  const markAllRead = useCallback(async (): Promise<void> => {
    if (!isReady || !user || !isBackendConfigured()) {
      return;
    }

    const accessToken = await getAccessTokenWithRetry(getAccessToken);
    if (!accessToken) {
      return;
    }

    await markNotificationsRead({ accessToken });
    setNotifications((previous) =>
      previous.map((item) => ({
        ...item,
        read: true,
      })),
    );
  }, [getAccessToken, isReady, user]);

  const requestNotificationAccess = useCallback(async (options?: { force?: boolean; disclosed?: boolean }): Promise<void> => {
    if (!isReady || !user || !isBackendConfigured()) {
      return;
    }

    try {
      const existingPermissions = await Notifications.getPermissionsAsync();
      let finalPermissions = existingPermissions;
      if (!existingPermissions.granted) {
        // iOS remembers the answer in its own prompt; "declined here" only exists on Android.
        const declined = Platform.OS === "ios" || options?.force || options?.disclosed ? null : await AsyncStorage.getItem(NOTIFICATION_DISCLOSURE_DECLINED_KEY);
        if (declined) {
          setPermissionGranted(false);
          return;
        }
        // Disclosure first, OS prompt only after an explicit "Continue".
        const accepted = existingPermissions.canAskAgain
          ? (options?.disclosed ? true : await showNotificationDisclosure())
          : false;
        if (!accepted) {
          if (existingPermissions.canAskAgain) {
            await AsyncStorage.setItem(NOTIFICATION_DISCLOSURE_DECLINED_KEY, "1");
          }
          setPermissionGranted(false);
          return;
        }
        finalPermissions = await Notifications.requestPermissionsAsync();
      }

      setPermissionGranted(finalPermissions.granted);

      const accessToken = await getAccessTokenWithRetry(getAccessToken);
      if (!accessToken) {
        return;
      }

      await refreshNotifications();

      if (!finalPermissions.granted) {
        return;
      }

      await registerDeviceToken(accessToken);
    } catch {
      setPermissionGranted(false);
    }
  }, [
    getAccessToken,
    isReady,
    refreshNotifications,
    registerDeviceToken,
    user,
  ]);

  useEffect(() => {
    if (!isReady || !user || !isBackendConfigured()) {
      setNotifications([]);
      setPermissionGranted(false);
      return;
    }

    let cancelled = false;
    const subscription = Notifications.addNotificationReceivedListener(() => {
      void refreshNotifications();
    });
    // Taps are routed in lib/push-routing (type -> screen). A failure there
    // must never reach the native event callback or stop registration below.
    const tapDeps = {
      isDriverApp,
      navigate: (href: string) => router.navigate(href as Href),
      requestOpenTripChat,
      requestCurrentCall,
      liveCallSupported,
      focusDriverOffer,
    };
    const handleTap = (response: Notifications.NotificationResponse, launch = false) => {
      // A driver opening a request push: the admin sees it reached him (lib/request-seen).
      if (isDriverApp) {
        const rideId = requestPushRideId(response?.notification?.request?.content?.data);
        if (rideId) reportRequestSeen(() => getAccessTokenWithRetry(getAccessToken), rideId, "push_opened");
      }
      try {
        handleTapResponse(response, tapDeps, { launch });
      } catch {
        // a routing failure leaves the driver where they were
      }
    };
    const tapSubscription = Notifications.addNotificationResponseReceivedListener((response) => handleTap(response));

    // A tap that launched the app from closed: read once, through the same
    // handler, and cleared so a later sign-in (maybe another account) cannot replay it.
    void (async () => {
      try {
        if (typeof Notifications.getLastNotificationResponseAsync !== "function") return;
        const launchTap = await Notifications.getLastNotificationResponseAsync();
        if (cancelled || !launchTap) return;
        handleTap(launchTap, true);
        if (typeof Notifications.clearLastNotificationResponse === "function") {
          Notifications.clearLastNotificationResponse();
        }
      } catch {
        // never blocks sign-in or token registration
      }
    })();

    void (async () => {
      try {
        const existingPermissions = await Notifications.getPermissionsAsync();
        if (!cancelled) {
          setPermissionGranted(existingPermissions.granted);
        }

        const accessToken = await getAccessTokenWithRetry(getAccessToken);
        if (!accessToken) {
          return;
        }

        await refreshNotifications();
        // Which phone they use, once per app run (their admin profile; lib/device-report.ts).
        void reportDevice(accessToken);

        if (!existingPermissions.granted) {
          return;
        }

        await registerDeviceToken(accessToken);
      } catch {
        if (!cancelled) {
          setPermissionGranted(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      subscription.remove();
      tapSubscription.remove();
    };
  }, [getAccessToken, isReady, refreshNotifications, registerDeviceToken, user]);

  const value = useMemo<NotificationsContextValue>(
    () => ({
      notifications,
      unreadCount: notifications.filter((item) => !item.read).length,
      permissionGranted,
      requestNotificationAccess,
      refreshNotifications,
      markAllRead,
    }),
    [
      markAllRead,
      notifications,
      permissionGranted,
      refreshNotifications,
      requestNotificationAccess,
    ],
  );

  return (
    <NotificationsContext.Provider value={value}>
      {children}
    </NotificationsContext.Provider>
  );
}

export function useAppNotifications(): NotificationsContextValue {
  return useContext(NotificationsContext);
}

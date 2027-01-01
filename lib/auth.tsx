import { termsNotChecked } from "@/lib/consent-sync";
import { clearTermsToAnswer } from "@/lib/rider-sign-in-state";
import { forgetAcceptedTerms } from "@/lib/terms-acceptance";
import { forgetPasskeyOffer } from "@/lib/passkeys";
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from "react";

import {
  clearStoredLocalAccessToken,
  getStoredLocalAccessToken,
  type AccessTokenGetter,
} from "@/lib/access-token";
import { logoutAccount } from "@/lib/api";
import { clearCachedQueries } from "@/lib/cache-store";
import { stopDriverLivenessUpdates } from "@/lib/background-location";
import { disarmWake } from "@/lib/background-wake";
import { disableStandby } from "@/lib/standby-location";
import { clearStoredAuthState } from "@/lib/auth-state";
import { forget as forgetWalletKeys } from "@/lib/own-wallet/vault";

interface AuthContextValue {
  /** Returns the locally stored access token, or null. */
  getAccessToken: AccessTokenGetter;
  /** True once the initial token check has completed. */
  isReady: boolean;
  /** Non-null when there is a stored access token (lightweight sentinel). */
  user: { authenticated: true } | null;
  /** Clears the local token and auth state. */
  logout: () => Promise<void>;
  /** Call after storing a new token to update auth state. */
  refreshAuthState: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: PropsWithChildren) {
  const [isReady, setIsReady] = useState(false);
  const [hasToken, setHasToken] = useState(false);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      const token = await getStoredLocalAccessToken();
      if (!cancelled) {
        setHasToken(Boolean(token));
        setIsReady(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const getAccessToken: AccessTokenGetter = useCallback(async () => {
    return getStoredLocalAccessToken();
  }, []);

  const refreshAuthState = useCallback(async () => {
    const token = await getStoredLocalAccessToken();
    setHasToken(Boolean(token));
  }, []);

  const logout = useCallback(async () => {
    // Location first: a signed-out phone must not keep reporting where it is.
    await Promise.all([stopDriverLivenessUpdates(), disableStandby(), disarmWake()]).catch(() => undefined);
    // A crypto wallet unlocked a moment ago is locked again (its words stay on the phone, behind Face ID).
    forgetWalletKeys();
    // Tell the backend to blacklist this token
    try {
      const token = await getStoredLocalAccessToken();
      if (token) {
        await logoutAccount({ accessToken: token });
      }
    } catch {
      // Still clear local state even if backend call fails
    }
    await clearStoredLocalAccessToken();
    await clearStoredAuthState();
    // Balances, account numbers, trips: nothing of theirs stays on the phone.
    await clearCachedQueries();
    // Nor their answer to the terms: the next person to sign in here is asked for their own.
    await forgetAcceptedTerms();
    await clearTermsToAnswer();
    await termsNotChecked();
    // And the next account here is offered a passkey of its own.
    await forgetPasskeyOffer();
    setHasToken(false);
  }, []);

  const user = useMemo(
    () => (hasToken ? { authenticated: true as const } : null),
    [hasToken],
  );

  const value = useMemo<AuthContextValue>(
    () => ({ getAccessToken, isReady, user, logout, refreshAuthState }),
    [getAccessToken, isReady, user, logout, refreshAuthState],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}

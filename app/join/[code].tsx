import { StatusBar } from "expo-status-bar";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef } from "react";
import { StyleSheet, View } from "react-native";

import { SplashArt } from "@/components/launch-splash";
import { useAuth } from "@/lib/auth";
import { readStoredAuthState } from "@/lib/auth-state";
import { hasLaunchArrived } from "@/lib/launch-splash";
import { inviteCodeOf, keepInviteCode } from "@/lib/referral-invite";
import { rememberPlace } from "@/lib/resume-place";

/**
 * wheelersdriver://join/CODE, from a friend's invite link (app.wheelersng.com/join/CODE).
 * The code is kept (added with nothing typed to the account made next, when no one is signed in), then the app goes on as it would have:
 *  - opened by the link: through the splash; a signed-in rider lands on Invite friends with it typed;
 *  - already open: a signed-in rider goes to Invite friends, anyone else back where they were.
 * A new install opens on the rider side; a phone left on the driver side gets driver sign-in, which offers riding.
 * It looks like the splash, so passing through shows nothing new.
 */
export default function JoinScreen() {
  const router = useRouter();
  const { code } = useLocalSearchParams<{ code?: string | string[] }>();
  const { getAccessToken } = useAuth();
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const warm = hasLaunchArrived();
    const invite = inviteCodeOf(Array.isArray(code) ? code[0] : code);

    void (async () => {
      const state = await readStoredAuthState().catch(() => null);
      const rider = state?.role === "RIDER";
      // No one signed in: it goes on the account they are about to make, with nothing typed.
      if (invite) await keepInviteCode(invite, { auto: !state });

      if (warm) {
        const token = rider ? await getAccessToken().catch(() => null) : null;
        if (rider && token) router.replace("/rider-referral");
        else if (router.canGoBack()) router.back();
        else router.replace("/splash");
        return;
      }
      // The splash opens this over home for a rider it signs in.
      if (rider && invite) await rememberPlace("/rider-referral", {}, "rider");
      router.replace("/splash");
    })().catch(() => router.replace("/splash"));
  }, [code, getAccessToken, router]);

  return (
    <View style={styles.root}>
      <StatusBar style="light" backgroundColor="#FF7700" />
      <SplashArt lineOpacity={1} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#FF7700" },
});

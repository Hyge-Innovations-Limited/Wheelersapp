import { useRouter } from "expo-router";

import { AuthEntryScreen } from "@/components/auth-entry";
import { offersBothSides, switchAppSide } from "@/lib/app-variant";
import { useDriverSignIn } from "@/hooks/use-driver-sign-in";
import { useSignedInRescue } from "@/hooks/use-signed-in-rescue";

export default function DriverAuthScreen() {
  const router = useRouter();
  const { loadingProvider, apple, google, emailSignUp, emailSignIn } = useDriverSignIn();
  useSignedInRescue(loadingProvider === null);

  return (
    <AuthEntryScreen
      label="DRIVER"
      tagline="Earn on your schedule"
      loadingProvider={loadingProvider}
      onApple={apple}
      onGoogle={google}
      onEmailSignUp={emailSignUp}
      onEmailSignIn={emailSignIn}
      onSwitchSide={
        offersBothSides
          ? () =>
              // To the rider's sign-in, where they type their number. Switching
              // restarts the app on the rider side and opens there; when it is
              // already on that side, it just goes there.
              void switchAppSide("rider", "/rider-phone").then((switched) => {
                if (!switched) router.replace("/rider-phone");
              })
          : undefined
      }
    />
  );
}

// Plugs our own place search (lib/our-places.ts) into the app: the server address and the rider's sign-in.
// Imported once by app/_layout.tsx; kept apart so lib/google-places.ts stays free of the app's API and sign-in code.
import { getAccessTokenWithRetry, getStoredLocalAccessToken } from "@/lib/access-token";
import { getApiBaseUrl } from "@/lib/api";
import { placeSearchBias } from "@/lib/google-places";
import { configureOurPlaces } from "@/lib/our-places";

configureOurPlaces({
  baseUrl: getApiBaseUrl,
  position: placeSearchBias,
  token: () => getAccessTokenWithRetry(getStoredLocalAccessToken, 1, 0),
  fetch: (input, init) => fetch(input, init),
});

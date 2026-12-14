import { router } from "expo-router";

/** The website copies, linked from the in-app reader for anyone who wants the page. */
export const TERMS_URL = "https://www.wheelersng.com/terms";
export const PRIVACY_URL = "https://www.wheelersng.com/privacy";
/** The two short referral terms pages (14 Dec 2026): the server sends the right one as termsUrl; these are the fallback. */
export const REFERRAL_TERMS_RIDERS_URL = "https://www.wheelersng.com/referrals/riders";
export const REFERRAL_TERMS_DRIVERS_URL = "https://www.wheelersng.com/referrals/drivers";

/** The credit OpenStreetMap's licence (ODbL) asks for wherever its map data is used: shown at the end of Legal. */
export const MAP_DATA_CREDIT = "Map data © OpenStreetMap contributors";
export const OSM_COPYRIGHT_URL = "https://www.openstreetmap.org/copyright";

/** Open the Terms of Service to read, inside the app. */
export const openTerms = () => router.push({ pathname: "/legal", params: { doc: "terms" } });

/** Open the privacy summary to read, inside the app. */
export const openPrivacy = () => router.push({ pathname: "/legal", params: { doc: "privacy" } });

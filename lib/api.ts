import Constants from "expo-constants";
import { targetAuthRole } from "@/lib/app-variant";
import type { TripDetails } from "@/lib/trip-details";
import type { RideOffer } from "@/lib/ride-offers";
import { fetchJsonWithin, NoAnswerError } from "@/lib/request-time-limit";
import type { KycPhotoIds, KycPhotoImages } from "@/lib/kyc-photos";

function getExpoDevServerHost(): string | null {
  const hostUri = Constants.expoConfig?.hostUri;
  if (typeof hostUri === "string" && hostUri.trim().length > 0) {
    return hostUri.split(":")[0] ?? null;
  }

  const debuggerHost = Constants.expoGoConfig?.debuggerHost;
  if (typeof debuggerHost === "string" && debuggerHost.trim().length > 0) {
    return debuggerHost.split(":")[0] ?? null;
  }

  return null;
}

function resolveApiBaseUrl(rawValue: string | undefined): string | null {
  const normalized = rawValue?.trim().replace(/\/+$/, "");
  if (!normalized) {
    return null;
  }

  try {
    const url = new URL(normalized);
    const isLoopbackHost =
      url.hostname === "127.0.0.1" ||
      url.hostname === "localhost" ||
      url.hostname === "::1";

    if (!isLoopbackHost) {
      return url.toString().replace(/\/+$/, "");
    }

    const expoHost = getExpoDevServerHost();
    if (!expoHost) {
      return url.toString().replace(/\/+$/, "");
    }

    url.hostname = expoHost;
    return url.toString().replace(/\/+$/, "");
  } catch {
    return normalized;
  }
}

const apiBaseUrl = resolveApiBaseUrl(process.env.EXPO_PUBLIC_API_BASE_URL);

/**
 * What a rider sees when the app cannot reach the backend.
 *
 * This used to recite the configured base URL and advise using a LAN IP rather
 * than 127.0.0.1 — genuinely useful to whoever is running the dev server, and
 * meaningless to everyone else. The diagnostics now go to the console, where
 * the person who needs them is actually looking.
 */
function buildConnectivityErrorMessage(): string {
  if (__DEV__) {
    const configuredUrl = process.env.EXPO_PUBLIC_API_BASE_URL?.trim();
    console.warn("[api] could not reach the backend", {
      configuredUrl: configuredUrl ?? "(unset)",
      resolvedUrl: apiBaseUrl ?? "(unresolved)",
      hint: "On a physical device use your LAN IP or Expo dev host, not 127.0.0.1/localhost.",
    });
  }

  return "You appear to be offline. Check your connection and try again.";
}

export type BackendRole = "RIDER" | "DRIVER" | "BOTH";

export interface BackendUser {
  id: string;
  username: string | null;
  email: string | null;
  role: BackendRole;
  name: string | null;
  phone: string | null;
}

interface UsernamePasswordAuthResponse {
  created?: boolean;
  accessToken: string;
  tokenType: "Bearer";
  user: BackendUser;
}

interface CurrentProfileResponse {
  user: BackendUser;
}

export interface ReferralSummaryResponse {
  /** The code this person created; null until they have. */
  code: string | null;
  availableCashbackNgn: number;
  frozenCashbackNgn: number;
  reservedCashbackNgn?: number;
  usedCashbackNgn: number;
  pendingReferrals: number;
  qualifiedReferrals: number;
  expiredNoRideReferrals: number;
  closedReferrals: number;
  /** Opens a chat with the Wheelers bot with the code already typed: what the QR code holds. Absent on older servers. */
  shareLink?: string | null;
  shareMessage?: string | null;
  /** app.wheelersng.com/join/CODE: opens the Wheelers app with the code, not WhatsApp. What the rider app shares. Absent on older servers. */
  appLink?: string | null;
  /** Someone else's code is already on this account (one per person). Absent on older servers. */
  hasAppliedCode?: boolean;
  /** Referral rewards (14 Dec 2026). All absent on older servers. */
  rewardsOn?: boolean;
  rewardNgn?: number;
  /** An approved driver: rewarded as a driver (cash for a driver, fee credit for a rider, monthLimit a month). */
  asDriver?: boolean;
  /** Ride credit left, and each part of it with when it ends (soonest first). */
  rideCreditNgn?: number;
  rideCredits?: ReferralRideCredit[];
  rideCreditEarnedNgn?: number;
  feeCreditNgn?: number;
  feeCreditEarnedNgn?: number;
  cashEarnedNgn?: number;
  /** Rewards counted this month (Lagos), of monthLimit. */
  monthCount?: number;
  monthLimit?: number;
  /** The short terms page for this person (drivers' or riders'). */
  termsUrl?: string;
}

export interface ReferralRideCredit {
  id?: string;
  amountNgn?: number;
  remainingNgn: number;
  endsAt: string;
  addedAt?: string;
}

export type ReferralRewardKind = "RIDE_CREDIT" | "DRIVER_CASH" | "FEE_CREDIT" | "OVER_LIMIT" | "NONE";

export interface ReferralCreditEvent {
  kind: "RIDE_CREDIT" | "FEE_CREDIT";
  event: "added" | "used" | "ended";
  amountNgn: number;
  at: string;
  friend: string | null;
  rideId: string | null;
}

export interface ApplyReferralCodeResponse {
  referral: {
    id: string;
    referrerId: string;
    status: string;
    appliedAt: string;
    expiresAt: string;
    closesAt: string;
  };
  unlockedCashback: {
    id: string;
    amountNgn: number;
  } | null;
}





export interface RideEstimateWaypoint {
  lat: number;
  lng: number;
  address: string;
}

export interface RideMapCoordinate {
  lat: number;
  lng: number;
}

export interface RideRouteBounds {
  northEast: RideMapCoordinate;
  southWest: RideMapCoordinate;
}

export interface RideRouteGeometry {
  coordinates: RideMapCoordinate[];
  bounds: RideRouteBounds;
}

export interface RideRouteSnapshot {
  pickup: RideEstimateWaypoint;
  destination: RideEstimateWaypoint;
  stops: RideEstimateWaypoint[];
  route: RideRouteGeometry;
}

export interface RideEstimateResponse {
  plannedDistanceKm: number;
  plannedDurationSeconds: number;
  fareEstimateNgn: number;
  /** The lowest offer the server takes on this trip (the fare at 90% of the recommended rate). */
  minOfferNgn?: number | null;
  /** Why the price is up right now ("Busy in this area", +₦1,200). Older servers leave it out. */
  priceReason?: { label: string; extraNgn: number } | null;
  pickup?: RideEstimateWaypoint;
  destination?: RideEstimateWaypoint;
  stops?: RideEstimateWaypoint[];
  route?: RideRouteGeometry;
  /** The server takes trip details (people, luggage, pet, a note): the box shows. Older or switched off: absent. */
  tripDetailsBox?: boolean;
}

const RIDE_ESTIMATE_CACHE_TTL_MS = 20 * 1000;
const rideEstimateCache = new Map<
  string,
  { value: RideEstimateResponse; cachedAt: number }
>();
const rideEstimateInflight = new Map<string, Promise<RideEstimateResponse>>();

function buildRideEstimateCacheKey(input: {
  pickup: RideEstimateWaypoint;
  destination: RideEstimateWaypoint;
  stops?: RideEstimateWaypoint[];
}): string {
  const serializeWaypoint = (waypoint: RideEstimateWaypoint): string =>
    [
      waypoint.lat.toFixed(6),
      waypoint.lng.toFixed(6),
      waypoint.address.trim().toLowerCase(),
    ].join("|");

  return JSON.stringify({
    pickup: serializeWaypoint(input.pickup),
    destination: serializeWaypoint(input.destination),
    stops: (input.stops ?? []).map(serializeWaypoint),
  });
}

export interface RiderHistoryRide {
  id: string;
  tripId?: string | null;
  status: "COMPLETED" | "CANCELLED";
  pickupAddress: string;
  destAddress: string;
  fareEstimateNgn: number | null;
  fareFinalNgn: number | null;
  distanceKm: number | null;
  durationSeconds: number | null;
  cancelReason: string | null;
  cancelStage: string | null;
  matchedAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
}

interface RiderHistoryResponse {
  items: RiderHistoryRide[];
  nextCursor: string | null;
}

export interface ScheduledRide {
  id: string;
  status: "SCHEDULED" | "DISPATCHING" | "DISPATCHED" | "CANCELLED" | "EXPIRED";
  scheduledFor: string;
  paymentMethod: "wallet_balance";
  pickupAddress: string;
  destAddress: string;
  plannedDistanceKm: number | null;
  plannedDurationSeconds: number | null;
  fareEstimateNgn: number | null;
  requestedRideId: string | null;
  createdAt: string;
  /** Its search began (newer servers, 23 Dec 2026): REQUESTED/MATCHING while searching, BOOKED once a driver is booked. */
  rideStatus?: string | null;
  /** The driver booked for it, while BOOKED. */
  booking?: ScheduledBooking;
  /** The rider's own price, when they set one (newer servers, 25 Dec 2026). */
  riderOfferNgn?: number | null;
  /** Still looking for a driver (newer servers, 25 Dec 2026): the price on offer, until when, and drivers' offers. */
  search?: ScheduledSearch;
}

export interface ScheduledSearch {
  /** The live ride the offers are on (what Accept and a new price are sent for). */
  rideId: string;
  riderOfferNgn: number | null;
  /** The lowest price the rider may move to. */
  minOfferNgn?: number | null;
  /** Drivers see it in their feed until then (15 min before pickup); after it, the last search runs. */
  listedUntil: string | null;
  offers: RideOffer[];
}

export interface ScheduledBooking {
  rideId: string;
  status: "BOOKED";
  scheduledFor: string;
  agreedFareNgn: number;
  driverName: string;
  vehicleModel: string;
  vehiclePlate: string;
}

/** A driver's ride booked for later (GET /drivers/me/rides/booked). */
export interface DriverBookedRide {
  rideId: string;
  scheduledFor: string;
  pickupAddress: string;
  destAddress: string;
  riderName?: string | null;
  agreedFareNgn: number;
  driverEarningsNgn?: number | null;
}

interface ScheduledRideListResponse {
  items: ScheduledRide[];
  nextCursor: string | null;
}

export interface AppNotification {
  id: string;
  title: string;
  body: string;
  category: string;
  referenceId: string | null;
  referenceType: string | null;
  read: boolean;
  createdAt: string;
}

export interface GroupRideFaceVerificationSummary {
  id: string;
  uploadStatus: "UPLOADING" | "STORED" | "FAILED";
  mimeType: string;
  sizeBytes: number | null;
  capturedAt: string | null;
  storedAt: string | null;
  failedAt: string | null;
  failureReason: string | null;
}

export type GroupRideGenderPreference = "any" | "women_only" | "men_only";

export interface GroupRideMatchRequest {
  id: string;
  userId: string;
  status:
    | "PENDING_FACE_UPLOAD"
    | "READY_FOR_MATCH"
    | "MATCHING"
    | "GROUPED"
    | "BOOKED"
    | "EXPIRED"
    | "CANCELLED";
  groupId: string | null;
  matchedRideIds: string[];
  pickup: RideEstimateWaypoint;
  destination: RideEstimateWaypoint;
  stops: RideEstimateWaypoint[];
  plannedDistanceKm: number | null;
  plannedDurationSeconds: number | null;
  fareEstimateNgn: number | null;
  genderPreference: GroupRideGenderPreference;
  paymentMethod: "wallet_balance";
  readyForMatchAt: string | null;
  matchingStartedAt: string | null;
  groupedAt: string | null;
  bookedAt: string | null;
  expiredAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  faceVerification: GroupRideFaceVerificationSummary | null;
  createdAt: string;
  updatedAt: string;
}

export interface GroupRideMatchedRider {
  rideId: string;
  userId: string;
  name: string | null;
  username: string | null;
  photoUrl: string | null;
  pickupAddress: string;
  destinationAddress: string;
  status: GroupRideMatchRequest["status"];
}

export interface GroupRideFaceUploadDescriptor {
  bucket: string;
  objectKey: string;
  uploadUrl: string;
  expiresInSeconds: number;
  mimeType: string;
}

export interface WalletOverviewResponse {
  walletId: string;
  balanceNgn: number;
  lockedNgn: number;
  updatedAt: string;
  /** Wheelers' fee on every withdrawal, taken from the amount. Absent on servers older than the fee. */
  withdrawalFeeNgn?: number;
  /** The least that can be withdrawn, fee included. */
  minWithdrawalNgn?: number;
  /** Where the last withdrawal went: the account a new one goes to unless changed. Older servers leave it out. */
  payoutAccount?: SavedPayoutAccount | null;
  /** Pay with cash (18 Nov 2026): riders may pick Cash at accept. Older servers leave it out (no Cash shown). */
  cashRides?: boolean;
  /** A driver: what they owe Wheelers from cash trips (the balance below zero). */
  owedNgn?: number;
  /** Owing up to this is fine. */
  owedLimitNgn?: number;
  /** Owes past the limit: no new requests until they deposit depositToDriveNgn. */
  driverPaused?: boolean;
  /** What to send to be back at ₦0, deposit fee included. */
  depositToDriveNgn?: number;
  /** Referral rewards (14 Dec 2026), absent on older servers. Spendable is balanceNgn (it can be withdrawn). */
  spendableNgn?: number;
  /** Ride credit (riders): for wallet rides, can't be withdrawn; each part ends on its date. */
  rideCreditNgn?: number;
  rideCredits?: ReferralRideCredit[];
  rideCreditEndsAt?: string | null;
  /** Fee credit (drivers): pays Wheelers' fees first, can't be withdrawn, never ends. */
  feeCreditNgn?: number;
}

export interface SavedPayoutAccount {
  networkId: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
  lastUsedAt: string;
}

export interface WalletTransaction {
  id: string;
  type: string;
  direction: "CREDIT" | "DEBIT";
  amountNgn: number;
  balanceAfterNgn: number;
  referenceId: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export interface WalletTransactionsResponse {
  items: WalletTransaction[];
  nextCursor: string | null;
}

export interface WalletWithdrawal {
  id: string;
  status: string;
  /** What left the wallet. */
  amountNgn: number;
  /** Wheelers' withdrawal fee, and what the bank receives. */
  feeNgn?: number;
  payoutNgn?: number;
  bankAccount: {
    accountNumber: string;
    accountName: string | null;
    networkId: string;
  };
  providerReference: string | null;
  failureReason: string | null;
  createdAt: string;
  updatedAt: string;
  settledAt: string | null;
  failedAt: string | null;
}

export interface CreateWalletWithdrawalResponse {
  withdrawal: WalletWithdrawal | null;
}

export interface WithdrawalBankNetwork {
  id: string;
  uuid?: string;
  name: string;
  code: string | null;
  country: string | null;
  accountNumberType: string | null;
  type: string | null;
}

export interface WithdrawalBankNetworksResponse {
  country: string;
  items: WithdrawalBankNetwork[];
}

export interface VerifyWithdrawalBankAccountResponse {
  bankAccount: {
    accountNumber: string;
    accountName: string | null;
    bankName: string | null;
    networkId: string;
  };
  verificationSessionId: string | null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function parseRideEstimateWaypoint(value: unknown): RideEstimateWaypoint | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const record = value as Record<string, unknown>;
  if (
    !isFiniteNumber(record.lat) ||
    !isFiniteNumber(record.lng) ||
    typeof record.address !== "string" ||
    record.address.trim().length === 0
  ) {
    return null;
  }

  return {
    lat: record.lat,
    lng: record.lng,
    address: record.address,
  };
}

export function parseRideRouteGeometry(value: unknown): RideRouteGeometry | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const record = value as Record<string, unknown>;
  const coordinatesValue = record.coordinates;
  if (!Array.isArray(coordinatesValue) || coordinatesValue.length < 2) {
    return null;
  }

  const coordinates = coordinatesValue
    .map((coordinate) => {
      if (!coordinate || typeof coordinate !== "object") {
        return null;
      }

      const parsed = coordinate as Record<string, unknown>;
      if (!isFiniteNumber(parsed.lat) || !isFiniteNumber(parsed.lng)) {
        return null;
      }

      return {
        lat: parsed.lat,
        lng: parsed.lng,
      };
    })
    .filter((coordinate): coordinate is RideMapCoordinate => coordinate != null);

  if (coordinates.length < 2) {
    return null;
  }

  const boundsValue = record.bounds;
  if (!boundsValue || typeof boundsValue !== "object") {
    return null;
  }

  const bounds = boundsValue as Record<string, unknown>;
  const northEast = bounds.northEast as Record<string, unknown> | undefined;
  const southWest = bounds.southWest as Record<string, unknown> | undefined;

  if (
    !northEast ||
    !southWest ||
    !isFiniteNumber(northEast.lat) ||
    !isFiniteNumber(northEast.lng) ||
    !isFiniteNumber(southWest.lat) ||
    !isFiniteNumber(southWest.lng)
  ) {
    return null;
  }

  return {
    coordinates,
    bounds: {
      northEast: {
        lat: northEast.lat,
        lng: northEast.lng,
      },
      southWest: {
        lat: southWest.lat,
        lng: southWest.lng,
      },
    },
  };
}

export function parseRideRouteSnapshot(value: unknown): RideRouteSnapshot | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const record = value as Record<string, unknown>;
  const pickup = parseRideEstimateWaypoint(record.pickup);
  const destination = parseRideEstimateWaypoint(record.destination);
  const route = parseRideRouteGeometry(record.route);
  const stopsValue = record.stops;

  if (!pickup || !destination || !route || !Array.isArray(stopsValue)) {
    return null;
  }

  const stops = stopsValue
    .map((stop) => parseRideEstimateWaypoint(stop))
    .filter((stop): stop is RideEstimateWaypoint => stop != null);

  if (stops.length !== stopsValue.length) {
    return null;
  }

  return {
    pickup,
    destination,
    stops,
    route,
  };
}

export function isBackendConfigured(): boolean {
  return Boolean(apiBaseUrl);
}

export function getApiBaseUrl(): string | null {
  return apiBaseUrl ?? null;
}

export function getBackendWebSocketUrl(): string | null {
  if (!apiBaseUrl) {
    return null;
  }

  const url = new URL(apiBaseUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = "/ws";
  url.search = "";
  url.hash = "";
  return url.toString();
}

function getErrorMessage(payload: unknown, fallback: string): string {
  if (
    payload &&
    typeof payload === "object" &&
    "error" in payload &&
    typeof payload.error === "string"
  ) {
    return payload.error;
  }

  return fallback;
}

/**
 * The generic request, for feature modules that live outside this file.
 *
 * `lib/api.ts` is already long enough; interstate travel and safety alerts keep
 * their own bindings and reach the network through here, so there is still one
 * place that knows about base URLs, auth headers, and error shapes.
 */
export async function apiRequest<TResponse>(
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  options: {
    accessToken?: string;
    body?: unknown;
    idempotencyKey?: string;
    fallbackError: string;
  },
): Promise<TResponse> {
  return requestJson<TResponse>(method, path, options);
}

async function requestJson<TResponse>(
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  options: {
    accessToken?: string;
    body?: unknown;
    idempotencyKey?: string;
    fallbackError: string;
    /** A POST that only reads (the price of a trip): the read time limit and one more go, like a GET. */
    read?: boolean;
  },
): Promise<TResponse> {
  if (!apiBaseUrl) {
    if (__DEV__) {
      console.warn("[api] EXPO_PUBLIC_API_BASE_URL is not set — every request will fail.");
    }
    throw new Error("Wheelers is not available right now. Please try again later.");
  }

  const headers: Record<string, string> = {};

  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
  }

  if (options.accessToken) {
    headers.authorization = `Bearer ${options.accessToken}`;
  }

  if (options.idempotencyKey) {
    headers["idempotency-key"] = options.idempotencyKey;
  }

  // A time limit on every request (lib/request-time-limit.ts): on a weak network the screen no longer loads for ever.
  const { response, payload } = await fetchJsonWithin(
    fetch,
    `${apiBaseUrl}${path}`,
    {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    },
    { read: method === "GET" || options.read === true },
  ).catch((error) => {
    throw new Error(
      error instanceof NoAnswerError
        ? error.message
        : error instanceof Error && error.message !== "Network request failed"
          ? error.message
          : buildConnectivityErrorMessage(),
    );
  });

  if (!response.ok) {
    const code =
      payload && typeof payload === "object" && "code" in payload && typeof payload.code === "string"
        ? payload.code
        : undefined;
    throw new ApiError(
      getErrorMessage(payload, options.fallbackError ?? "Request failed."),
      response.status,
      code,
    );
  }

  return (payload ?? {}) as TResponse;
}

/**
 * Error thrown for non-2xx API responses. Carries the HTTP status and the
 * backend's machine-readable `code` so callers can branch on the failure
 * (e.g. 404 VIRTUAL_ACCOUNT_NOT_FOUND → offer to provision) instead of
 * string-matching the message.
 */
export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

async function postJson<TResponse>(
  path: string,
  body: unknown,
  options?: { accessToken?: string; idempotencyKey?: string; fallbackError: string; read?: boolean },
): Promise<TResponse> {
  return requestJson<TResponse>("POST", path, {
    accessToken: options?.accessToken,
    idempotencyKey: options?.idempotencyKey,
    body,
    fallbackError: options?.fallbackError ?? "Request failed.",
    read: options?.read,
  });
}

/** The phone this person uses (lib/device-report.ts): collected for their admin profile. The server answers 204. */
export async function reportDevice(accessToken: string, report: Record<string, unknown>): Promise<void> {
  if (!apiBaseUrl) return;
  await fetchJsonWithin(fetch, `${apiBaseUrl.replace(/\/+$/, "")}/device/app`, {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
    body: JSON.stringify(report),
  }, { read: false });
}

async function getJson<TResponse>(
  path: string,
  options?: { accessToken?: string; fallbackError: string },
): Promise<TResponse> {
  return requestJson<TResponse>("GET", path, {
    accessToken: options?.accessToken,
    fallbackError: options?.fallbackError ?? "Request failed.",
  });
}

/** A new iPhone install: the invite code tapped from this phone's address in the last hour, once, or null. No sign-in. */
export async function fetchInviteMatch(): Promise<{ code: string | null }> {
  return getJson<{ code: string | null }>("/referrals/invite-match?os=ios", { fallbackError: "No invite." });
}

/** Events in Lagos: the server's one list (lib/events.ts reads it). No sign-in needed. */
export async function fetchEvents(): Promise<unknown> {
  return getJson<unknown>("/events", { fallbackError: "Could not load events." });
}

/** The two taps on an event that are counted, so an organiser can be told what their listing did. */
export type EventTap = "get_ticket" | "book_ride";

/** Count one tap on an event. The caller never waits for it and never shows its failure. */
export async function sendEventTap(accessToken: string, id: string, tap: EventTap): Promise<void> {
  await postJson<unknown>("/events/tap", { id, tap }, { accessToken, fallbackError: "Not counted." });
}

export async function signupWithUsernamePassword(input: {
  username: string;
  password: string;
  /**
   * Sent separately when the identifier is an email address.
   *
   * The backend stores `username` and `email` in different columns and only
   * fills the second one if it is given it. Signing up with an email address
   * used to leave `email` null, so the account had no email anywhere in the
   * app — the address the rider typed lived only as their username.
   */
  email?: string;
  role?: BackendRole;
}): Promise<UsernamePasswordAuthResponse> {
  return postJson<UsernamePasswordAuthResponse>(
    "/auth/signup",
    {
      username: input.username,
      password: input.password,
      ...(input.email ? { email: input.email } : {}),
      role: input.role ?? "RIDER",
    },
    {
      fallbackError: "Could not create your account.",
    },
  );
}

export async function signinWithUsernamePassword(input: {
  username: string;
  password: string;
}): Promise<UsernamePasswordAuthResponse> {
  return postJson<UsernamePasswordAuthResponse>(
    "/auth/signin",
    {
      username: input.username,
      password: input.password,
    },
    {
      fallbackError: "Could not sign in.",
    },
  );
}

// ── Social Auth ─────────────────────────────────────────────────────────

interface SocialAuthResponse {
  accessToken: string;
  tokenType: "Bearer";
  user: BackendUser;
}

export async function signInWithApple(input: {
  idToken: string;
  name?: string;
  role?: BackendRole;
}): Promise<SocialAuthResponse> {
  return postJson<SocialAuthResponse>(
    "/auth/apple",
    { idToken: input.idToken, name: input.name, role: input.role ?? targetAuthRole },
    { fallbackError: "Apple sign-in failed." },
  );
}

/**
 * `role` is not optional in practice: the backend defaults social sign-in to
 * RIDER, so the driver app must say so explicitly or a driver signing in with
 * Google would be created as a rider.
 */
export async function signInWithGoogle(input: {
  idToken: string;
  role?: BackendRole;
}): Promise<SocialAuthResponse> {
  return postJson<SocialAuthResponse>(
    "/auth/google",
    { idToken: input.idToken, role: input.role ?? targetAuthRole },
    { fallbackError: "Google sign-in failed." },
  );
}





export interface PhoneLoginCodeResponse {
  sent: boolean;
  /** How the code went out. */
  channel: "whatsapp" | "sms";
  phone: string;
  expiresInSeconds: number;
}

export interface PhoneLoginResponse {
  accessToken: string;
  tokenType: "Bearer";
  /** True when this number had no Wheelers account until now. */
  isNewUser: boolean;
  /** Whether this account has agreed to the terms and privacy policy, here or on WhatsApp. Absent on older servers. */
  privacyConsent?: "PENDING" | "AGREED" | "DECLINED";
  user: BackendUser;
}

/** Riders sign in with their phone number. `phone` is +234… */
export async function sendPhoneLoginCode(input: {
  phone: string;
}): Promise<PhoneLoginCodeResponse> {
  return postJson<PhoneLoginCodeResponse>(
    "/auth/phone/login/send-otp",
    { phone: input.phone },
    { fallbackError: "We could not send your code. Please try again." },
  );
}

export async function verifyPhoneLoginCode(input: {
  phone: string;
  code: string;
}): Promise<PhoneLoginResponse> {
  return postJson<PhoneLoginResponse>(
    "/auth/phone/login/verify-otp",
    { phone: input.phone, code: input.code },
    { fallbackError: "We could not check that code. Please try again." },
  );
}

/** Passkeys: the server's side of making one and signing in with one (lib/passkeys.ts is the phone's). */
export async function passkeyRegistrationOptions(input: { accessToken: string }): Promise<Record<string, unknown>> {
  return postJson("/auth/passkey/register/options", {}, { accessToken: input.accessToken, fallbackError: "Passkeys are not working right now." });
}

export async function savePasskey(input: { accessToken: string; response: Record<string, unknown>; deviceName: string }): Promise<{ id: string }> {
  return postJson("/auth/passkey/register/verify", { response: input.response, deviceName: input.deviceName }, {
    accessToken: input.accessToken,
    fallbackError: "The passkey could not be set up. Please try again.",
  });
}

export async function passkeySignInOptions(): Promise<{ challengeId: string; options: Record<string, unknown> }> {
  return postJson("/auth/passkey/login/options", {}, { fallbackError: "Passkeys are not working right now. Sign in with your phone number." });
}

export async function signInWithPasskey(input: { challengeId: string; response: Record<string, unknown> }): Promise<PhoneLoginResponse> {
  return postJson("/auth/passkey/login/verify", input, { fallbackError: "We could not sign you in with that passkey. Sign in with your phone number." });
}

export interface PasskeySummary {
  id: string;
  deviceName: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

export async function listPasskeys(input: { accessToken: string }): Promise<{ passkeys: PasskeySummary[] }> {
  return getJson("/auth/passkeys", { accessToken: input.accessToken, fallbackError: "Could not load your passkeys." });
}

export async function removePasskey(input: { accessToken: string; id: string }): Promise<{ removed: true }> {
  return requestJson("DELETE", `/auth/passkeys/${encodeURIComponent(input.id)}`, {
    accessToken: input.accessToken,
    fallbackError: "Could not remove that passkey.",
  });
}

export async function getCurrentProfile(input: {
  accessToken: string;
}): Promise<CurrentProfileResponse> {
  return getJson<CurrentProfileResponse>("/auth/me", {
    accessToken: input.accessToken,
    fallbackError: "Could not load your profile.",
  });
}

export async function getReferralSummary(input: {
  accessToken: string;
}): Promise<ReferralSummaryResponse> {
  return getJson<ReferralSummaryResponse>("/referrals/me", {
    accessToken: input.accessToken,
    fallbackError: "Could not load your referral code.",
  });
}

/** Someone who joined with your code: their first name, when, and whether they have ridden. */
export interface ReferralFriend {
  id: string;
  referredUser: string;
  status: "PENDING" | "QUALIFIED_RIDE" | "EXPIRED_NO_RIDE" | "CLOSED" | string;
  appliedAt: string;
  firstRideId: string | null;
  /** What it earned, once their first ride ended (absent on older servers and before). */
  reward?: { kind: ReferralRewardKind; amountNgn: number; status: "PAID" | "REVERSED" | string } | null;
}

/** Referral credit added, used and ended, newest first. */
export async function getReferralCreditHistory(input: { accessToken: string }): Promise<{ items: ReferralCreditEvent[] }> {
  return getJson<{ items: ReferralCreditEvent[] }>("/referrals/me/credit-history", {
    accessToken: input.accessToken,
    fallbackError: "Could not load your credit.",
  });
}

/** Referral credit spent on one ride: ride credit (its rider) and fee credit (its driver). */
export async function getReferralCreditUsed(input: { accessToken: string; rideId: string }): Promise<{ rideCreditNgn: number; feeCreditNgn: number }> {
  return getJson<{ rideCreditNgn: number; feeCreditNgn: number }>(`/referrals/me/credit-used?rideId=${encodeURIComponent(input.rideId)}`, {
    accessToken: input.accessToken,
    fallbackError: "Could not load the credit used.",
  });
}

/** The people who joined with your code, newest first: the last 30, or everyone with `all` (an older server still sends 30). */
export async function listReferralFriends(input: { accessToken: string; all?: boolean }): Promise<{ items: ReferralFriend[] }> {
  return getJson<{ items: ReferralFriend[] }>(input.all ? "/referrals/me/referrals?all=1" : "/referrals/me/referrals", {
    accessToken: input.accessToken,
    fallbackError: "Could not load the people you invited.",
  });
}

/** Choose your own referral code in place of the one you were given. */
export async function setReferralCode(input: {
  accessToken: string;
  code: string;
}): Promise<{ code: string; shareLink: string | null; shareMessage: string | null; appLink?: string | null }> {
  return requestJson("PUT", "/referrals/me/code", {
    accessToken: input.accessToken,
    body: { code: input.code },
    fallbackError: "Could not change your referral code.",
  });
}

export async function applyReferralCode(input: {
  accessToken: string;
  code: string;
  /** A code from an invite link, added with nothing typed: the server takes it only for an account made in the last day. */
  auto?: boolean;
}): Promise<ApplyReferralCodeResponse> {
  return postJson<ApplyReferralCodeResponse>(
    "/referrals/apply",
    input.auto ? { code: input.code, auto: true } : { code: input.code },
    {
      accessToken: input.accessToken,
      fallbackError: "Could not apply this referral code.",
    },
  );
}

export async function updateCurrentProfile(input: {
  accessToken: string;
  username?: string;
  fullName?: string;
  email?: string;
  phone?: string;
}): Promise<CurrentProfileResponse> {
  return requestJson<CurrentProfileResponse>(
    "PUT",
    "/auth/profile",
    {
      body: {
        username: input.username,
        fullName: input.fullName,
        email: input.email,
        phone: input.phone,
      },
      accessToken: input.accessToken,
      fallbackError: "Could not update your profile.",
    },
  );
}

export async function getWalletOverview(input: {
  accessToken: string;
}): Promise<WalletOverviewResponse> {
  return getJson<WalletOverviewResponse>("/wallet/overview", {
    accessToken: input.accessToken,
    fallbackError: "Could not load wallet overview.",
  });
}

export async function getWalletTransactions(input: {
  accessToken: string;
  limit?: number;
  cursor?: string;
}): Promise<WalletTransactionsResponse> {
  const params = new URLSearchParams();
  if (input.limit) {
    params.set("limit", String(input.limit));
  }
  if (input.cursor) {
    params.set("cursor", input.cursor);
  }

  const path =
    params.size > 0 ? `/wallet/transactions?${params.toString()}` : "/wallet/transactions";

  return getJson<WalletTransactionsResponse>(path, {
    accessToken: input.accessToken,
    fallbackError: "Could not load wallet transactions.",
  });
}

export interface WalletDepositInfoResponse {
  accountNumber: string;
  accountName: string;
  bankName: string;
  currency: string;
}

export interface ProvisionVirtualAccountResponse {
  accountNumber: string;
  accountName: string;
  bankName: string;
  currency: string;
  alreadyProvisioned: boolean;
}

/** Should this driver's phone record trips? An older server answers 404: no. */
export async function getTripRecordingSetting(input: { accessToken: string }): Promise<{ recordTrips: boolean }> {
  return getJson<{ recordTrips: boolean }>("/drivers/me/trip-recording", {
    accessToken: input.accessToken,
    fallbackError: "Could not check trip recording.",
  });
}

/** The trip is running: the server marks it as recorded, then the phone may record. Gives the next piece number. */
export async function startTripRecordingOnServer(input: { accessToken: string; rideId: string }): Promise<{ ok: boolean; nextSegmentIndex: number }> {
  return postJson("/drivers/me/trip-recordings/start", { rideId: input.rideId }, {
    accessToken: input.accessToken,
    fallbackError: "Could not start recording.",
  });
}

/** A signed PUT for one recorded segment (15 minutes). */
export async function getTripRecordingUploadUrl(input: {
  accessToken: string;
  rideId: string;
  segmentIndex: number;
  bytes: number;
}): Promise<{ url: string; key: string; expiresInSeconds: number }> {
  return postJson("/drivers/me/trip-recordings/upload-url", { rideId: input.rideId, segmentIndex: input.segmentIndex, bytes: input.bytes }, {
    accessToken: input.accessToken,
    fallbackError: "Could not upload the recording.",
  });
}

/** The segment arrived: the server checks it and records it once. */
export async function completeTripRecordingSegment(input: {
  accessToken: string;
  rideId: string;
  segmentIndex: number;
  durationSec: number;
}): Promise<{ ok: boolean }> {
  return postJson("/drivers/me/trip-recordings/complete", { rideId: input.rideId, segmentIndex: input.segmentIndex, durationSec: input.durationSec }, {
    accessToken: input.accessToken,
    fallbackError: "Could not upload the recording.",
  });
}

export async function getWalletDepositInfo(input: {
  accessToken: string;
}): Promise<WalletDepositInfoResponse> {
  return getJson<WalletDepositInfoResponse>("/wallet/deposit-info", {
    accessToken: input.accessToken,
    fallbackError: "Could not load deposit information.",
  });
}

export interface WalletDepositPreviewResponse {
  walletGetsNgn: number;
  /** What to send so `walletGetsNgn` lands after the deposit charges. */
  sendNgn: number;
}

/** What to send so `amountNgn` lands in the wallet. An older server answers 404. */
export async function getWalletDepositPreview(input: {
  accessToken: string;
  amountNgn: number;
}): Promise<WalletDepositPreviewResponse> {
  return getJson<WalletDepositPreviewResponse>(
    `/wallet/deposit-preview?amount=${encodeURIComponent(String(Math.ceil(input.amountNgn)))}`,
    {
      accessToken: input.accessToken,
      fallbackError: "Could not work out the amount.",
    },
  );
}

export async function provisionVirtualAccount(input: {
  accessToken: string;
}): Promise<ProvisionVirtualAccountResponse> {
  return postJson<ProvisionVirtualAccountResponse>(
    "/wallet/provision-virtual-account",
    {},
    {
      accessToken: input.accessToken,
      fallbackError: "Could not provision virtual account.",
    },
  );
}

export async function createWalletWithdrawal(input: {
  accessToken: string;
  amountNgn: number;
  idempotencyKey?: string;
  /** The 4-digit wallet PIN. The server refuses a withdrawal without it. */
  pin?: string;
  bankAccount: {
    accountNumber: string;
    accountName: string;
    networkId: string;
  };
}): Promise<CreateWalletWithdrawalResponse> {
  return postJson<CreateWalletWithdrawalResponse>(
    "/wallet/withdrawals",
    {
      amountNgn: input.amountNgn,
      bankAccount: input.bankAccount,
      pin: input.pin,
    },
    {
      accessToken: input.accessToken,
      idempotencyKey: input.idempotencyKey,
      fallbackError: "Could not create wallet withdrawal.",
    },
  );
}

// ── Wallet PIN ────────────────────────────────────────────────────────────
// The server owns every rule (length, lockout, reset pause); the app only
// asks and shows what it is told.

export type WalletSecurity = {
  hasPin: boolean;
  /** Masked. Where a "Forgot PIN" code goes; null means a reset pauses withdrawals for 24h instead. */
  resetEmail: string | null;
  recoveryEmail: string | null;
  pinLockedUntil: string | null;
  frozenUntil: string | null;
  frozenReason: string | null;
  restrictedUntil: string | null;
};

export type WalletPinResetStart =
  | { method: "email"; sentTo: string }
  | { method: "pause"; pauseHours: number };

export async function getWalletSecurity(input: { accessToken: string }): Promise<WalletSecurity> {
  return getJson<WalletSecurity>("/wallet/security", {
    accessToken: input.accessToken,
    fallbackError: "Could not load your wallet security settings.",
  });
}

export async function setWalletPin(input: { accessToken: string; pin: string }): Promise<{ ok: true }> {
  return postJson<{ ok: true }>("/wallet/pin", { pin: input.pin }, {
    accessToken: input.accessToken,
    fallbackError: "Could not set your wallet PIN.",
  });
}

export async function startWalletPinReset(input: { accessToken: string }): Promise<WalletPinResetStart> {
  return postJson<WalletPinResetStart>("/wallet/pin/reset/start", {}, {
    accessToken: input.accessToken,
    fallbackError: "Could not start the PIN reset.",
  });
}

export async function completeWalletPinReset(input: {
  accessToken: string;
  newPin: string;
  code?: string;
}): Promise<{ ok: true; frozenUntil: string | null; restrictedUntil: string | null }> {
  return postJson("/wallet/pin/reset/complete", { newPin: input.newPin, code: input.code }, {
    accessToken: input.accessToken,
    fallbackError: "Could not reset your wallet PIN.",
  });
}

export async function getWalletWithdrawal(input: {
  accessToken: string;
  id: string;
}): Promise<{ withdrawal: WalletWithdrawal | null }> {
  return getJson<{ withdrawal: WalletWithdrawal | null }>(
    `/wallet/withdrawals/${encodeURIComponent(input.id)}`,
    {
      accessToken: input.accessToken,
      fallbackError: "Could not load withdrawal status.",
    },
  );
}

export const FAILED_WITHDRAWAL_STATUSES = ["FAILED", "EXPIRED", "CANCELLED"];

/**
 * Poll a withdrawal until the provider reports a terminal state, so screens
 * show the real outcome — not a success message fired on the create request
 * alone. Resolves null while still in flight after ~30s.
 */
export async function waitForWithdrawalOutcome(input: {
  accessToken: string;
  withdrawalId: string;
  attempts?: number;
  intervalMs?: number;
}): Promise<WalletWithdrawal | null> {
  const attempts = input.attempts ?? 6;
  const intervalMs = input.intervalMs ?? 5000;
  for (let attempt = 0; attempt < attempts; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
    try {
      const res = await getWalletWithdrawal({
        accessToken: input.accessToken,
        id: input.withdrawalId,
      });
      const withdrawal = res.withdrawal;
      if (!withdrawal) return null;
      if (
        withdrawal.status === "SETTLED" ||
        FAILED_WITHDRAWAL_STATUSES.includes(withdrawal.status)
      ) {
        return withdrawal;
      }
    } catch {
      // transient — keep polling
    }
  }
  return null;
}

export async function getWithdrawalBankNetworks(input: {
  accessToken: string;
  country?: string;
  query?: string;
  limit?: number;
}): Promise<WithdrawalBankNetworksResponse> {
  const params = new URLSearchParams();
  if (input.country) {
    params.set("country", input.country);
  }
  if (input.query) {
    params.set("query", input.query);
  }
  if (input.limit) {
    params.set("limit", String(input.limit));
  }

  const path =
    params.size > 0
      ? `/wallet/withdrawals/bank-networks?${params.toString()}`
      : "/wallet/withdrawals/bank-networks";

  return getJson<WithdrawalBankNetworksResponse>(path, {
    accessToken: input.accessToken,
    fallbackError: "Could not load withdrawal bank networks.",
  });
}

export async function verifyWithdrawalBankAccount(input: {
  accessToken: string;
  accountNumber: string;
  networkId: string;
  countryCode?: string;
  currency?: string;
}): Promise<VerifyWithdrawalBankAccountResponse> {
  return postJson<VerifyWithdrawalBankAccountResponse>(
    "/wallet/withdrawals/verify-bank-account",
    {
      accountNumber: input.accountNumber,
      networkId: input.networkId,
      countryCode: input.countryCode ?? "NG",
      currency: input.currency ?? "NGN",
    },
    {
      accessToken: input.accessToken,
      fallbackError: "Could not verify the bank account.",
    },
  );
}

export async function getRideEstimate(input: {
  accessToken: string;
  pickup: RideEstimateWaypoint;
  destination: RideEstimateWaypoint;
  stops?: RideEstimateWaypoint[];
  /** "navigation": only the route line for a driver on a trip; the server does not count it as a rider's price check. */
  purpose?: "navigation";
}): Promise<RideEstimateResponse> {
  const cacheKey = buildRideEstimateCacheKey(input);
  const cached = rideEstimateCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < RIDE_ESTIMATE_CACHE_TTL_MS) {
    return cached.value;
  }

  const inflight = rideEstimateInflight.get(cacheKey);
  if (inflight) {
    return inflight;
  }

  const request = postJson<RideEstimateResponse>(
    "/rides/estimate",
    {
      pickup: input.pickup,
      destination: input.destination,
      stops: input.stops ?? [],
      ...(input.purpose ? { purpose: input.purpose } : {}),
    },
    {
      accessToken: input.accessToken,
      fallbackError: "Could not calculate the ride estimate.",
      // Only a price: safe to ask twice when the first got no answer.
      read: true,
    },
  ).then((response) => {
    rideEstimateCache.set(cacheKey, {
      value: response,
      cachedAt: Date.now(),
    });
    return response;
  });

  rideEstimateInflight.set(cacheKey, request);
  try {
    return await request;
  } finally {
    rideEstimateInflight.delete(cacheKey);
  }
}

export async function getRiderRideHistory(input: {
  accessToken: string;
  limit?: number;
  cursor?: string;
}): Promise<RiderHistoryResponse> {
  const params = new URLSearchParams();
  if (input.limit) {
    params.set("limit", String(input.limit));
  }
  if (input.cursor) {
    params.set("cursor", input.cursor);
  }

  const path = params.size > 0 ? `/rides/history?${params.toString()}` : "/rides/history";
  return getJson<RiderHistoryResponse>(path, {
    accessToken: input.accessToken,
    fallbackError: "Could not load ride history.",
  });
}

export async function createScheduledRide(input: {
  accessToken: string;
  scheduledFor: string;
  idempotencyKey?: string;
  pickup: RideEstimateWaypoint;
  destination: RideEstimateWaypoint;
  stops?: RideEstimateWaypoint[];
  paymentMethod?: "wallet_balance";
  tripDetails?: TripDetails;
  /** The rider's own price (25 Dec 2026); left out: the suggested price. Older servers ignore it. */
  riderOfferNgn?: number;
}): Promise<{ item: ScheduledRide }> {
  return postJson<{ item: ScheduledRide }>(
    "/scheduled-rides",
    {
      scheduledFor: input.scheduledFor,
      pickup: input.pickup,
      destination: input.destination,
      stops: input.stops ?? [],
      paymentMethod: input.paymentMethod ?? "wallet_balance",
      ...(input.tripDetails ? { tripDetails: input.tripDetails } : {}),
      ...(input.riderOfferNgn !== undefined ? { riderOfferNgn: Math.round(input.riderOfferNgn) } : {}),
    },
    {
      accessToken: input.accessToken,
      idempotencyKey: input.idempotencyKey,
      fallbackError: "Could not schedule this ride.",
    },
  );
}

export async function getScheduledRides(input: {
  accessToken: string;
  limit?: number;
  cursor?: string;
}): Promise<ScheduledRideListResponse> {
  const params = new URLSearchParams();
  if (input.limit) {
    params.set("limit", String(input.limit));
  }
  if (input.cursor) {
    params.set("cursor", input.cursor);
  }

  const path =
    params.size > 0 ? `/scheduled-rides?${params.toString()}` : "/scheduled-rides";
  return getJson<ScheduledRideListResponse>(path, {
    accessToken: input.accessToken,
    fallbackError: "Could not load scheduled rides.",
  });
}

export async function cancelScheduledRide(input: {
  accessToken: string;
  scheduledRideId: string;
  reason?: string;
}): Promise<{ cancelled: boolean; scheduledRideId: string }> {
  return postJson<{ cancelled: boolean; scheduledRideId: string }>(
    `/scheduled-rides/${encodeURIComponent(input.scheduledRideId)}/cancel`,
    input.reason ? { reason: input.reason } : {},
    {
      accessToken: input.accessToken,
      fallbackError: "Could not cancel scheduled ride.",
    },
  );
}

export async function listNotifications(input: {
  accessToken: string;
  limit?: number;
}): Promise<{ items: AppNotification[] }> {
  const params = new URLSearchParams();
  if (input.limit) {
    params.set("limit", String(input.limit));
  }

  const path = params.size > 0 ? `/notifications?${params.toString()}` : "/notifications";
  return getJson<{ items: AppNotification[] }>(path, {
    accessToken: input.accessToken,
    fallbackError: "Could not load notifications.",
  });
}

export async function markNotificationsRead(input: {
  accessToken: string;
  notificationIds?: string[];
}): Promise<{ updatedCount: number }> {
  return postJson<{ updatedCount: number }>(
    "/notifications/read",
    {
      notificationIds: input.notificationIds ?? [],
    },
    {
      accessToken: input.accessToken,
      fallbackError: "Could not update notifications.",
    },
  );
}

export async function registerPushToken(input: {
  accessToken: string;
  expoPushToken: string;
  enabled?: boolean;
  platform?: string;
  deviceName?: string;
  appOwnership?: string;
}): Promise<{
  device: {
    id: string;
    expoPushToken: string;
    enabled: boolean;
    platform: string | null;
    deviceName: string | null;
    appOwnership: string | null;
    lastRegisteredAt: string;
  };
}> {
  return postJson("/notifications/device", input, {
    accessToken: input.accessToken,
    fallbackError: "Could not register push notifications.",
  });
}

export async function createGroupRideMatchRequest(input: {
  accessToken: string;
  idempotencyKey?: string;
  pickup: RideEstimateWaypoint;
  destination: RideEstimateWaypoint;
  stops?: RideEstimateWaypoint[];
  genderPreference?: GroupRideGenderPreference;
  paymentMethod?: "wallet_balance";
}): Promise<{
  item: GroupRideMatchRequest;
  uploadRequired: boolean;
}> {
  return postJson("/group-rides/requests", input, {
    accessToken: input.accessToken,
    idempotencyKey: input.idempotencyKey,
    fallbackError: "Could not create the group ride request.",
  });
}

export async function getGroupRideMatchRequest(input: {
  accessToken: string;
  requestId: string;
}): Promise<{ item: GroupRideMatchRequest; matchedRiders: GroupRideMatchedRider[] }> {
  return getJson(`/group-rides/requests/${encodeURIComponent(input.requestId)}`, {
    accessToken: input.accessToken,
    fallbackError: "Could not load the group ride request.",
  });
}

/**
 * Ask the vision service whether a photo is a usable verification selfie,
 * before it is stored against anything.
 *
 * This exists so the rider hears "that's not a face" while the camera is still
 * open. It is advisory — `completeGroupRideFaceUpload` runs the same check on
 * the stored object, and that one is the gate.
 */
export async function checkGroupRideFace(input: {
  accessToken: string;
  imageBase64: string;
  mimeType: string;
}): Promise<{ accepted: boolean; reason: string }> {
  return postJson(
    "/group-rides/face-check",
    {
      imageBase64: input.imageBase64,
      mimeType: input.mimeType,
    },
    {
      accessToken: input.accessToken,
      fallbackError: "Could not check that photo.",
    },
  );
}

/**
 * PUT the selfie straight to object storage using the presigned URL. The
 * Content-Type has to match the one the URL was signed with or the store
 * rejects the signature.
 */
export async function uploadGroupRideFaceImage(input: {
  uploadUrl: string;
  uri: string;
  mimeType: string;
}): Promise<void> {
  const fileResponse = await fetch(input.uri);
  if (!fileResponse.ok) {
    throw new Error("Could not read the captured photo.");
  }

  const blob = await fileResponse.blob();
  const uploadResponse = await fetch(input.uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": input.mimeType },
    body: blob,
  });

  if (!uploadResponse.ok) {
    throw new Error(
      `Could not upload your verification photo (${uploadResponse.status}).`,
    );
  }
}

export async function createGroupRideFaceUploadUrl(input: {
  accessToken: string;
  requestId: string;
  mimeType: string;
  capturedAt?: string;
}): Promise<{
  upload: GroupRideFaceUploadDescriptor;
}> {
  return postJson(
    `/group-rides/requests/${encodeURIComponent(input.requestId)}/face-upload-url`,
    {
      mimeType: input.mimeType,
      capturedAt: input.capturedAt,
    },
    {
      accessToken: input.accessToken,
      fallbackError: "Could not prepare the face verification upload.",
    },
  );
}

export async function completeGroupRideFaceUpload(input: {
  accessToken: string;
  requestId: string;
  capturedAt?: string;
}): Promise<{
  item: GroupRideMatchRequest;
  publishedReadyEvent: boolean;
}> {
  return postJson(
    `/group-rides/requests/${encodeURIComponent(input.requestId)}/face-upload-complete`,
    {
      capturedAt: input.capturedAt,
    },
    {
      accessToken: input.accessToken,
      fallbackError: "Could not complete face verification.",
    },
  );
}

export async function cancelGroupRideMatchRequest(input: {
  accessToken: string;
  requestId: string;
  reason?: string;
}): Promise<{
  item: GroupRideMatchRequest | null;
  cancelled: boolean;
}> {
  return postJson(
    `/group-rides/requests/${encodeURIComponent(input.requestId)}/cancel`,
    {
      reason: input.reason,
    },
    {
      accessToken: input.accessToken,
      fallbackError: "Could not cancel the group ride request.",
    },
  );
}

// ─── Driver API ──────────────────────────────────────────────────

export interface DriverStatsResponse {
  driverId: string;
  userId: string;
  status: string;
  kycStatus: string;
  rating: number;
  totalRides: number;
  totalEarningsNgn: number;
  vehicleMake: string | null;
  vehicleModel: string | null;
  vehiclePlate: string | null;
  vehicleYear: number | null;
  balanceNgn: number;
  lockedNgn: number;
  ratingCount?: number;
  completedRides?: number;
  cancelledRides?: number;
  /** Share of decided trips (completed + cancelled) that ended cancelled. */
  cancellationRate?: number;
}

export interface DriverEarningItem {
  id: string;
  amountNgn: number;
  referenceId: string;
  createdAt: string;
}

export interface DriverEarningsResponse {
  period: string;
  totalEarningsNgn: number;
  rideCount: number;
  items: DriverEarningItem[];
}

export interface DriverHistoryRide {
  id: string;
  tripId?: string | null;
  status: string;
  pickupAddress: string;
  destAddress: string;
  fareEstimateNgn: number;
  fareFinalNgn: number | null;
  distanceKm: number | null;
  durationSeconds: number | null;
  matchedAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
}

export interface DriverRideHistoryResponse {
  items: DriverHistoryRide[];
  nextCursor: string | null;
}

export interface DriverQuestDay {
  day: string;
  onlineSeconds: number;
  qualifyingSeconds: number;
  qualified: boolean;
}

export interface DriverQuestCampaignPopup {
  eyebrow: string;
  headline: string;
  body: string;
  subline: string;
  rewardText: string;
  questText: string;
  ctaLabel: string;
  dismissLabel: string;
}

export interface DriverQuest {
  campaign: {
    id: string;
    slug: string;
    name: string;
    startsAt: string;
    endsAt: string;
    questTitle: string;
    questDescription: string;
    rewardAmountNgn: number;
    requiredHours: number;
    requiredDays: number;
    popup: DriverQuestCampaignPopup;
  };
  progress: {
    days: DriverQuestDay[];
    daysQualified: number;
    qualified: boolean;
    totalOnlineSeconds: number;
    totalQualifyingSeconds: number;
    requiredHours: number;
    requiredDays: number;
    today: string;
    targetSeconds: number;
  };
  reward: {
    status: "PENDING" | "PAID" | "FAILED" | string;
    amountNgn: number;
    paidAt: string | null;
    qualifiedAt: string | null;
    error: string | null;
    /** FEE_CREDIT: paid as fee credit, not wallet cash (servers before 29 Dec 2026 leave it out: wallet). */
    kind?: "WALLET" | "FEE_CREDIT" | string;
  };
  popup: {
    shouldShow: boolean;
    dismissedAt: string | null;
    /** Comes back on every app open until paid; "Maybe Later" hides it until the next open. */
    everyOpen?: boolean;
  };
}

export async function getDriverQuests(input: {
  accessToken: string;
}): Promise<{ quests: DriverQuest[] }> {
  return getJson<{ quests: DriverQuest[] }>("/drivers/me/quests", {
    accessToken: input.accessToken,
    fallbackError: "Could not load your quests.",
  });
}

export async function dismissCampaignPopup(input: {
  accessToken: string;
  slug: string;
}): Promise<{ dismissed: boolean; dismissedAt: string }> {
  return postJson<{ dismissed: boolean; dismissedAt: string }>(
    `/drivers/me/campaigns/${encodeURIComponent(input.slug)}/popup-dismiss`,
    {},
    {
      accessToken: input.accessToken,
      fallbackError: "Could not save that choice.",
    },
  );
}

export async function getDriverStats(input: {
  accessToken: string;
}): Promise<DriverStatsResponse> {
  return getJson<DriverStatsResponse>("/drivers/me/stats", {
    accessToken: input.accessToken,
    fallbackError: "Could not load driver stats.",
  });
}

export async function getDriverEarnings(input: {
  accessToken: string;
  period?: "today" | "week" | "month";
}): Promise<DriverEarningsResponse> {
  const params = new URLSearchParams();
  if (input.period) {
    params.set("period", input.period);
  }

  const path =
    params.size > 0
      ? `/drivers/me/earnings?${params.toString()}`
      : "/drivers/me/earnings";

  return getJson<DriverEarningsResponse>(path, {
    accessToken: input.accessToken,
    fallbackError: "Could not load driver earnings.",
  });
}

export async function getDriverRideHistory(input: {
  accessToken: string;
  limit?: number;
  cursor?: string;
}): Promise<DriverRideHistoryResponse> {
  const params = new URLSearchParams();
  if (input.limit) {
    params.set("limit", String(input.limit));
  }
  if (input.cursor) {
    params.set("cursor", input.cursor);
  }

  const path =
    params.size > 0
      ? `/drivers/me/rides/history?${params.toString()}`
      : "/drivers/me/rides/history";

  return getJson<DriverRideHistoryResponse>(path, {
    accessToken: input.accessToken,
    fallbackError: "Could not load driver ride history.",
  });
}

// ─── Driver KYC ─────────────────────────────────────────────────

/** Swaps a signed-in phone's login for a fresh 30-day one (rolling logins). */
export async function refreshAccessToken(accessToken: string): Promise<{ accessToken: string; expiresAt: string }> {
  return postJson<{ accessToken: string; expiresAt: string }>("/auth/refresh", {}, {
    accessToken,
    fallbackError: "Could not renew your login.",
  });
}

/** Has this account agreed to the terms and privacy policy, in the app or on WhatsApp? */
export async function getPrivacyConsent(accessToken: string): Promise<{ privacyConsent: "PENDING" | "AGREED" | "DECLINED" }> {
  return requestJson("GET", "/auth/privacy-consent", { accessToken, fallbackError: "Could not check the terms." });
}

/** Records the person's answer on their account, so WhatsApp and every phone know it. */
export async function recordPrivacyConsent(
  accessToken: string,
  consent: "AGREED" | "DECLINED",
): Promise<{ privacyConsent: "PENDING" | "AGREED" | "DECLINED" }> {
  return postJson("/auth/privacy-consent", { consent }, { accessToken, fallbackError: "Could not save your answer." });
}

/** Is this login still good? Rejects with status 401 when it was signed out (by the person, or an admin). */
export async function checkSession(accessToken: string): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>("GET", "/auth/session", {
    accessToken,
    fallbackError: "Could not check your login.",
  });
}

/**
 * One photo of the application, sent on its own (lib/kyc-photos.ts): the id
 * the server answers goes with Submit in place of the photo. A server from
 * before this answers 404.
 */
export async function uploadDriverKycPhoto(input: {
  accessToken: string;
  part: "licence" | "selfie" | "vehicle";
  image: string;
}): Promise<{ photo: string }> {
  return postJson<{ photo: string }>(
    "/drivers/kyc/photo",
    { part: input.part, image: input.image },
    { accessToken: input.accessToken, fallbackError: "That photo was not sent. Please try again." },
  );
}

export async function submitDriverKyc(input: {
  accessToken: string;
  /** The ids of photos sent one by one, or the photos themselves (base64, for a server from before /drivers/kyc/photo). Sent as they are. */
  photos: KycPhotoIds | KycPhotoImages;
  /** The place of each car photo (front, back, side, boot), in the order they are sent. */
  vehiclePhotoPlaces?: string[];
  /** How the selfie was taken: with the face check passed, without it, or on a phone without it. */
  selfieCheck?: "passed" | "skipped" | "unavailable";
  vehicleMake: string;
  vehicleModel: string;
  vehiclePlate: string;
  vehicleYear: number;
  phone?: string;
  /** As on the licence. */
  legalName: string;
  licenceNumber: string;
  /** YYYY-MM-DD. */
  licenceExpiresOn: string;
}): Promise<{ status: string }> {
  return postJson<{ status: string }>(
    "/drivers/kyc/submit",
    {
      legalName: input.legalName,
      licenceNumber: input.licenceNumber,
      licenceExpiresOn: input.licenceExpiresOn,
      ...input.photos,
      ...(input.vehiclePhotoPlaces ? { vehiclePhotoPlaces: input.vehiclePhotoPlaces } : {}),
      ...(input.selfieCheck ? { selfieCheck: input.selfieCheck } : {}),
      vehicleMake: input.vehicleMake,
      vehicleModel: input.vehicleModel,
      vehiclePlate: input.vehiclePlate,
      vehicleYear: input.vehicleYear,
      phone: input.phone,
    },
    {
      accessToken: input.accessToken,
      fallbackError: "Could not submit your documents.",
    },
  );
}

/**
 * After a rejection: only the items sent back (the server refuses anything
 * but a rejected driver, and keeps everything already approved).
 */
export async function resubmitDriverKyc(input: {
  accessToken: string;
  ninImage?: string;
  licenceImage?: string;
  selfieImage?: string;
  selfieCheck?: "passed" | "skipped" | "unavailable";
  vehicleImages?: string[];
  /** Ids of photos sent one by one (uploadDriverKycPhoto), in place of the photos themselves. */
  licencePhoto?: string;
  selfiePhoto?: string;
  vehiclePhotos?: string[];
  /** The place of each car photo (front, back, side, boot), in the order they are sent. */
  vehiclePhotoPlaces?: string[];
  vehicleMake?: string;
  vehicleModel?: string;
  vehiclePlate?: string;
  vehicleYear?: number;
  phone?: string;
}): Promise<{ status: string; resubmitted: string[] }> {
  const { accessToken, ...body } = input;
  return postJson<{ status: string; resubmitted: string[] }>("/drivers/kyc/resubmit", body, {
    accessToken,
    fallbackError: "Could not send your documents.",
  });
}

export interface DriverKycStatusResponse {
  kycStatus: string;
  submission: {
    status: string;
    submittedAt: string | null;
    reviewedAt: string | null;
    rejectionReason: string | null;
    rejectedFields: string[];
    /** The reviewer's words for each rejected item, e.g. { licence: "photo is blurry" }. */
    fieldReasons?: Record<string, string>;
    vehicleMake: string | null;
    vehicleModel: string | null;
    vehiclePlate: string | null;
    vehicleYear: number | null;
  } | null;
}

export async function getDriverKycStatus(input: {
  accessToken: string;
}): Promise<DriverKycStatusResponse> {
  return getJson<DriverKycStatusResponse>("/drivers/kyc/status", {
    accessToken: input.accessToken,
    fallbackError: "Could not check KYC status.",
  });
}

// ─── Driver papers ──────────────────────────────────────────────

/** How a paper stands. "waiting": sent, not yet looked at. */
export type DriverPaperState = "missing" | "waiting" | "approved" | "rejected" | "expired";

export interface DriverPaper {
  type: string;
  label: string;
  hint: string;
  /** It runs out: its expiry date is asked for. */
  expires: boolean;
  /** It has a number worth keeping (a policy or permit number). */
  numbered: boolean;
  /** Its issue date is asked for, and one older than this many months is refused (roadworthiness, VIO). Newer servers. */
  maxAgeMonths?: number | null;
  document: {
    state: DriverPaperState;
    number: string | null;
    /** YYYY-MM-DD */
    expiresOn: string | null;
    /** YYYY-MM-DD; newer servers. */
    issuedOn?: string | null;
    uploadedAt: string;
    rejectionReason: string | null;
    expiringSoon: boolean;
    daysLeft: number | null;
  } | null;
}

/** One thing a driver must show. Any ONE of its papers does. */
export interface DriverPaperNeed {
  key: string;
  label: string;
  required: boolean;
  state: DriverPaperState;
  papers: DriverPaper[];
}

export interface DriverPapersResponse {
  /** What riders see was checked about this driver (lib/rider-safety parseChecks); newer servers. */
  checks?: unknown;
  /** The day from which papers are needed to go online (YYYY-MM-DD). Null: no such day is set. */
  requiredFrom?: string | null;
  /** That day has come and something is still to do: the driver cannot go online. */
  blocked?: boolean;
  details: {
    legalName: string | null;
    licenceNumber: string | null;
    /** YYYY-MM-DD */
    licenceExpiresOn: string | null;
    licenceExpired: boolean;
    complete: boolean;
  };
  needs: DriverPaperNeed[];
  /** How many things are still to do: required papers not yet good, and the details. */
  toDo: number;
  expiringSoon: string[];
}

export async function getDriverPapers(input: { accessToken: string }): Promise<DriverPapersResponse> {
  return getJson<DriverPapersResponse>("/drivers/papers", {
    accessToken: input.accessToken,
    fallbackError: "Could not load your papers.",
  });
}

/** One paper, as a photo or PDF in base64. Sending a paper again replaces the one before. */
export async function sendDriverPaper(input: {
  accessToken: string;
  type: string;
  file: string;
  /** YYYY-MM-DD, for a paper that runs out. */
  expiresOn?: string;
  /** YYYY-MM-DD, for a paper with maxAgeMonths. */
  issuedOn?: string;
  number?: string;
}): Promise<DriverPapersResponse> {
  const { accessToken, ...body } = input;
  return postJson<DriverPapersResponse>("/drivers/papers", body, {
    accessToken,
    fallbackError: "Could not send that paper.",
  });
}

// ─── New car (Settings → Change car) ─────────────────────────────

export interface DriverCar { vehicleMake: string | null; vehicleModel: string | null; vehiclePlate: string | null; vehicleYear: number | null }

export interface VehicleChange {
  id: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  vehicleMake: string;
  vehicleModel: string;
  vehiclePlate: string;
  vehicleYear: number;
  /** Why it was sent back. */
  reason: string | null;
  sentAt: string;
  decidedAt: string | null;
}

export interface VehicleChangeResponse {
  current: DriverCar;
  /** The latest new car sent, if any. */
  change: VehicleChange | null;
  /** The papers a car needs, needed ones first (a paper here has no document). */
  needs: Array<{ key: string; label: string; required: boolean; papers: Array<Omit<DriverPaper, "document">> }>;
  places: string[];
}

export async function getVehicleChange(input: { accessToken: string }): Promise<VehicleChangeResponse> {
  return getJson<VehicleChangeResponse>("/drivers/vehicle-change", {
    accessToken: input.accessToken,
    fallbackError: "Could not load your car.",
  });
}

/** One photo of the new car (base64), taken with the camera; the id to name it with. */
export async function uploadVehicleChangePhoto(input: { accessToken: string; place: string; image: string }): Promise<{ photo: string }> {
  return postJson<{ photo: string }>("/drivers/vehicle-change/photo", { place: input.place, image: input.image }, {
    accessToken: input.accessToken,
    fallbackError: "That photo was not sent. Please try again.",
  });
}

/** One paper for the new car (photo or PDF, base64); the id to name it with. */
export async function uploadVehicleChangePaper(input: { accessToken: string; type: string; file: string }): Promise<{ paper: string }> {
  return postJson<{ paper: string }>("/drivers/vehicle-change/paper", { type: input.type, file: input.file }, {
    accessToken: input.accessToken,
    fallbackError: "That paper was not sent. Please try again.",
  });
}

export async function sendVehicleChange(input: {
  accessToken: string;
  vehicleMake: string;
  vehicleModel: string;
  vehiclePlate: string;
  vehicleYear: number;
  photos: Array<{ place: string; photo: string }>;
  papers: Array<{ type: string; paper: string; expiresOn?: string; issuedOn?: string; number?: string }>;
}): Promise<{ change: VehicleChange }> {
  const { accessToken, ...body } = input;
  return postJson<{ change: VehicleChange }>("/drivers/vehicle-change", body, {
    accessToken,
    fallbackError: "Your new car was not sent. Please try again.",
  });
}

export async function saveDriverDetails(input: {
  accessToken: string;
  legalName: string;
  licenceNumber: string;
  /** YYYY-MM-DD */
  licenceExpiresOn: string;
}): Promise<DriverPapersResponse> {
  const { accessToken, ...body } = input;
  return requestJson<DriverPapersResponse>("PUT", "/drivers/papers/details", {
    accessToken,
    body,
    fallbackError: "Could not save your details.",
  });
}

// ─── Driver phone verification ──────────────────────────────────

export interface DriverPhoneStatus {
  phone: string | null;
  verified: boolean;
  verifiedAt: string | null;
  /** A code is out and still good: the masked number it went to. */
  codeSentTo: string | null;
  /** Seconds until another code may be asked for. 0: now. */
  resendInSeconds: number;
  /** Seconds left of a stop for asking for too many codes. 0: not stopped. */
  lockedForSeconds: number;
}

export interface DriverPhoneCodeSent {
  /** Masked, e.g. "0803 ••• 4567". */
  sentTo: string;
  by: "sms" | "whatsapp";
  expiresInMinutes: number;
  resendInSeconds: number;
  /** How many more codes may be asked for in this half hour. */
  codesLeft: number;
}

/**
 * A refusal from the phone endpoints that carries a wait: the app counts it
 * down instead of only saying "try later".
 */
export class WaitError extends ApiError {
  retryAfterSeconds: number;
  constructor(message: string, status: number, code: string | undefined, retryAfterSeconds: number) {
    super(message, status, code);
    this.name = "WaitError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

async function phoneRequest<T>(method: "GET" | "POST", path: string, accessToken: string | null, body: unknown, fallbackError: string): Promise<T> {
  const answer = await fetchJsonWithin(fetch, `${apiBaseUrl}${path}`, {
    method,
    headers: { ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, { read: method === "GET" }).catch((error) => {
    throw new Error(error instanceof NoAnswerError ? error.message : buildConnectivityErrorMessage());
  });
  const response = answer.response;
  const payload = answer.payload as { error?: string; code?: string; retryAfterSeconds?: number } | null;
  if (!response.ok) {
    const message = getErrorMessage(payload, fallbackError);
    if (typeof payload?.retryAfterSeconds === "number") throw new WaitError(message, response.status, payload.code, payload.retryAfterSeconds);
    throw new ApiError(message, response.status, payload?.code);
  }
  return (payload ?? {}) as T;
}

export function getDriverPhone(input: { accessToken: string }): Promise<DriverPhoneStatus> {
  return phoneRequest<DriverPhoneStatus>("GET", "/drivers/phone", input.accessToken, undefined, "Could not check your number.");
}

export function sendDriverPhoneCode(input: { accessToken: string; phone: string }): Promise<DriverPhoneCodeSent> {
  return phoneRequest<DriverPhoneCodeSent>("POST", "/drivers/phone/send-code", input.accessToken, { phone: input.phone }, "The code was not sent. Please try again.");
}

export function verifyDriverPhoneCode(input: { accessToken: string; code: string }): Promise<{ verified: boolean; phone: string }> {
  return phoneRequest<{ verified: boolean; phone: string }>("POST", "/drivers/phone/verify-code", input.accessToken, { code: input.code }, "The code was not checked. Please try again.");
}

/**
 * A driver's way in starts with their number, before any account (Timi, 28 Dec 2026). The right code signs in a
 * driver who already proved that number; anyone else gets a proof to put the number on the account they sign in to.
 */
export type DriverStartResult =
  | { signedIn: true; accessToken: string; tokenType: "Bearer"; privacyConsent?: "PENDING" | "AGREED" | "DECLINED"; user: BackendUser }
  | { signedIn: false; proof: string; phone: string; expiresInMinutes: number };

export function sendDriverStartCode(input: { phone: string }): Promise<DriverPhoneCodeSent> {
  return phoneRequest<DriverPhoneCodeSent>("POST", "/drivers/phone/start/send-code", null, { phone: input.phone }, "The code was not sent. Please try again.");
}

export function verifyDriverStartCode(input: { phone: string; code: string }): Promise<DriverStartResult> {
  return phoneRequest<DriverStartResult>("POST", "/drivers/phone/start/verify-code", null, { phone: input.phone, code: input.code }, "The code was not checked. Please try again.");
}

export function claimDriverPhone(input: { accessToken: string; proof: string }): Promise<{ verified: boolean; phone: string }> {
  return phoneRequest<{ verified: boolean; phone: string }>("POST", "/drivers/phone/claim", input.accessToken, { proof: input.proof }, "Your number was not saved. Please try again.");
}

// ── Chat ──────────────────────────────────────────────────────────

export interface ChatMessageResponse {
  id: string;
  rideId: string;
  senderId: string;
  senderRole: "RIDER" | "DRIVER";
  content: string;
  /** "call": a line the server writes when a call ends ("Missed call"). Older servers leave it out. */
  kind?: "text" | "call";
  createdAt: string;
}

export interface ChatMessagesResponse {
  items: ChatMessageResponse[];
  nextCursor: string | null;
  /** Whether the chat still takes messages: until 30 minutes after the trip. Older servers leave it out. */
  open?: boolean;
  closesAt?: string | null;
  /** Live call is on. Older servers leave it out: no Call button. */
  callsEnabled?: boolean;
}

export async function getRideChatMessages(input: {
  accessToken: string;
  rideId: string;
  limit?: number;
  cursor?: string;
}): Promise<ChatMessagesResponse> {
  const params = new URLSearchParams();
  if (input.limit) {
    params.set("limit", String(input.limit));
  }
  if (input.cursor) {
    params.set("cursor", input.cursor);
  }

  const path =
    params.size > 0
      ? `/rides/${input.rideId}/messages?${params.toString()}`
      : `/rides/${input.rideId}/messages`;

  return getJson<ChatMessagesResponse>(path, {
    accessToken: input.accessToken,
    fallbackError: "Could not load chat messages.",
  });
}

// ── Account management ──────────────────────────────────────────────────────

export async function logoutAccount(input: {
  accessToken: string;
}): Promise<{ success: boolean }> {
  return postJson<{ success: boolean }>("/auth/logout", {}, {
    accessToken: input.accessToken,
    fallbackError: "Could not log out.",
  });
}

export async function deleteAccount(input: {
  accessToken: string;
}): Promise<{ deleted: boolean }> {
  return postJson<{ deleted: boolean }>("/auth/delete-account", {}, {
    accessToken: input.accessToken,
    fallbackError: "Could not delete account.",
  });
}

// ─── Driver active ride ─────────────────────────────────────────

/**
 * The ride the signed-in driver is assigned to right now. The socket's
 * `ride:matched` is fire-and-forget, so this is how the app catches up after
 * a reconnect, a restart, or a spell in the background while the rider paid.
 */
export interface DriverActiveRide {
  rideId: string;
  /** The short trip ID, e.g. WH-01234. Absent on servers older than it. */
  tripId?: string | null;
  riderId: string;
  driverId: string | null;
  rideStatus:
    | "REQUESTED"
    | "MATCHING"
    | "DRIVER_ASSIGNED"
    | "DRIVER_EN_ROUTE"
    | "ARRIVED"
    | "IN_PROGRESS"
    | "COMPLETED"
    | "CANCELLED"
    | "DISPUTED"
    | (string & {});
  paymentMethod: string;
  pickup: RideEstimateWaypoint;
  destination: RideEstimateWaypoint;
  stops: RideEstimateWaypoint[];
  agreedFareNgn: number;
  /** Which rules the fare was agreed under (2 since 10 Oct 2026). Absent from an older server. */
  pricingVersion?: number;
  riderOfferNgn: number | null;
  riderPaid: boolean;
  riderPhone: string | null;
  /** The rider's first name. Older servers leave it out. */
  riderName?: string | null;
  /** Start trip asks for the rider's trip code. Older servers leave it out. */
  tripCodeRequired?: boolean;
  /** People, luggage, pet and the rider's note. Absent: booked without them, or an older server. */
  tripDetails?: unknown;
  /** Waiting time (lib/waiting.ts parseWaiting): terms, arrival, the meter stop. Absent: not arrived, or an older server. */
  waiting?: unknown;
  /** A group ride's seats and stops (lib/driver-group.ts parseDriverGroup). Absent: a ride of one rider. */
  group?: unknown;
  matchedAt: string | null;
  arrivedAt: string | null;
  startedAt: string | null;
  /** The face scan still due before Arrived (server face/face-check.ts). Absent: none. */
  faceCheck?: unknown;
}

export interface DriverActiveRideResponse {
  ride: DriverActiveRide | null;
}

export async function getDriverActiveRide(input: {
  accessToken: string;
}): Promise<DriverActiveRideResponse> {
  return getJson<DriverActiveRideResponse>("/drivers/me/rides/active", {
    accessToken: input.accessToken,
    fallbackError: "Could not load your current ride.",
  });
}

/** The driver's rides booked for later (newer servers; an older one answers 404, read as none). */
export async function getDriverBookedRides(input: { accessToken: string }): Promise<{ items: DriverBookedRide[] }> {
  try {
    return await getJson<{ items: DriverBookedRide[] }>("/drivers/me/rides/booked", {
      accessToken: input.accessToken,
      fallbackError: "Could not load your booked rides.",
    });
  } catch {
    return { items: [] };
  }
}

// ─── Driver bids ────────────────────────────────────────────────

export type DriverBidStatus =
  | "PENDING"
  | "ACCEPTED"
  | "LOST"
  | "WITHDRAWN"
  | "EXPIRED"
  | "CANCELLED"
  | "DECLINED";

export interface DriverBidRecord {
  id: string;
  rideId: string;
  /** Who asked — a re-bid from this record must address the rider. */
  riderId?: string;
  amountNgn: number;
  etaSeconds: number;
  distanceKm: number | null;
  status: DriverBidStatus;
  createdAt: string;
  resolvedAt: string | null;
  /** Newer servers: the rider is paying for this bid right now (PENDING only). */
  payingSince?: string;
  payingUntil?: string;
  payingRemainingMs?: number;
  ride: {
    status: string;
    pickupAddress: string;
    destAddress: string;
    riderOfferNgn: number | null;
    agreedFareNgn: number | null;
    fareEstimateNgn: number | null;
    distanceKm: number | null;
    pricingVersion?: number;
    /** A ride for later (newer servers, 25 Dec 2026). */
    scheduledFor?: string | null;
    matchedAt: string | null;
    completedAt: string | null;
    cancelledAt: string | null;
  };
}

/**
 * Rides for later near the driver still taking offers (newer servers, 25 Dec 2026): each the same card a live request
 * is (the ride:offer payload). An older server answers 404: no list.
 */
export async function getDriverScheduledRequests(input: {
  accessToken: string;
  lat: number;
  lng: number;
}): Promise<{ items: unknown[] }> {
  const params = new URLSearchParams({ lat: String(input.lat), lng: String(input.lng) });
  return getJson<{ items: unknown[] }>(`/drivers/me/scheduled-requests?${params.toString()}`, {
    accessToken: input.accessToken,
    fallbackError: "Could not load scheduled rides.",
  });
}

/**
 * An offline driver with the app open (25 Dec 2026): keeps where they are (for the admin map, never matching) and
 * answers with the requests they may look at, each viewOnly. An older server answers 404.
 */
export async function postDriverOfflineRequests(input: {
  accessToken: string;
  lat: number;
  lng: number;
}): Promise<{ items: unknown[] }> {
  return postJson<{ items: unknown[] }>("/drivers/me/offline-requests", { lat: input.lat, lng: input.lng }, {
    accessToken: input.accessToken,
    fallbackError: "Could not load requests.",
  });
}

export interface DriverBidsResponse {
  items: DriverBidRecord[];
  nextCursor: string | null;
}

/** Every bid this driver has sent, newest first, with how each one ended. */
export async function getDriverBids(input: {
  accessToken: string;
  limit?: number;
  cursor?: string;
}): Promise<DriverBidsResponse> {
  const params = new URLSearchParams();
  if (input.limit) params.set("limit", String(input.limit));
  if (input.cursor) params.set("cursor", input.cursor);
  const path = params.size > 0 ? `/drivers/me/bids?${params.toString()}` : "/drivers/me/bids";
  return getJson<DriverBidsResponse>(path, {
    accessToken: input.accessToken,
    fallbackError: "Could not load your bids.",
  });
}

/** Background liveness heartbeat — keeps a pocketed driver alive in matching. */
/** "Nearby ride alerts": may Wheelers see a rough position while the driver is off shift? */
export type DriverStandby = {
  enabled: boolean;
  consentAt: string | null;
  lastSentAt: string | null;
};

export async function getDriverStandby(input: { accessToken: string }): Promise<DriverStandby> {
  return getJson<DriverStandby>("/drivers/me/standby", {
    accessToken: input.accessToken,
    fallbackError: "Could not load nearby ride alerts.",
  });
}

/** Switching it off also erases the off-shift position the server holds. */
export async function setDriverStandby(input: {
  accessToken: string;
  enabled: boolean;
}): Promise<DriverStandby> {
  return requestJson<DriverStandby>("PUT", "/drivers/me/standby", {
    accessToken: input.accessToken,
    body: { enabled: input.enabled },
    fallbackError: "Could not update nearby ride alerts.",
  });
}

/** Throws ApiError with code STANDBY_OFF when the driver has not opted in. */
export async function postDriverStandbyLocation(input: {
  accessToken: string;
  lat: number;
  lng: number;
}): Promise<void> {
  await postJson("/drivers/me/standby-location", { lat: input.lat, lng: input.lng }, {
    accessToken: input.accessToken,
    fallbackError: "Could not update location.",
  });
}

export async function postDriverLocation(input: {
  accessToken: string;
  lat: number;
  lng: number;
}): Promise<void> {
  await postJson("/drivers/me/location", { lat: input.lat, lng: input.lng }, {
    accessToken: input.accessToken,
    fallbackError: "Could not update location.",
  });
}

// ── Stellar Testnet (grant demo) ────────────────────────────────────────

export interface StellarTransferView {
  id?: string;
  kind: "ACCOUNT_OPEN" | "TOPUP" | "FARE" | "COMMISSION" | "WITHDRAWAL" | string;
  status: "PENDING" | "SUBMITTED" | "CONFIRMED" | "FAILED" | "SKIPPED" | string;
  amountXlm: string;
  /** Its naira equivalent at the rate it used. Only an equivalent: Stellar is its own ledger. */
  amountNgn: number | null;
  rateNgnPerXlm?: number | null;
  memo: string | null;
  direction?: "in" | "out";
  txHash: string | null;
  explorerUrl: string | null;
  rideId?: string | null;
  /** Public addresses only. */
  from?: string;
  to?: string;
  createdAt: string;
  confirmedAt?: string | null;
  note: string | null;
}

export interface StellarMeResponse {
  enabled: boolean;
  network?: "testnet";
  /** The live naira value of 1 XLM; null when no price could be had. */
  rate?: { ngnPerXlm: number; source: string; at: string } | null;
  reserveXlm?: number;
  account?: {
    publicKey: string;
    opened: boolean;
    balanceXlm: string | null;
    balanceNgnEquivalent: number | null;
    explorerUrl: string;
  } | null;
  transfers?: StellarTransferView[];
}

/** The driver's Stellar Testnet account. `enabled: false` when the server has Stellar off (or is older). */
export async function getStellarMe(input: { accessToken: string }): Promise<StellarMeResponse> {
  return getJson<StellarMeResponse>("/stellar/me", {
    accessToken: input.accessToken,
    fallbackError: "Could not load your Stellar account.",
  }).catch(() => ({ enabled: false }));
}

export async function requestStellarWithdrawal(input: {
  accessToken: string;
  destination: string;
  amountXlm: number;
}): Promise<{ transfer: StellarTransferView }> {
  return postJson<{ transfer: StellarTransferView }>(
    "/stellar/withdraw",
    { destination: input.destination, amountXlm: input.amountXlm },
    { accessToken: input.accessToken, fallbackError: "Could not send the withdrawal." },
  );
}

/** One fare paid through the trip escrow in test USDC (listed testers), and who shared it. Amounts are USDC as text. */
export interface EscrowTripView {
  id: string;
  /** LOCKED, ARRIVED, STARTED (held), RELEASED (paid), CANCELLED, FROZEN, RESOLVED. */
  status: string;
  at: string;
  fareNgn: number;
  fare: string;
  /** null: not paid out yet. */
  you: string | null;
  wheelers: string | null;
  fleetOwner: { percent: number; paid: string | null } | null;
  agent: { percent: number; paid: string | null } | null;
  yourPercent: number;
  networkFee: string;
  tx: { hash: string; url: string } | null;
}

export interface EscrowMineResponse {
  enabled: boolean;
  account?: { publicKey: string; explorerUrl: string } | null;
  usdc?: string | null;
  usdcOnItsWay?: string | null;
  /** The naira worth of 1 USDC; null when no price could be had. */
  ngnPerUsdc?: number | null;
  /** The driver's record on the rating contract; null until it has a released trip of theirs. */
  score?: { rating: number | null; ratings: number; trips: number; url: string } | null;
  trips?: EscrowTripView[];
  sent?: { id: string; to: string; amount: string; status: string; at: string; tx: { hash: string; url: string } | null; note: string | null }[];
}

/** A listed tester driver's fares through the trip escrow. `enabled: false` for everyone else (and on an older server). */
export async function getEscrowMine(input: { accessToken: string }): Promise<EscrowMineResponse> {
  return getJson<EscrowMineResponse>("/stellar/escrow/mine", {
    accessToken: input.accessToken,
    fallbackError: "Could not load your trips.",
  }).catch(() => ({ enabled: false }));
}

export async function sendEscrowUsdc(input: {
  accessToken: string;
  destination: string;
  amountUsdc: number;
}): Promise<{ ok: boolean; id: string; amount: string }> {
  return postJson<{ ok: boolean; id: string; amount: string }>(
    "/stellar/escrow/withdraw",
    { destination: input.destination, amountUsdc: input.amountUsdc },
    { accessToken: input.accessToken, fallbackError: "Could not send the USDC." },
  );
}

// ── The rider's active ride (restore after a restart) ─────────────────────

export interface RiderActiveRideDetail {
  id: string;
  /** A ride for later: when the pickup is (newer servers). */
  scheduledFor?: string;
  /** WALLET, CASH or XLM (how the rider pays this ride). */
  paymentMethod?: string;
  /** People, luggage, pet and a note the ride was booked with (newer servers). */
  tripDetails?: unknown;
  tripId: string | null;
  status: string;
  pickup: { lat: number; lng: number; address: string };
  destination: { lat: number; lng: number; address: string };
  stops: Array<{ type: string; address: string }>;
  fareEstimateNgn: number | null;
  agreedFareNgn: number | null;
  startedAt: string | null;
  driver: {
    id: string;
    userId: string;
    name: string | null;
    phone: string | null;
    rating: number | null;
    vehicleMake: string | null;
    vehicleModel: string | null;
    vehiclePlate: string | null;
    /** Signed https photo URL and its cache key (newer servers, flag on). */
    driverPhotoUrl?: string | null;
    driverPhotoKey?: string | null;
    driverRidesCompleted?: number | null;
  } | null;
  /** The rider's own trip code, until the driver has used it. */
  tripCode?: string | null;
  /** Waiting time (lib/waiting.ts): terms, arrival and the meter while the driver waits; the fee once started. */
  waiting?: unknown;
  /** A booked group ride: who else is in the car and the stops (lib/rider-group-trip.ts). Absent: a ride of one rider. */
  group?: unknown;
  /** What the rider is offering. */
  riderOfferNgn?: number | null;
  /** The rider said yes to auto-booking this search (newer servers). */
  autoAccept?: boolean;
  /** Present while the ride is still a search: when it closes, and the offers still open. Older servers leave it out. */
  search?: {
    /** A group ride on offer to this search (newer servers; lib/group-offer.ts reads it). */
    groupOffer?: unknown;
    /** The group this search is in while it looks for a driver, and a driver's price this rider is asked about. */
    groupFormed?: unknown;
    groupCounter?: unknown;
    groupNote?: unknown;
    bidsCloseAt: string;
    /** What is happening with the search (newer servers; lib/ride-search-status.ts reads it). */
    situation?: unknown;
    offers: Array<{
      driverId: string;
      driverUserId: string;
      counterOfferNgn: number;
      driverName: string;
      driverRating: number | null;
      vehiclePlate: string;
      vehicleModel: string;
      etaSeconds: number;
      distanceKm: number | null;
      receivedAt: string;
      driverPhotoUrl?: string | null;
      driverPhotoKey?: string | null;
      driverRidesCompleted?: number | null;
    }>;
  } | null;
}

/** A group ride offer: the rider's answer (Wheelers-Backend POST /rides/:id/group). The first answer counts. */
export async function answerGroupOffer(accessToken: string, rideId: string, answer: "join" | "decline"): Promise<{ answer: string; selfieNeeded?: boolean }> {
  return requestJson<{ answer: string; selfieNeeded?: boolean }>("POST", `/rides/${encodeURIComponent(rideId)}/group`, {
    accessToken,
    body: { answer },
    fallbackError: "Could not send that. Try again.",
  });
}

/** A driver's price over this rider's seat in a group: Yes or No (Wheelers-Backend POST /rides/:id/group/counter). */
export async function answerGroupCounter(accessToken: string, rideId: string, answer: "yes" | "no", askId?: string): Promise<{ answer: string }> {
  return requestJson<{ answer: string }>("POST", `/rides/${encodeURIComponent(rideId)}/group/counter`, {
    accessToken,
    body: { answer, ...(askId ? { askId } : {}) },
    fallbackError: "Could not send that. Try again.",
  });
}

/** The group ride selfie, taken once and reused (POST /group-rides/selfie). A photo that is not a face is refused with why. */
export async function sendGroupSelfie(accessToken: string, imageBase64: string, mimeType: string): Promise<void> {
  await requestJson<{ ok: boolean }>("POST", "/group-rides/selfie", {
    accessToken,
    body: { imageBase64, mimeType },
    fallbackError: "Could not save your selfie. Try again.",
  });
}

/**
 * The NIN typed at Create account (Timi, 16 Nov 2026), checked by Prembly while the rider waits and held
 * against the name typed beside it. A wrong one throws an ApiError with status 422 and the words to show
 * under the box ("We couldn't find this NIN…"); Prembly slow or down answers ok (checked behind).
 */
/**
 * A NIN to check. `prompt`: the NIN popup (not sign-up): the server answers only when it really checked out
 * (VERIFIED, with the name on it) or is still checking (PENDING); anything else is an error to show.
 */
export async function sendRiderNin(
  accessToken: string,
  nin: string,
  fullName: string,
  prompt = false,
): Promise<{ status?: string | null; name?: string }> {
  return requestJson<{ ok: boolean; status?: string | null; name?: string }>("POST", "/auth/nin", {
    accessToken,
    body: prompt ? { nin, fullName, prompt: true } : { nin, fullName },
    fallbackError: "Could not check your NIN. Try again.",
  });
}

/** The NIN popup (18 Nov 2026): show it now? retry: their NIN did not check out before. Older servers: 404 (never shown). */
export async function getNinPrompt(accessToken: string): Promise<{ ask: boolean; retry: boolean }> {
  return getJson<{ ask: boolean; retry: boolean }>("/nin/prompt", { accessToken, fallbackError: "Could not check." });
}

/** The NIN popup was shown, or closed without a NIN. */
/** The driver's face scan before a ride: three JPEGs (straight, turned, straight), base64. */
export async function sendFaceScan(accessToken: string, rideId: string, frames: string[]): Promise<unknown> {
  // Never "Checking…" for ever on a dropped connection: 90 s, then the driver can scan again.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90_000);
  try {
    if (!apiBaseUrl) throw new Error("Wheelers is not available right now. Please try again later.");
    const response = await fetch(`${apiBaseUrl}/drivers/face-check`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ rideId, frames }),
      signal: controller.signal,
    }).catch(() => {
      throw new Error(controller.signal.aborted ? "That took too long. Check your connection and scan again." : buildConnectivityErrorMessage());
    });
    const payload = (await response.json().catch(() => null)) as unknown;
    if (!response.ok) throw new ApiError(getErrorMessage(payload, "Could not send the scan. Try again."), response.status);
    return payload;
  } finally {
    clearTimeout(timer);
  }
}

export async function sendNinPrompt(accessToken: string, event: "shown" | "closed"): Promise<void> {
  await requestJson<{ ok: boolean }>("POST", "/nin/prompt", { accessToken, body: { event }, fallbackError: "Could not save." });
}

export async function getRiderActiveRide(input: { accessToken: string }): Promise<{ ride: RiderActiveRideDetail | null }> {
  return getJson<{ ride: RiderActiveRideDetail | null }>("/rides/active", {
    accessToken: input.accessToken,
    fallbackError: "Could not load your current trip.",
  });
}

// ── Stellar wallet on mainnet (15 Dec 2026) ───────────────────────────────
// Each person's own Stellar account, funded by them (3 XLM opens it); USDC
// and NGNC; swaps at the market price; Wheelers takes no fee. Every move out
// is confirmed with the passkey (or the wallet PIN without one). Older
// servers and anyone not switched on get { enabled: false }: nothing shows.

export type StellarCoin = "XLM" | "USDC" | "NGNC";

export interface StellarWalletBalance {
  coin: StellarCoin;
  amount: string;
  spendable: string;
  /** Locked for the ride you are on (paid at the end). Older servers: absent. */
  heldForRide?: string;
  ngn: number | null;
  trusted: boolean;
}

export interface StellarWalletMove {
  id: string;
  kind: "DEPOSIT" | "SEND" | "SWAP" | "TRUST" | "RIDE_PAY" | "RIDE_EARN";
  /** HELD: locked for a ride, paid at the end. RELEASED: the ride was cancelled, nothing moved. */
  status: "PENDING" | "SUBMITTED" | "CONFIRMED" | "FAILED" | "HELD" | "RELEASED";
  asset: StellarCoin;
  amount: string;
  toAsset: StellarCoin | null;
  toAmount: string | null;
  counterparty: string | null;
  memo: string | null;
  rideId: string | null;
  txHash: string | null;
  explorerUrl: string | null;
  createdAt: string;
  note: string | null;
}

export interface StellarWalletMe {
  enabled: boolean;
  network?: "mainnet";
  openWithXlm?: number;
  prices?: { usdPerXlm: number; ngnPerUsd: number; at: string } | null;
  account?: {
    publicKey: string;
    state: "waiting" | "short" | "opening" | "open";
    needXlm: number;
    balances: StellarWalletBalance[];
    worthNgn: number | null;
    takeRides: boolean;
    explorerUrl: string;
  } | null;
  limit?: { dailyUsd: number; usedUsd: number; leftUsd: number } | null;
  history?: StellarWalletMove[];
}

export interface StellarBuyOption {
  id: string;
  name: string;
  url: string;
  coins: StellarCoin[];
  naira: boolean;
}

export interface StellarSwapQuote {
  quoteId: string;
  from: StellarCoin;
  to: StellarCoin;
  amount: string;
  destAmount: string;
  destMin: string;
  rate: string;
  usd: number;
  wheelersFee: number;
  expiresAt: string;
}

export interface StellarSendInput {
  asset: StellarCoin;
  amount: string;
  destination: string;
  memo?: string;
  /** Made once per send on this phone: the same send asked twice is one send. */
  requestId: string;
}

export type StellarApproval = { challengeId: string; response: Record<string, unknown> } | { pin: string };

export async function getStellarWallet(input: { accessToken: string }): Promise<StellarWalletMe> {
  return getJson<StellarWalletMe>("/stellar-wallet/me", { accessToken: input.accessToken, fallbackError: "Could not load your Stellar wallet." })
    .catch((error: unknown) => {
      // An older server has no such page: the same as switched off.
      if (error instanceof ApiError && error.status === 404) return { enabled: false };
      throw error;
    });
}

export async function openStellarWallet(input: { accessToken: string }): Promise<StellarWalletMe> {
  return postJson<StellarWalletMe>("/stellar-wallet/open", {}, { accessToken: input.accessToken, fallbackError: "Could not open your Stellar wallet." });
}

export async function getStellarBuyOptions(input: { accessToken: string }): Promise<{ openWithXlm: number; options: StellarBuyOption[] }> {
  return getJson("/stellar-wallet/buy-options", { accessToken: input.accessToken, fallbackError: "Could not load where to buy." });
}

export async function quoteStellarSwap(input: { accessToken: string; from: StellarCoin; to: StellarCoin; amount: string }): Promise<StellarSwapQuote> {
  return postJson<StellarSwapQuote>("/stellar-wallet/swap/quote", { from: input.from, to: input.to, amount: input.amount }, {
    accessToken: input.accessToken, fallbackError: "Could not get a price.",
  });
}

export async function checkStellarSend(input: { accessToken: string } & StellarSendInput): Promise<{ ok: true; usd: number; opensAccount: boolean; networkFeeXlm: string }> {
  const { accessToken, ...send } = input;
  return postJson("/stellar-wallet/send/check", send, { accessToken, fallbackError: "Could not check that send." });
}

/** One driver's offer in USDC or NGNC: the naira fare at today's price, held 2 minutes while the rider confirms. */
export interface StellarRideQuote {
  quoteId: string;
  rideId: string;
  coin: "USDC" | "NGNC";
  amount: string;
  fareNgn: number;
  rateNgn: number;
  usd: number;
  wheelersFee: 0;
  expiresAt: string;
}

export async function quoteStellarRide(input: { accessToken: string; rideId: string; driverId: string; fareNgn: number; coin: "USDC" | "NGNC" }): Promise<StellarRideQuote> {
  const { accessToken, ...body } = input;
  return postJson<StellarRideQuote>("/stellar-wallet/ride/quote", body, { accessToken, fallbackError: "Could not get a price." });
}

/** A passkey challenge for one move. `options` is null when this person has no passkey (then the PIN). */
export async function startStellarApproval(
  input: { accessToken: string } & ({ kind: "swap" | "ride"; quoteId: string } | ({ kind: "send" } & StellarSendInput)),
): Promise<{ challengeId: string | null; options: Record<string, unknown> | null }> {
  const { accessToken, ...body } = input;
  return postJson("/stellar-wallet/approve", body, { accessToken, fallbackError: "Could not start the confirmation." });
}

export async function stellarSwap(input: { accessToken: string; quoteId: string; approval: StellarApproval }): Promise<{ move: StellarWalletMove }> {
  return postJson("/stellar-wallet/swap", { quoteId: input.quoteId, approval: input.approval }, { accessToken: input.accessToken, fallbackError: "The swap did not go through." });
}

export async function stellarSend(input: { accessToken: string; approval: StellarApproval } & StellarSendInput): Promise<{ move: StellarWalletMove }> {
  const { accessToken, ...body } = input;
  return postJson("/stellar-wallet/send", body, { accessToken, fallbackError: "It did not go through." });
}

export async function setStellarTakeRides(input: { accessToken: string; on: boolean }): Promise<{ takeRides: boolean }> {
  return postJson("/stellar-wallet/take-rides", { on: input.on }, { accessToken: input.accessToken, fallbackError: "Could not change that." });
}

/** The half-hour rate ride prices are shown at in USDC (+ the partner's fee). `show` false: naira only. */
export type UsdcRate =
  | { enabled: false }
  | { enabled: true; show: boolean; ngnPerUsd: number | null; feePercent: number; setAt: string | null; nextAt: string };

// ── Own-key crypto wallet (19 Dec 2026, riders only) ────────────────────────
// The rider's phone holds 12 words that make a Stellar, a Solana and a Base
// wallet; the server keeps only the public addresses, reads balances, and
// passes on sends the phone signed. The rider's own coins pay the network
// fees; Wheelers holds no key. Servers without it, drivers, and anyone not
// switched on get { enabled: false }: nothing shows.

export type OwnChain = "stellar" | "solana" | "base";
export type OwnCoin = "USDC" | "XLM" | "SOL" | "ETH";

export interface OwnCoinRow {
  coin: OwnCoin;
  decimals: number;
  /** In the coin's smallest unit; null when the network did not answer. */
  units: string | null;
  amount: string | null;
  ngn: number | null;
}

export interface OwnChainRow {
  chain: OwnChain;
  address: string;
  /** False: the network did not answer just now (shown as not read, never as zero). */
  read: boolean;
  /** Stellar: the account exists (after 1 XLM arrives). */
  exists: boolean | null;
  /** Stellar: USDC is switched on. Solana: a USDC account is there. Base: always. */
  usdcReady: boolean | null;
  native: OwnCoin;
  /** The chain's own coin that can leave (Stellar keeps some locked). */
  spendableNative: string | null;
  coins: OwnCoinRow[];
}

export interface OwnSend {
  id: string;
  chain: OwnChain;
  kind: "send" | "swap" | "enable-usdc";
  coin: OwnCoin;
  units: string;
  amount: string;
  to: string;
  /** A swap: the coin bought and the least it gets. */
  toCoin?: OwnCoin | null;
  toUnits?: string | null;
  toAmount?: string | null;
  status: "SUBMITTED" | "SUCCESS" | "FAILED";
  txHash: string;
  link: string | null;
  at: string;
}

export interface OwnWalletReady {
  chains: OwnChainRow[];
  totalNgn: number | null;
  /** The first deposit ($3) has arrived: sending is open for good. */
  started: boolean;
  /** Dollars still to add before the first deposit counts (null: a balance could not be read). */
  addMoreUsd: number | null;
  history: OwnSend[];
}

export type OwnWalletMe =
  | { enabled: false }
  | { enabled: true; network: "test" | "main"; minFirstDepositUsd: number; usdcFeePercent: number; wallet: OwnWalletReady | null };

export async function getOwnWallet(input: { accessToken: string }): Promise<OwnWalletMe> {
  return getJson("/wallet/own", { accessToken: input.accessToken, fallbackError: "Could not load your crypto wallet." });
}

export async function ownWalletChallenge(input: { accessToken: string }): Promise<{ code: string; network: "test" | "main" }> {
  return postJson("/wallet/own/challenge", {}, { accessToken: input.accessToken, fallbackError: "Your wallet could not be set up just now. Try again." });
}

export async function keepOwnAddresses(input: { accessToken: string; code: string; addresses: { chain: OwnChain; address: string; signature: string }[] }): Promise<{ ok: true }> {
  const { accessToken, ...body } = input;
  return postJson("/wallet/own/addresses", body, { accessToken, fallbackError: "Your wallet could not be set up just now. Try again." });
}

export async function ownSendInfo(input: { accessToken: string; chain: OwnChain; coin?: OwnCoin; to?: string; toTokenAccount?: string }): Promise<Record<string, unknown>> {
  const { accessToken, ...query } = input;
  const qs = Object.entries(query)
    .filter(([, v]) => typeof v === "string" && v)
    .map(([k, v]) => `${k}=${encodeURIComponent(v as string)}`)
    .join("&");
  return getJson(`/wallet/own/send-info?${qs}`, { accessToken, fallbackError: "The network did not answer. Try again." });
}

export async function ownSend(input: { accessToken: string; chain: OwnChain; signed: string; requestId: string; to?: string }): Promise<{ move: OwnSend }> {
  const { accessToken, ...body } = input;
  return postJson("/wallet/own/send", body, { accessToken, fallbackError: "Not sent. Your coins have not moved." });
}

/** A swap's price, one coin for the other on the same network, and what the phone needs to build it. */
export interface OwnSwapQuote {
  chain: OwnChain;
  from: OwnCoin;
  to: OwnCoin;
  inUnits: string;
  outUnits: string;
  /** The least it gets (the price less 0.5%); below that it does not happen. */
  minOutUnits: string;
  /** About what the network takes, in the network's own coin. */
  feeUnits: string;
  build: Record<string, unknown>;
}

export async function ownSwapQuote(input: { accessToken: string; chain: OwnChain; from: OwnCoin; units: string }): Promise<OwnSwapQuote> {
  const { accessToken, chain, from, units } = input;
  return getJson(`/wallet/own/swap-quote?chain=${chain}&from=${from}&units=${encodeURIComponent(units)}`, { accessToken, fallbackError: "Could not get a price. Try again." });
}

export async function ownSwap(input: { accessToken: string; chain: OwnChain; signed: string | string[]; requestId: string }): Promise<{ move: OwnSend }> {
  const { accessToken, ...body } = input;
  return postJson("/wallet/own/swap", body, { accessToken, fallbackError: "Not swapped. Your coins have not moved." });
}

export async function getOwnMove(input: { accessToken: string; id: string }): Promise<{ move: OwnSend }> {
  return getJson(`/wallet/own/moves/${encodeURIComponent(input.id)}`, { accessToken: input.accessToken, fallbackError: "Could not check that." });
}

export async function getOwnUsdcRate(input: { accessToken: string }): Promise<UsdcRate> {
  return getJson("/wallet/own/rate", { accessToken: input.accessToken, fallbackError: "Could not load the USDC rate." });
}

/* ── Crypto identity check (Prembly, 21 Dec 2026) ─────────────────────────
 * A rider verifies before a crypto wallet is made: details, BVN and consent
 * here, then Prembly's selfie page in the in-app browser. The server sends
 * the BVN to Prembly itself and asks Prembly for the result; the app only
 * asks the server how it stands. */

export type CryptoKycState = "NONE" | "PENDING" | "REVIEW" | "VERIFIED" | "FAILED" | "REJECTED";

export type CryptoKycStatus =
  | { enabled: false }
  | {
      enabled: true;
      status: CryptoKycState;
      tier: number;
      dailyLimitNgn: number;
      attemptsLeft: number;
      /** Rejected: the line Timi or Ike wrote for the rider. (Failed: use reasonCode.) */
      reason: string | null;
      /** Failed: NO_MATCH or IN_USE (older servers send none). */
      reasonCode?: string | null;
      verifiedAt: string | null;
      /** The name from the profile (or the one used last time): editable on Details. */
      prefill: { legalName: string };
      /** No email on the account: the check needs one, so it is added first. */
      needsEmail: boolean;
    };

export interface CryptoKycDetails {
  legalName: string;
  /** DD/MM/YYYY. */
  dob: string;
  address: string;
  state: string;
  bvn: string;
  /** 11 digits, taken once here (21 Dec 2026): checked by Prembly, then given to our naira partner; never kept. */
  nin?: string;
  consent: true;
}

export async function getCryptoKyc(input: { accessToken: string }): Promise<CryptoKycStatus> {
  return getJson("/crypto-kyc", { accessToken: input.accessToken, fallbackError: "Could not load your verification." });
}

export async function startCryptoKyc(input: { accessToken: string; details: CryptoKycDetails }): Promise<{ sessionUrl: string; doneUrl: string; status: CryptoKycState }> {
  return postJson("/crypto-kyc/start", input.details, { accessToken: input.accessToken, fallbackError: "We couldn't start the check right now. Try again in a few minutes." });
}

/** Asks the server to look the check up again now (after the rider is back from Prembly's page). */
export async function refreshCryptoKyc(input: { accessToken: string }): Promise<CryptoKycStatus> {
  return postJson("/crypto-kyc/refresh", {}, { accessToken: input.accessToken, fallbackError: "Could not check your verification." });
}

/** Naira → crypto through Linq (21 Dec 2026): the Naira box on Receive. USDC or XLM, on Stellar only (all Linq delivers). */
export type NairaStep = "verify" | "email" | "nin" | "wallet" | "usdc" | "ready";
export type NairaCoin = "USDC" | "XLM";
export type NairaOrderStep = "pay" | "received" | "sending" | "done" | "expired" | "failed" | "refunding" | "refunded";
export type NairaOrder = {
  id: string;
  coin: NairaCoin;
  chain: "stellar";
  /** The coin amount, whichever coin (older servers sent only this). */
  amountUsdc: number;
  amountCoin?: number;
  amountNgn: number;
  feeNgn: number;
  rate: number;
  bankName: string;
  accountNumber: string;
  accountName: string;
  expiresAt: string;
  /** Where the USDC goes: the Stellar address kept for the account (the phone's own, checked when it was made). */
  walletAddress: string;
  step: NairaOrderStep;
  createdAt: string;
  /** v2 (21 Dec 2026): what the rider was shown and gets (a new wallet: Linq sends XLM, the phone swaps it). */
  route?: "PLAIN" | "DIRECT" | "OPEN";
  getCoin?: NairaCoin;
  getAmount?: number;
  /** After Linq delivers: NEEDED/SWAPPED/SHORT_SWAP still has steps for the phone; DONE or SHORT finished. */
  finishState?: "NONE" | "NEEDED" | "SWAPPED" | "SHORT_SWAP" | "DONE" | "SHORT";
  /** The next thing this phone signs, worked out by the server from the chain; null: nothing. */
  finish?: NairaFinishStep | null;
};
/** Amounts in stroops (7 places). */
export type NairaFinishStep =
  | { step: "enableUsdc" }
  | { step: "swap"; sellUnits: string; leastUnits: string | null }
  | { step: "pay"; coin: NairaCoin; units: string; to: string };
export type NairaQuote = { quoteId: string; coin: NairaCoin; chain: "stellar"; get: number; payNgn: number; expiresAt: string; needsUsdc: boolean };
export type NairaStatus =
  | { enabled: false }
  | {
      enabled: true;
      step: NairaStep;
      coin: "USDC";
      chain: "stellar";
      /** NGN per USDC, Linq's live buying rate (null when it could not be read). */
      rate: number | null;
      /** What the naira can become, with each one's naira price (null: none right now). Servers before 21 Dec: absent. */
      coins?: { coin: NairaCoin; chain: "stellar"; rate: number | null }[];
      /** The rider's Stellar account: started (has had 1 XLM) and USDC switched on; null when unknown. */
      stellar?: { started: boolean | null; usdcOn: boolean | null };
      feeNgn: number;
      minUsdc: number;
      minNgn?: number | null;
      /** v2 servers: prices come from POST quote (one all-in figure, held a minute). */
      quote?: { minNgn: number | null; newWallet: boolean };
      dailyLimitNgn: number;
      leftTodayNgn: number;
      order: NairaOrder | null;
      /** A delivered order whose last steps are still for this phone. */
      finishing?: NairaOrder | null;
      /** The last 30 days' deposits, newest first, for Activity. */
      recent?: NairaOrder[];
    };

export async function getNairaDeposit(input: { accessToken: string }): Promise<NairaStatus> {
  return getJson("/wallet/own/naira", { accessToken: input.accessToken, fallbackError: "Could not load naira deposits." });
}

export async function confirmNairaNin(input: { accessToken: string; nin: string }): Promise<NairaStatus> {
  return postJson("/wallet/own/naira/nin", { nin: input.nin }, { accessToken: input.accessToken, fallbackError: "Could not confirm your NIN." });
}

/** Naira typed, the coin picked: the server works out the coins at Linq's rate and Linq gives the account. */
export async function createNairaOrder(input: { accessToken: string; coin: NairaCoin; amountNgn: number; walletAddress: string }): Promise<NairaOrder> {
  return postJson("/wallet/own/naira/order", { coin: input.coin, amountNgn: input.amountNgn, walletAddress: input.walletAddress }, { accessToken: input.accessToken, fallbackError: "Could not start the deposit." });
}

/** One all-in price for the naira typed, held a minute (v2 servers). */
export async function quoteNaira(input: { accessToken: string; coin: NairaCoin; amountNgn: number }): Promise<NairaQuote> {
  return postJson("/wallet/own/naira/quote", { coin: input.coin, amountNgn: input.amountNgn }, { accessToken: input.accessToken, fallbackError: "Could not get a price." });
}

/** The held price becomes Linq's bank account; the address this phone's words make goes with it. */
export async function orderNairaQuote(input: { accessToken: string; quoteId: string; walletAddress: string }): Promise<NairaOrder> {
  return postJson("/wallet/own/naira/order", { quoteId: input.quoteId, walletAddress: input.walletAddress }, { accessToken: input.accessToken, fallbackError: "Could not start the deposit." });
}

/** This phone did a finishing step (its own send or swap); the server checks it and says what is next. */
export async function finishNairaOrder(input: { accessToken: string; id: string; step: NairaFinishStep["step"]; moveId: string }): Promise<NairaOrder> {
  return postJson(`/wallet/own/naira/order/${encodeURIComponent(input.id)}/finish`, { step: input.step, moveId: input.moveId }, { accessToken: input.accessToken, fallbackError: "Could not finish the deposit." });
}

/** "I've sent it" on an unpaid deposit: the server sets it aside, so a new one may start (still followed if it was paid). */
export async function markNairaSent(input: { accessToken: string; id: string }): Promise<{ ok: true }> {
  return postJson(`/wallet/own/naira/order/${encodeURIComponent(input.id)}/sent`, {}, { accessToken: input.accessToken, fallbackError: "Could not save that." });
}

export async function getNairaOrder(input: { accessToken: string; id: string }): Promise<NairaOrder> {
  return getJson(`/wallet/own/naira/order/${encodeURIComponent(input.id)}`, { accessToken: input.accessToken, fallbackError: "Could not load the deposit." });
}

/* Crypto → naira (Timi, 1 Jan 2027): Swap into the Wheelers wallet, Withdraw to a bank, through Linq. Stellar only. */
export type CashoutCoin = "USDC" | "XLM";
export type CashoutTo = "WALLET" | "BANK";
export type CashoutStep = "send" | "sending" | "paid" | "done" | "expired" | "failed";
export type CashoutOrder = {
  id: string;
  to: CashoutTo;
  coin: CashoutCoin;
  chain: "stellar";
  amountCoin: number;
  /** The coin to send, in stroops. */
  units: string;
  amountNgn: number;
  rate: number;
  depositAddress: string;
  fromAddress: string;
  bankName: string;
  account: string;
  accountName: string;
  expiresAt: string;
  sent: boolean;
  step: CashoutStep;
  createdAt: string;
};
export type CashoutStatus =
  | { enabled: false }
  | {
      enabled: true;
      step: "verify" | "wallet" | "ready";
      chain: "stellar";
      rates: { coin: CashoutCoin; rate: number | null }[];
      banks: { code: string; name: string }[];
      wallet: { bankName: string; account: string } | null;
      open: CashoutOrder | null;
      recent: CashoutOrder[];
    };

export async function getCashout(input: { accessToken: string }): Promise<CashoutStatus> {
  return getJson("/wallet/own/cashout", { accessToken: input.accessToken, fallbackError: "Could not load cash out." });
}

export async function checkCashoutAccount(input: { accessToken: string; bankCode: string; accountNumber: string }): Promise<{ bankCode: string; bankName: string; accountName: string }> {
  return postJson("/wallet/own/cashout/account", { bankCode: input.bankCode, accountNumber: input.accountNumber }, { accessToken: input.accessToken, fallbackError: "Could not check that account." });
}

export async function createCashoutOrder(input: {
  accessToken: string;
  to: "wallet" | "bank";
  coin: CashoutCoin;
  amountCoin: number;
  walletAddress: string;
  bankCode?: string;
  accountNumber?: string;
}): Promise<CashoutOrder> {
  const { accessToken, ...body } = input;
  return postJson("/wallet/own/cashout/order", body, { accessToken, fallbackError: "Could not start the cash out." });
}

export async function reportCashoutSent(input: { accessToken: string; id: string; moveId: string }): Promise<CashoutOrder> {
  return postJson(`/wallet/own/cashout/order/${encodeURIComponent(input.id)}/sent`, { moveId: input.moveId }, { accessToken: input.accessToken, fallbackError: "Could not save the send." });
}

export async function getCashoutOrder(input: { accessToken: string; id: string }): Promise<CashoutOrder> {
  return getJson(`/wallet/own/cashout/order/${encodeURIComponent(input.id)}`, { accessToken: input.accessToken, fallbackError: "Could not load the cash out." });
}

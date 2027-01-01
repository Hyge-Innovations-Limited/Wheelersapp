/**
 * Always online (plan 2027-01-01-always-online-drivers, steps 7-8): the rules, with nothing native in them, so
 * they are tested on their own. The server says the mode (AUTO_ONLINE): off hides everything and blocks nothing;
 * shadow and on show the Stay online step and sheet; only on puts a driver online by itself.
 */

export type AutoOnlineMode = "off" | "shadow" | "on";

export type AutoOnlineState = {
  mode: AutoOnlineMode;
  enabled: boolean;
  /** The driver tapped Go Offline: left offline until they tap Go Online. */
  offByDriverAt: string | null;
  /** The 2 h "not there" pause, set by the server. */
  pausedUntil: string | null;
  previouslyOnline: boolean;
};

export const OFF_STATE: AutoOnlineState = { mode: "off", enabled: false, offByDriverAt: null, pausedUntil: null, previouslyOnline: false };

/** The server's answer, read defensively: anything odd (or an older server) is "off". */
export function parseAutoOnline(body: unknown): AutoOnlineState {
  if (!body || typeof body !== "object") return OFF_STATE;
  const b = body as Record<string, unknown>;
  const mode = b.mode === "on" || b.mode === "shadow" ? b.mode : "off";
  const iso = (v: unknown) => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? v : null);
  return {
    mode,
    enabled: b.enabled === true,
    offByDriverAt: iso(b.offByDriverAt),
    pausedUntil: iso(b.pausedUntil),
    previouslyOnline: b.previouslyOnline === true,
  };
}

export function pausedNow(state: Pick<AutoOnlineState, "pausedUntil">, now: number): boolean {
  return state.pausedUntil !== null && Date.parse(state.pausedUntil) > now;
}

/** Put online with no tap: mode on, said Yes, did not tap Go Offline, not paused. */
export function shouldAutoOnline(state: AutoOnlineState, now: number): boolean {
  return state.mode === "on" && state.enabled && state.offByDriverAt === null && !pausedNow(state, now);
}

/** The Stay online step and the sheet show at all. */
export function gateShown(state: AutoOnlineState): boolean {
  return state.mode !== "off";
}

/**
 * Go Online and Submit wait for every row only while the server says on. In shadow (the trial) the step shows
 * and readiness is collected, but "Not now" goes on: a trial never locks every driver out at once.
 */
export function gateBlocks(state: AutoOnlineState): boolean {
  return state.mode === "on";
}

export type PhoneReadiness = {
  platform: "android" | "ios";
  osVersion: string;
  brand: string;
  appVersion: string;
  locationAlways: boolean;
  locationPrecise: boolean;
  notifications: boolean;
  /** Phase 1 cannot read it: null. */
  batteryUnrestricted: boolean | null;
  /** Only a build with the background wake handler (Phase 2) says true. */
  backgroundCapable: boolean;
  /** The driver tapped "Done" on the battery card (Android) / Background App Refresh card (iPhone). */
  batteryConfirmed: boolean;
  backgroundRefreshConfirmed: boolean;
};

export type GateRowKey = "yes" | "location" | "notifications" | "battery" | "backgroundRefresh";
export type GateRow = { key: GateRowKey; ok: boolean };

/** Every row the step shows on this phone, and whether it is green. */
export function gateRows(phone: PhoneReadiness, saidYes: boolean): GateRow[] {
  const rows: GateRow[] = [
    { key: "yes", ok: saidYes },
    { key: "location", ok: phone.locationAlways && phone.locationPrecise },
    { key: "notifications", ok: phone.notifications },
  ];
  if (phone.platform === "android") rows.push({ key: "battery", ok: phone.batteryUnrestricted ?? phone.batteryConfirmed });
  else rows.push({ key: "backgroundRefresh", ok: phone.backgroundRefreshConfirmed });
  return rows;
}

export function gateOpen(rows: GateRow[]): boolean {
  return rows.every((row) => row.ok);
}

/** What the server is sent (the two local confirms stay on the phone). */
export function readinessReport(phone: PhoneReadiness): Record<string, unknown> {
  return {
    platform: phone.platform,
    osVersion: phone.osVersion,
    brand: phone.brand,
    appVersion: phone.appVersion,
    locationAlways: phone.locationAlways,
    locationPrecise: phone.locationPrecise,
    notifications: phone.notifications,
    // Phase 1 cannot read it: null (unknown), never the driver's "Done" passed off as the phone's state.
    batteryUnrestricted: phone.batteryUnrestricted,
    backgroundCapable: phone.backgroundCapable,
  };
}

/** The battery steps for this phone's maker (Android). */
export function batterySteps(brand: string): string {
  const b = brand.toLowerCase();
  if (b.includes("tecno") || b.includes("infinix")) {
    return "Settings → Battery → Battery optimization → Wheelers → Don't optimize. Then Phone Master → Auto-start → allow Wheelers.";
  }
  if (b.includes("itel")) {
    return "Settings → Battery → App optimization → Wheelers → Unrestricted. Then Phone Master → Auto-start → allow Wheelers.";
  }
  if (b.includes("samsung")) {
    return "Settings → Battery → Background usage limits → take Wheelers out of Sleeping apps, add it to Never sleeping apps. Battery → Unrestricted.";
  }
  if (b.includes("xiaomi") || b.includes("redmi") || b.includes("poco")) {
    return "Settings → Apps → Wheelers → Autostart on. Battery saver → No restrictions.";
  }
  return "Settings → Apps → Wheelers → Battery → Unrestricted, and allow background activity.";
}

/** Where to go when the phone will not ask for location again. */
export function locationSettingsPath(platform: "android" | "ios"): string {
  return platform === "ios"
    ? "Settings → Wheelers → Location → Always, and turn on Precise Location."
    : "Settings → Apps → Wheelers → Location → Allow all the time, and turn on Use precise location.";
}

export const BACKGROUND_REFRESH_STEPS = "Settings → General → Background App Refresh → turn on Wheelers. Keep Low Power Mode off while driving.";
export const WHY_ALWAYS_ONLINE = "Wheelers is new. We put approved drivers online when riders nearby are searching. Turn it off anytime in Settings.";

/** A tap on an Always online push asks Home for the sheet, or for Go Online (as a tap). Kept until Home takes it. */
export type AlwaysOnlineRequest = "sheet" | "go_online";
let pending: AlwaysOnlineRequest | null = null;
const listeners = new Set<(request: AlwaysOnlineRequest) => void>();

export function requestAlwaysOnline(request: AlwaysOnlineRequest): void {
  if (listeners.size === 0) { pending = request; return; }
  for (const listener of listeners) listener(request);
}

/** Home listens; a request made before it opened is handed over at once. */
export function onAlwaysOnlineRequest(listener: (request: AlwaysOnlineRequest) => void): () => void {
  listeners.add(listener);
  if (pending) { const p = pending; pending = null; listener(p); }
  return () => { listeners.delete(listener); };
}

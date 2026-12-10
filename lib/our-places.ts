/**
 * Our own place search (Timi, 10 Dec 2026: Google refused us; ours main, TomTom the backup, Google only for the map).
 * The app asks our server for places (GET /places/search: ours, else TomTom's) and for the name of the rider's own spot
 * (GET /places/reverse). Google is never asked, except:
 *   - the server says { provider: "google" } (SEARCH_PROVIDER=google there, the way back): Google, as before, for the
 *     next 10 minutes without asking again;
 *   - the server answers 404 (an older server without these routes): the same, so an OTA ahead of the server is safe.
 * Otherwise the server's answer is the answer, even when empty, and a failed search says so (SEARCH_FAILED).
 * A place from ours carries its pin, so picking it needs no second lookup anywhere. A pick is told to the server
 * (POST /places/pick: what was typed, what was picked, where in the list) so the search learns; never waited on.
 *
 * Google, last (Timi, 10 Dec 2026: "9 Tayo Joseph Street" was only in Google): every search says the app can show
 * Google's (&g=1) and carries one search session (&session=, new after a pick or 3 minutes). When neither of ours has
 * the words, the server lists Google's first, marked google and without a pin; picking one asks our server for its pin
 * (GET /places/place, same session, so Google bills the typing and the pick as one). The screen shows "Google Maps"
 * under a list with one in it (Google's rule with no Google map). The app's own Google key is never used for this.
 *
 * No Expo imports here: lib/our-places-setup.ts plugs in the server address, the sign-in and fetch; the tests their own.
 */

export const OWN_ID_PREFIX = "own:";
/**
 * How long our server may take. Measured from Lagos on 10 Dec 2026: the server (Stockholm) takes 1 to 2.6 s on a fresh
 * connection, more on weak LTE; 2.5 s turned slow moments into "could not search" (Timi's screenshot). A newer keystroke
 * replaces the search anyway, so a longer limit never makes anyone wait for an old one.
 */
const TIME_LIMIT_MS = 8_000;
const GOOGLE_FOR_MS = 10 * 60 * 1000;
const SPOTS_KEPT = 200;
/** A search session lasts until a pick, or this long without a search. */
const SESSION_FOR_MS = 3 * 60 * 1000;

/** One of ours (with its pin), or Google's through our server (google: true, no pin until it is picked: resolve). */
export type OwnPlace =
  | { id: string; title: string; subtitle: string; address: string; lat: number; lng: number; google?: false }
  | { id: string; title: string; subtitle: string; address: string; google: true };
export type OwnSpot = { lat: number; lng: number; address: string };

export interface OurPlacesDeps {
  baseUrl: () => string | null;
  token: () => Promise<string | null>;
  fetch: typeof fetch;
  now?: () => number;
  /** For tests: the time limit (8 s in the app). */
  timeLimitMs?: number;
  /** Where the rider is, for nearer answers first (rounded to about 100 m before it is sent). */
  position?: () => { lat: number; lng: number } | null;
  /** For tests: a new search session's token. */
  newSession?: () => string;
}

/** A search session's token: 32 letters and digits (Google takes up to 36). */
const makeSession = () => {
  let out = "";
  while (out.length < 32) out += Math.random().toString(36).slice(2);
  return out.slice(0, 32);
};

/** What a rider reads when our search is on and did not answer. */
export const SEARCH_FAILED = "We could not search for places just now. Check your connection and try again.";

export function createOurPlaces(deps: OurPlacesDeps) {
  const now = deps.now ?? Date.now;
  let googleUntil = 0;
  /** Pins of places ours showed, by suggestion id and by the words shown, newest last. */
  const byId = new Map<string, OwnSpot>();
  const byLabel = new Map<string, OwnSpot>();
  /** The last search ours answered: what was typed and the ids shown, in order (none when it found nothing). */
  let last: { typed: string; ids: string[] } | null = null;
  /** Google's suggestions shown, by id: no pin until picked. */
  const googleShown = new Map<string, string>();
  /** The search session: one for the typing and the pick that ends it. */
  let session: { token: string; at: number } | null = null;
  const sessionNow = (): string => {
    if (!session || now() - session.at > SESSION_FOR_MS) session = { token: (deps.newSession ?? makeSession)(), at: now() };
    else session.at = now();
    return session.token;
  };

  const keep = <T>(map: Map<string, T>, key: string, value: T) => {
    map.delete(key);
    map.set(key, value);
    if (map.size > SPOTS_KEPT) {
      const oldest = map.keys().next().value;
      if (oldest !== undefined) map.delete(oldest);
    }
  };

  const base = () => deps.baseUrl()?.replace(/\/+$/, "") || null;

  /** Ours is on when there is a server to ask, unless it lately said Google (or is too old to have our search). */
  const isOn = () => base() !== null && now() >= googleUntil;
  /** Ours did not answer: said, never Google. */
  const failed = (): null => {
    if (isOn()) throw new Error(SEARCH_FAILED);
    return null;
  };
  /** The server said Google, or has no such route: Google for the next 10 minutes. */
  const toGoogle = (): null => {
    googleUntil = now() + GOOGLE_FOR_MS;
    return null;
  };

  /** Ours (an empty list is an answer), or null: then the caller asks Google as before. */
  async function search(query: string): Promise<OwnPlace[] | null> {
    const typed = query.trim();
    last = null; // a pick only ever speaks for the search just made
    if (now() < googleUntil) return null;
    if (typed.length < 2) return isOn() ? [] : null;
    const url = base();
    if (!url) return null;
    const token = await deps.token().catch(() => null);
    if (!token) return failed();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), deps.timeLimitMs ?? TIME_LIMIT_MS);
    try {
      const at = deps.position?.() ?? null;
      const near = at && Number.isFinite(at.lat) && Number.isFinite(at.lng) ? `&lat=${at.lat.toFixed(3)}&lng=${at.lng.toFixed(3)}` : "";
      const google = `&g=1&session=${encodeURIComponent(sessionNow())}`;
      const ask = () => deps.fetch(`${url}/places/search?q=${encodeURIComponent(typed)}${near}${google}`, {
        headers: { authorization: `Bearer ${token}` },
        signal: controller.signal,
      });
      // A connection dropped on the way (not our time limit) is tried once more before anything is said.
      const response = await ask().catch((error) => {
        if (controller.signal.aborted) throw error;
        return ask();
      });
      if (response.status === 404) return toGoogle();
      if (!response.ok) return failed();
      const body = (await response.json()) as { provider?: unknown; places?: unknown };
      if (body?.provider === "google") return toGoogle();
      if (body?.provider !== "own" || !Array.isArray(body.places)) return failed();
      const places: OwnPlace[] = [];
      for (const raw of body.places as Record<string, unknown>[]) {
        const { id, name, area, address, lat, lng, google } = raw ?? {};
        if (typeof id !== "string" || typeof name !== "string" || !name.trim()) continue;
        const subtitle = typeof area === "string" ? area : "";
        const line = typeof address === "string" && address.trim() ? address : subtitle ? `${name}, ${subtitle}` : name;
        if (google === true && /^g[A-Za-z0-9_-]{8,300}$/.test(id)) {
          places.push({ id: `${OWN_ID_PREFIX}${id}`, title: name, subtitle, address: line, google: true });
          continue;
        }
        if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        places.push({ id: `${OWN_ID_PREFIX}${id}`, title: name, subtitle, address: line, lat, lng });
      }
      last = { typed, ids: places.map((p) => p.id) };
      for (const p of places) {
        if (p.google) { keep(googleShown, p.id, p.address); continue; }
        const spot = { lat: p.lat, lng: p.lng, address: p.address };
        keep(byId, p.id, spot);
        keep(byLabel, p.address.toLowerCase(), spot);
        keep(byLabel, (p.subtitle ? `${p.title}, ${p.subtitle}` : p.title).toLowerCase(), spot);
      }
      return places;
    } catch (error) {
      if (error instanceof Error && error.message === SEARCH_FAILED) throw error;
      return failed();
    } finally {
      clearTimeout(timer);
    }
  }

  /** The pin of a place ours showed, by the words it was shown with. */
  function spotForLabel(label: string): OwnSpot | null {
    return byLabel.get(label.trim().toLowerCase()) ?? null;
  }

  /** The pin of one of ours, by its suggestion id; null for Google's ids. */
  function spotForId(id: string): OwnSpot | null {
    return id.startsWith(OWN_ID_PREFIX) ? byId.get(id) ?? null : null;
  }

  /** A Google suggestion our server listed: its id. */
  const isGoogle = (id: string) => googleShown.has(id);

  /**
   * A picked suggestion's pin: ours at once; Google's asked of our server (GET /places/place) in the search's session,
   * which then ends. Null when it cannot be found (or is outside Lagos, or the server is unreachable).
   */
  async function resolve(id: string): Promise<OwnSpot | null> {
    const known = byId.get(id);
    if (known) return known;
    const address = googleShown.get(id);
    const url = base();
    if (!address || !url) return null;
    const token = await deps.token().catch(() => null);
    if (!token) return null;
    const used = session?.token;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), deps.timeLimitMs ?? TIME_LIMIT_MS);
    try {
      const response = await deps.fetch(
        `${url}/places/place?id=${encodeURIComponent(id.slice(OWN_ID_PREFIX.length))}${used ? `&session=${encodeURIComponent(used)}` : ""}`,
        { headers: { authorization: `Bearer ${token}` }, signal: controller.signal },
      );
      if (!response.ok) return null;
      const body = (await response.json()) as { place?: { lat?: unknown; lng?: unknown } };
      const lat = body?.place?.lat;
      const lng = body?.place?.lng;
      if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
      const spot = { lat, lng, address };
      keep(byId, id, spot);
      keep(byLabel, address.toLowerCase(), spot);
      return spot;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      if (session && session.token === used) session = null; // the pick ends the session
    }
  }

  /** Tell the server what was picked (ours), or that ours found nothing for what was typed (Google's pick). */
  function picked(id: string): void {
    if (!last) return;
    const ownPick = id.startsWith(OWN_ID_PREFIX);
    const position = ownPick ? last.ids.indexOf(id) : -1;
    if (ownPick && position < 0) return; // not from the last list: a recent place, nothing learned
    if (!ownPick && last.ids.length > 0) return; // ours had answers; Google's pick says nothing about ours
    const spot = ownPick ? byId.get(id) : null;
    const body = {
      typed: last.typed,
      placeId: ownPick ? id.slice(OWN_ID_PREFIX.length) : null,
      position: ownPick ? position : null,
      ...(spot ? { lat: spot.lat, lng: spot.lng } : {}),
    };
    last = null;
    const url = base();
    if (!url) return;
    void deps.token()
      .then((token) => token
        ? deps.fetch(`${url}/places/pick`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) })
        : undefined)
      .catch(() => undefined);
  }

  /**
   * The rider's own spot as words ("Herbert Macaulay Way, Yaba") from our server; null when it cannot say. Undefined
   * means "ask Google" (the server said so, or has no such route).
   */
  async function nameSpot(lat: number, lng: number): Promise<string | null | undefined> {
    if (!isOn()) return undefined;
    const url = base();
    if (!url) return undefined;
    const token = await deps.token().catch(() => null);
    if (!token) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), deps.timeLimitMs ?? TIME_LIMIT_MS);
    try {
      const response = await deps.fetch(`${url}/places/reverse?lat=${lat}&lng=${lng}`, {
        headers: { authorization: `Bearer ${token}` },
        signal: controller.signal,
      });
      if (response.status === 404) { toGoogle(); return undefined; }
      if (!response.ok) return null;
      const body = (await response.json()) as { provider?: unknown; label?: unknown };
      if (body?.provider === "google") { toGoogle(); return undefined; }
      return typeof body?.label === "string" && body.label.trim() ? body.label.trim() : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  return { search, spotForLabel, spotForId, picked, isOn, nameSpot, resolve, isGoogle };
}

/**
 * The app's one search: the server address and the sign-in are plugged in at start (lib/our-places-setup.ts, from
 * app/_layout.tsx). Until then, and in a test that never plugs them in, it answers nothing and Google is asked.
 */
let plugged: OurPlacesDeps | null = null;
export function configureOurPlaces(deps: OurPlacesDeps): void {
  plugged = deps;
}
export const ourPlaces = createOurPlaces({
  position: () => plugged?.position?.() ?? null,
  baseUrl: () => plugged?.baseUrl() ?? null,
  newSession: () => (plugged?.newSession ?? makeSession)(),
  token: () => (plugged ? plugged.token() : Promise.resolve(null)),
  fetch: (input, init) => (plugged ? plugged.fetch(input, init) : Promise.reject(new Error("not plugged in"))),
});

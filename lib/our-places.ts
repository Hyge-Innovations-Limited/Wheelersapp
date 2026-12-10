/**
 * Our own place search (Timi, 10 Dec 2026: our infra, not Google Maps; the backup is TomTom, not Google). The search box
 * asks our server (GET /places/search), which answers from ours, or from TomTom when ours has nothing.
 *   - the server says { provider: "own" }: its answer is the answer, even when empty. Google is not asked, and for the
 *     next 10 minutes a failed search says so instead of going to Google.
 *   - the server says { provider: "google" } (its switch, SEARCH_PROVIDER, is off): Google, as always, for the next
 *     10 minutes without asking again.
 *   - before the server has said either (no answer in 2.5 s, no sign-in, an error): Google for this search.
 * A place from ours carries its pin, so picking it needs no second lookup anywhere. A pick is told to the server
 * (POST /places/pick: what was typed, what was picked, where in the list) so the search learns; never waited on.
 *
 * No Expo imports here: lib/google-places.ts gives it the server address, the sign-in and fetch, and the tests their own.
 */

export const OWN_ID_PREFIX = "own:";
const TIME_LIMIT_MS = 2_500;
const GOOGLE_FOR_MS = 10 * 60 * 1000;
const SPOTS_KEPT = 200;

export type OwnPlace = { id: string; title: string; subtitle: string; address: string; lat: number; lng: number };
export type OwnSpot = { lat: number; lng: number; address: string };

export interface OurPlacesDeps {
  baseUrl: () => string | null;
  token: () => Promise<string | null>;
  fetch: typeof fetch;
  now?: () => number;
}

/** What a rider reads when our search is on and did not answer. */
export const SEARCH_FAILED = "We could not search for places just now. Check your connection and try again.";

export function createOurPlaces(deps: OurPlacesDeps) {
  const now = deps.now ?? Date.now;
  let googleUntil = 0;
  /** Until when the server last said ours is on: a failure then is said, never sent to Google. */
  let ownUntil = 0;
  /** Pins of places ours showed, by suggestion id and by the words shown, newest last. */
  const byId = new Map<string, OwnSpot>();
  const byLabel = new Map<string, OwnSpot>();
  /** The last search ours answered: what was typed and the ids shown, in order (none when it found nothing). */
  let last: { typed: string; ids: string[] } | null = null;

  const keep = <T>(map: Map<string, T>, key: string, value: T) => {
    map.delete(key);
    map.set(key, value);
    if (map.size > SPOTS_KEPT) {
      const oldest = map.keys().next().value;
      if (oldest !== undefined) map.delete(oldest);
    }
  };

  const base = () => deps.baseUrl()?.replace(/\/+$/, "") || null;

  /** True while the server has lately said ours is on. */
  const isOn = () => now() < ownUntil;
  /** Ours is on and did not answer: said, never Google. Before the server has said, Google as before. */
  const failed = (): null => {
    if (isOn()) throw new Error(SEARCH_FAILED);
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
    const timer = setTimeout(() => controller.abort(), TIME_LIMIT_MS);
    try {
      const response = await deps.fetch(`${url}/places/search?q=${encodeURIComponent(typed)}`, {
        headers: { authorization: `Bearer ${token}` },
        signal: controller.signal,
      });
      if (!response.ok) return failed();
      const body = (await response.json()) as { provider?: unknown; places?: unknown };
      if (body?.provider === "google") {
        googleUntil = now() + GOOGLE_FOR_MS;
        ownUntil = 0;
        return null;
      }
      if (body?.provider !== "own" || !Array.isArray(body.places)) return failed();
      ownUntil = now() + GOOGLE_FOR_MS;
      const places: OwnPlace[] = [];
      for (const raw of body.places as Record<string, unknown>[]) {
        const { id, name, area, address, lat, lng } = raw ?? {};
        if (typeof id !== "string" || typeof name !== "string" || !name.trim() || typeof lat !== "number" || typeof lng !== "number"
          || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        const subtitle = typeof area === "string" ? area : "";
        const line = typeof address === "string" && address.trim() ? address : subtitle ? `${name}, ${subtitle}` : name;
        places.push({ id: `${OWN_ID_PREFIX}${id}`, title: name, subtitle, address: line, lat, lng });
      }
      last = { typed, ids: places.map((p) => p.id) };
      for (const p of places) {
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

  return { search, spotForLabel, spotForId, picked, isOn };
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
  baseUrl: () => plugged?.baseUrl() ?? null,
  token: () => (plugged ? plugged.token() : Promise.resolve(null)),
  fetch: (input, init) => (plugged ? plugged.fetch(input, init) : Promise.reject(new Error("not plugged in"))),
});

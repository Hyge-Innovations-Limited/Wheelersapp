/**
 * Events in Lagos (Timi, 5 Dec 2026): what the Events screen and the card on Ride home show. The list is the
 * server's one list (GET /events, `all`): hand-checked events kept true by the events worker. The card's one button
 * is Book a ride; ticketUrl is only the event's name on the server, never opened. Nothing here touches the phone or the network, so it is tested
 * as it is (__tests__/events.test.mjs).
 */
export type EventKind = "party" | "conference";
export type AppEvent = {
  id: string;
  kind: EventKind;
  name: string;
  /** Who is on stage. */
  act?: string;
  /** The day in Lagos, YYYY-MM-DD. */
  date: string;
  /** When it starts in Lagos, HH:MM. */
  time?: string;
  venue: string;
  area: string;
  /** "From ₦35,000", "Free". */
  price?: string;
  soldOut: boolean;
  /** The organiser's poster, shown from their address. */
  image?: string;
  ticketUrl: string;
};

const words = (value: unknown, max: number): string | null =>
  typeof value === "string" && value.trim() && value.length <= max ? value.trim() : null;

/** An https address, or null: nothing else is ever opened or shown. */
export function httpsUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 800) return null;
  const match = /^https:\/\/([a-z0-9.-]+)(?:[/?#]|$)/i.exec(value);
  return match && match[1].includes(".") && !/\s/.test(value) ? value : null;
}

function readEvent(raw: unknown): AppEvent | null {
  if (typeof raw !== "object" || raw === null) return null;
  const e = raw as Record<string, unknown>;
  const id = words(e.id, 160);
  const name = words(e.name, 140);
  const venue = words(e.venue, 120);
  const area = words(e.area, 80);
  const ticketUrl = httpsUrl(e.ticketUrl);
  if (!id || !name || !venue || !area || !ticketUrl) return null;
  if (e.kind !== "party" && e.kind !== "conference") return null;
  if (typeof e.date !== "string" || !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(e.date)) return null;
  const time = typeof e.time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(e.time) ? e.time : undefined;
  const act = words(e.act, 120) ?? undefined;
  const price = words(e.price, 40) ?? undefined;
  const image = httpsUrl(e.image) ?? undefined;
  return {
    id, kind: e.kind, name, date: e.date, venue, area, ticketUrl, soldOut: e.soldOut === true,
    ...(time ? { time } : {}), ...(act ? { act } : {}), ...(price ? { price } : {}), ...(image ? { image } : {}),
  };
}

/**
 * The list from what the server sent, each line checked; one that is not as expected is left out. An older server
 * sends no `all`: then there is nothing to show, and the card and screen stay away.
 */
export function readEvents(body: unknown): AppEvent[] {
  const all = typeof body === "object" && body !== null ? (body as { all?: unknown }).all : null;
  if (!Array.isArray(all)) return [];
  const seen = new Set<string>();
  const events: AppEvent[] = [];
  for (const raw of all.slice(0, 200)) {
    const event = readEvent(raw);
    if (!event || seen.has(event.id)) continue;
    seen.add(event.id);
    events.push(event);
  }
  return events;
}

/** Lagos is an hour ahead of UTC all year. */
const lagos = (date: string, time: string) => Date.parse(`${date}T${time}:00+01:00`);

/** An event is shown until 6 the next morning in Lagos: the parties run past midnight. A kept copy can be old. */
export const stillOn = (event: AppEvent, now: number) => now < lagos(event.date, "06:00") + 86_400_000;
export const upcoming = (events: AppEvent[], now: number) => events.filter((event) => stillOn(event, now));

const WEEKDAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The date tile: SAT / 19 / DEC. Worked out from the day itself, so the phone's own time zone changes nothing. */
export function eventDay(date: string): { weekday: string; day: string; month: string } {
  const [year, month, day] = date.split("-").map(Number);
  return { weekday: WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()], day: String(day), month: MONTHS[month - 1] };
}

/** "17:00" as 5 PM, "17:30" as 5:30 PM. */
export function eventTime(time: string): string {
  const [hour, minute] = time.split(":").map(Number);
  return `${hour % 12 || 12}${minute ? `:${String(minute).padStart(2, "0")}` : ""} ${hour < 12 ? "AM" : "PM"}`;
}

/** "5 PM · The Lekki Coliseum, Lekki Phase 1"; without a time, the place alone. */
export const eventWhere = (event: AppEvent) => `${event.time ? `${eventTime(event.time)} · ` : ""}${event.venue}, ${event.area}`;

/** "From ₦35,000" as a small From and the figure; "Free" and the rest as they are. */
export function eventPrice(price: string): { lead: string; amount: string } {
  const from = /^From\s+(.+)$/.exec(price);
  return from ? { lead: "From", amount: from[1] } : { lead: "", amount: price };
}

/** Book a ride: what goes in the To field. */
export const rideDestination = (event: AppEvent) => `${event.venue}, ${event.area}`;

/** The filter is offered only when there is something of each kind to pick between. */
export const hasBothKinds = (events: AppEvent[]) => events.some((e) => e.kind === "party") && events.some((e) => e.kind === "conference");
export const ofKind = (events: AppEvent[], kind: EventKind | "all") => (kind === "all" ? events : events.filter((e) => e.kind === kind));

/** Under "Events" on Ride home: "Lagos this December" while the next event is this month, "Lagos" otherwise. */
export function eventsLine(events: AppEvent[], now: number): string {
  const first = events[0];
  if (!first) return "Lagos";
  const today = new Date(now + 3_600_000).toISOString().slice(0, 7);
  return first.date.slice(0, 7) === today ? `Lagos this ${MONTH_NAMES[Number(first.date.slice(5, 7)) - 1]}` : "Lagos";
}

/** The first few posters, for the card on Ride home. */
export const posters = (events: AppEvent[], count = 3) => events.filter((e) => e.image).slice(0, count).map((e) => ({ id: e.id, image: e.image as string }));

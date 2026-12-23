/** "9:30 AM", "Tomorrow, 9:30 AM" or "Sat 27 Dec, 9:30 AM" in Lagos time, as the server says it. */
const LAGOS_OFFSET_MS = 60 * 60_000;

function lagosParts(at: Date): Date {
  return new Date(at.getTime() + LAGOS_OFFSET_MS);
}

function clock(d: Date): string {
  const h = d.getUTCHours();
  const m = d.getUTCMinutes();
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function scheduledWhen(iso: string | undefined, now: Date = new Date()): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const d = lagosParts(at);
  const today = lagosParts(now);
  const dayKey = (x: Date) => `${x.getUTCFullYear()}-${x.getUTCMonth()}-${x.getUTCDate()}`;
  const tomorrow = new Date(today.getTime() + 24 * 60 * 60_000);
  if (dayKey(d) === dayKey(today)) return clock(d);
  if (dayKey(d) === dayKey(tomorrow)) return `Tomorrow, ${clock(d)}`;
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}, ${clock(d)}`;
}

/** "Scheduled ride · 9:30 AM", or null for a ride for now. */
export function scheduledLabel(offer: { scheduled?: boolean; scheduledFor?: string }, now?: Date): string | null {
  if (offer.scheduled !== true) return null;
  const when = scheduledWhen(offer.scheduledFor, now);
  return when ? `Scheduled ride · ${when}` : 'Scheduled ride';
}

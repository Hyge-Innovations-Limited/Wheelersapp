/**
 * The date of birth picker (Timi, 21 Dec 2026): day, month and year columns in place of typing DD/MM/YYYY.
 * No React here, so it is tested in node. The value stays DD/MM/YYYY, as the typed field gave.
 */

export const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

export type BirthParts = { day: number | null; month: number | null; year: number | null };

/** Days in a month (1–12) of a year; a year not chosen yet counts as a leap year, so 29 Feb stays possible. */
export function daysIn(month: number, year: number | null): number {
  if (month === 2) return year === null || (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/** The years to choose from, newest first: 18 years ago (the youngest allowed) back 100 years. */
export function birthYears(now = new Date()): number[] {
  const newest = now.getFullYear() - 18;
  return Array.from({ length: 101 }, (_, i) => newest - i);
}

/** "12/03/1994" → its parts; anything else → nothing chosen. */
export function partsOf(dob: string): BirthParts {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(dob.trim());
  if (!match) return { day: null, month: null, year: null };
  return { day: Number(match[1]), month: Number(match[2]), year: Number(match[3]) };
}

/** A day that no longer fits the month (31 then Feb) comes down to the month's last day. */
export function fitDay(parts: BirthParts): BirthParts {
  if (parts.day === null || parts.month === null) return parts;
  return { ...parts, day: Math.min(parts.day, daysIn(parts.month, parts.year)) };
}

/** The parts as DD/MM/YYYY, or "" until all three are chosen. */
export function dobOf(parts: BirthParts): string {
  const { day, month, year } = fitDay(parts);
  if (day === null || month === null || year === null) return "";
  return `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}/${year}`;
}

/** "12/03/1994" → "12 Mar 1994", for the field. */
export function dobWords(dob: string): string {
  const { day, month, year } = partsOf(dob);
  return day === null || month === null || year === null ? "" : `${day} ${MONTH_NAMES[month - 1]} ${year}`;
}

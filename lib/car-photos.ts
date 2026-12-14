/**
 * The car photos at sign-up (Timi, 14 Dec 2026; was 7 to 10 loose photos): three
 * places, front, back and a side view. Front and back are needed; the side is
 * optional. Each photo keeps its place in the list (an empty string where none
 * is taken yet), so the admin can tell which is which: they are sent in this order.
 */
export type CarPhotoSlot = { key: "front" | "back" | "side"; label: string; optional: boolean };

export const CAR_PHOTO_SLOTS: readonly CarPhotoSlot[] = [
  { key: "front", label: "Front", optional: false },
  { key: "back", label: "Back", optional: false },
  { key: "side", label: "Side", optional: true },
];

/** Front and back are in. */
export function carPhotosReady(photos: readonly string[]): boolean {
  return CAR_PHOTO_SLOTS.every((slot, i) => slot.optional || Boolean(photos[i]));
}

/** The list with one place set (a photo) or cleared (null); always the three places, no more. */
export function withCarPhoto(photos: readonly string[], index: number, uri: string | null): string[] {
  const next = CAR_PHOTO_SLOTS.map((_, i) => photos[i] || "");
  if (index >= 0 && index < next.length) next[index] = uri ?? "";
  return next;
}

/** What is sent: the photos taken, front first, places with none left out. */
export function carPhotosToSend(photos: readonly string[]): string[] {
  return photos.slice(0, CAR_PHOTO_SLOTS.length).filter((uri) => Boolean(uri));
}

/** Any car photo taken at all. */
export const hasAnyCarPhoto = (photos: readonly string[]): boolean => photos.some((uri) => Boolean(uri));

/**
 * The car photos at sign-up (Timi, 14 Dec 2026; was 7 to 10 loose photos): three
 * places, front, back and a side view. Front and back are needed; the side is
 * optional. Each photo keeps its place in the list (an empty string where none
 * is taken yet), so the admin can tell which is which: they are sent in this order.
 */
export type CarPlace = "front" | "back" | "boot" | "side";
export type CarPhotoSlot = { key: CarPlace; label: string; hint?: string; optional: boolean };

/**
 * The open boot too (Timi, 21 Dec 2026: it shows whether the car carries a gas tank). Camera only.
 * The boot is last here because a saved draft keeps photos by place in this order: a draft from
 * before has front, back, side, and its side must stay the side. Screens show the optional one last.
 */
export const CAR_PHOTO_SLOTS: readonly CarPhotoSlot[] = [
  { key: "front", label: "Front", optional: false },
  { key: "back", label: "Back", optional: false },
  { key: "side", label: "Side", optional: true },
  { key: "boot", label: "Boot", hint: "Open it", optional: false },
];

/** The places in the order they are shown: needed first, the optional side last. */
export const CAR_PHOTO_ORDER: readonly number[] = CAR_PHOTO_SLOTS.map((_, i) => i)
  .sort((a, b) => Number(CAR_PHOTO_SLOTS[a]!.optional) - Number(CAR_PHOTO_SLOTS[b]!.optional));

/** Front, back and boot are in. */
export function carPhotosReady(photos: readonly string[]): boolean {
  return CAR_PHOTO_SLOTS.every((slot, i) => slot.optional || Boolean(photos[i]));
}

/** The list with one place set (a photo) or cleared (null); always every place, no more. */
export function withCarPhoto(photos: readonly string[], index: number, uri: string | null): string[] {
  const next = CAR_PHOTO_SLOTS.map((_, i) => photos[i] || "");
  if (index >= 0 && index < next.length) next[index] = uri ?? "";
  return next;
}

/** What is sent: the photos taken, front first, places with none left out. */
export function carPhotosToSend(photos: readonly string[]): string[] {
  return photos.slice(0, CAR_PHOTO_SLOTS.length).filter((uri) => Boolean(uri));
}

/** The place of each photo carPhotosToSend sends, in the same order, so the server knows which is which. */
export function carPhotoPlacesToSend(photos: readonly string[]): CarPlace[] {
  return CAR_PHOTO_SLOTS.filter((_, i) => Boolean(photos[i])).map((slot) => slot.key);
}

/** Any car photo taken at all. */
export const hasAnyCarPhoto = (photos: readonly string[]): boolean => photos.some((uri) => Boolean(uri));

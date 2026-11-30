/** Kept under the price on a short phone, so the search's news and Cancel search always show. */
const BODY_MIN = 170;

/** Where the Finding drivers panel starts: under the map (its corners over it), higher on a short phone or with large text. */
export function findingSheetTop({ height, mapHeight, peekHeight, topInset }: { height: number; mapHeight: number; peekHeight: number; topInset: number }): number {
  const under = mapHeight - 24;
  return Math.round(Math.max(topInset + 72, Math.min(under, height - peekHeight - BODY_MIN)));
}

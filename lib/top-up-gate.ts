/**
 * A driver who owes Wheelers past the cash limit (Timi, 6 Dec 2026): they still see requests, and the moment they
 * try to take one, name a price or counter, a popup says "Top up your wallet to continue". No amount: the wallet
 * shows it. The rider never sees them. Nothing else in the app changes for them.
 *
 * Two things open the popup: the bid itself (lib/driver-session.tsx reads the wallet the phone already has, so it
 * is instant and nothing is sent), and the server's refusal of a bid (code DRIVER_OWES), for a phone whose copy of
 * the wallet was old.
 *
 * The popup is drawn by the screen the driver is on (components/TopUpSheet.tsx): a sheet belongs to the screen that
 * is showing, so the one that asked last, and only while it is in front, gets the news.
 */
export const TOP_UP_MESSAGE = 'Top up your wallet to continue';
/** The server's code for the same refusal. */
export const DRIVER_OWES_CODE = 'DRIVER_OWES';

/** Thrown by a bid that was stopped for the popup: the screen that sent it shows nothing more. */
export class TopUpNeeded extends Error {
  constructor() {
    super(TOP_UP_MESSAGE);
    this.name = 'TopUpNeeded';
  }
}

export function isTopUpNeeded(error: unknown): boolean {
  return error instanceof TopUpNeeded || (error instanceof Error && error.name === 'TopUpNeeded');
}

type Listener = () => void;
const hosts: Listener[] = [];

/** A screen in front that can draw the popup. Returns how to leave. */
export function hostTopUp(listener: Listener): () => void {
  hosts.push(listener);
  return () => {
    const at = hosts.lastIndexOf(listener);
    if (at !== -1) hosts.splice(at, 1);
  };
}

/** Show the popup on the screen in front. False when no screen can: the caller says it its own way. */
export function askTopUp(): boolean {
  const front = hosts[hosts.length - 1];
  if (!front) return false;
  front();
  return true;
}

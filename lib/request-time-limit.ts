/**
 * Every request to the server has a time limit (Timi, 27 Nov 2026). On a mobile network a request that never answers
 * is more common than one that fails: a plain fetch then waits for ever, the screen loads for ever, and the rider had to
 * leave the app and come back (the phone dropped the stuck connection) before the price came.
 *
 *   a read (any GET, and the price of a trip)   15 s, then one more go on a new connection; it changes nothing
 *   an action (book, pay, NIN, papers…)         120 s, never sent again by the app, and no "try again" when it gets no
 *                                                 answer: the server may still be doing it (a crypto withdrawal sent
 *                                                 twice pays twice). Longer than the slowest (an ID check may take 90 s)
 *
 * Only no answer or a dropped connection is tried again: an answer from the server, even an error, is the answer.
 */

export const READ_TIME_LIMIT_MS = 15_000;
export const ACTION_TIME_LIMIT_MS = 120_000;
export const RETRY_PAUSE_MS = 1_000;

export const NO_ANSWER_MESSAGE = "Your network is slow. Try again.";
/** An action may have gone through: they look first. */
export const ACTION_NO_ANSWER_MESSAGE = "No answer yet. It may have gone through, so check before doing it again.";

/** The server did not answer in time (the request was cut, so its connection is not used again). */
export class NoAnswerError extends Error {
  constructor(message: string = NO_ANSWER_MESSAGE) {
    super(message);
    this.name = "NoAnswerError";
  }
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface TimedAnswer {
  response: Response;
  /** The body read as JSON; null when there is none. */
  payload: unknown;
}

/** One go: the answer and its body within the limit, or NoAnswerError. A dropped connection throws as fetch does. */
export async function fetchJsonOnce(fetchFn: FetchLike, url: string, init: RequestInit, limitMs: number): Promise<TimedAnswer> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const noAnswer = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      // Said first, then cut: the cut makes fetch throw too, and the rider should read "slow", not "aborted".
      reject(new NoAnswerError());
      controller.abort();
    }, limitMs);
  });
  const answer = (async () => {
    const response = await fetchFn(url, { ...init, signal: controller.signal });
    const payload = await response.json().catch(() => null);
    return { response, payload };
  })();
  try {
    return await Promise.race([answer, noAnswer]);
  } finally {
    clearTimeout(timer);
  }
}

/** A request with its limit; a read gets one more go after a short pause when the first got no answer. */
export async function fetchJsonWithin(
  fetchFn: FetchLike,
  url: string,
  init: RequestInit,
  options: { read: boolean; limitMs?: number; sleep?: (ms: number) => Promise<void> },
): Promise<TimedAnswer> {
  const limitMs = options.limitMs ?? (options.read ? READ_TIME_LIMIT_MS : ACTION_TIME_LIMIT_MS);
  try {
    return await fetchJsonOnce(fetchFn, url, init, limitMs);
  } catch (error) {
    if (!options.read) throw error instanceof NoAnswerError ? new NoAnswerError(ACTION_NO_ANSWER_MESSAGE) : error;
    await (options.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms))))(RETRY_PAUSE_MS);
    return fetchJsonOnce(fetchFn, url, init, limitMs);
  }
}

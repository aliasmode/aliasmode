/** The error of this computer's clock, which all its profiles would show a site that compares it with its own. */

let measured = { error: 0, sinceStart: 0 };

/** How far the clock is ahead of the time this process has run. It changes when the clock is set or the computer sleeps. */
const sinceStart = (): number => Date.now() - performance.now();

/**
 * Compare this computer's clock with the `Date` header of an answer to a request that ran between the two
 * times. The header has whole seconds. An error counts from 1.5 seconds on, and only when the server did not
 * give its time somewhere within a slow request. An answer that fits the newest error leaves it as it is.
 */
export function noteServerDate(date: string | null | undefined, startedAt: number, answeredAt: number): void {
  const server = Date.parse(date ?? "");
  if (Number.isNaN(server)) return;
  const error = Math.round((startedAt + answeredAt) / 2 - (server + 500));
  const halfRequest = (answeredAt - startedAt) / 2;
  const newest = clockError();
  // Half a second for the whole seconds of each of the two headers.
  if (newest && Math.abs(error - newest) <= 1_000 + halfRequest) return;
  const known = Math.abs(error) > Math.max(1_500, 500 + halfRequest);
  measured = { error: known ? error : 0, sinceStart: sinceStart() };
}

/** How many milliseconds this computer's clock is ahead (negative: behind); 0 when it is right or was not measured since it was last set. */
export function clockError(): number {
  return Math.abs(sinceStart() - measured.sinceStart) > 1_500 ? 0 : measured.error;
}

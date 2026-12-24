/**
 * The server's time on the visitor's device (RF-30). Every answer carries the
 * server's clock, and the server read it at some point between the request and
 * the answer, so each one bounds how far the device's own clock is off.
 */

export interface Clock {
  /** What to add to the device's clock to get the server's, in milliseconds. */
  offsetMs: number;
  /** How far the offset may be from the truth. */
  errorMs: number;
}

/**
 * Takes the time of a new answer. The offset stays while it agrees with what
 * the new answer allows, so the trains do not jitter with the network, and it
 * changes when the answer is more precise or the device's clock has moved.
 */
export function updateClock(clock: Clock | null, serverMs: number, sentAtMs: number, receivedAtMs: number): Clock {
  const errorMs = Math.max(0, (receivedAtMs - sentAtMs) / 2);
  const offsetMs = serverMs - (sentAtMs + receivedAtMs) / 2;
  if (clock && Math.abs(clock.offsetMs - offsetMs) <= errorMs + clock.errorMs && clock.errorMs <= errorMs) return clock;
  return { offsetMs, errorMs };
}

/** Server time in Unix seconds, for a moment of the device's clock. */
export const serverSeconds = (clock: Clock, deviceMs: number): number => (deviceMs + clock.offsetMs) / 1000;

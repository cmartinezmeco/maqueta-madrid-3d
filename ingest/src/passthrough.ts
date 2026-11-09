/**
 * The ingestion worker does not decode the feeds: it checks the header and
 * stores the bytes untouched. Decoding happens in the browser.
 */
import { readHeaderTimestamp } from "./header.js";

/** Renfe's clock and ours may differ a little; beyond this a timestamp is "in the future". */
export const CLOCK_TOLERANCE_S = 60;

export type CheckReason = "new" | "unchanged" | "unreadable" | "backwards" | "future";

export interface CheckResult {
  publish: boolean;
  reason: CheckReason;
  sourceTs: number | null;
  size: number;
}

/**
 * Decide whether a freshly downloaded feed replaces the stored one.
 * `previousTs` is the source timestamp of the stored feed (null if none);
 * `now` is the current time in Unix seconds.
 */
export function checkFeed(data: Uint8Array, previousTs: number | null, now: number): CheckResult {
  const sourceTs = readHeaderTimestamp(data);
  const result = (publish: boolean, reason: CheckReason): CheckResult => ({
    publish,
    reason,
    sourceTs,
    size: data.length,
  });
  if (sourceTs === null) return result(false, "unreadable");
  if (sourceTs > now + CLOCK_TOLERANCE_S) return result(false, "future");
  if (previousTs !== null && sourceTs < previousTs) return result(false, "backwards");
  if (previousTs !== null && sourceTs === previousTs) return result(false, "unchanged");
  return result(true, "new");
}

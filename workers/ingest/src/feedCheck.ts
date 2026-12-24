/**
 * Decides what to do with each download of a Renfe feed. The ingestion never
 * decodes the feeds: it only reads the header timestamp and stores the bytes
 * untouched. Decoding happens in the browser.
 */
import { readHeaderTimestamp } from "./header.js";

/** Renfe's clock and ours may differ a little; beyond this a timestamp is "in the future". */
export const CLOCK_TOLERANCE_S = 60;

/** A D1 row holds at most 2 MB. Renfe's feeds are about 30–50 KB. */
export const MAX_BODY_BYTES = 1_000_000;

/** The four results of an attempt, per feed (RF-3). */
export type Outcome = "ok" | "unchanged" | "renfe_error" | "own_error";

/** As stored in the log: `skipped` marks a feed that was not due in that round. */
export type LoggedOutcome = Outcome | "skipped";

/** What went wrong with D1. Rows from before 24/12/2026 only say `store_failed`. */
export type StoreReason = "read_failed" | "read_timeout" | "save_failed" | "save_timeout";

/** Why a feed ended with its outcome. `http_<status>` for non-200 answers. */
export type Reason =
  | "new"
  | "unchanged"
  | "unreadable"
  | "backwards"
  | "future"
  | "too_large"
  | "timeout"
  | "network"
  | StoreReason
  | `http_${number}`;

/** What came back from Renfe, before looking inside. */
export type Download =
  | { kind: "response"; status: number; body: Uint8Array }
  | { kind: "timeout" }
  | { kind: "network" };

export interface FeedResult {
  /** True when the bytes must replace the stored snapshot of this feed. */
  publish: boolean;
  outcome: Outcome;
  reason: Reason;
  /** Header timestamp in Unix seconds, when it could be read. */
  sourceTs: number | null;
  /** Bytes received, null when nothing arrived. */
  size: number | null;
}

/**
 * Check a body that arrived with status 200.
 * `previousTs` is the header timestamp of the stored snapshot (null if none);
 * `now` is the current time in Unix seconds.
 */
export function checkFeed(data: Uint8Array, previousTs: number | null, now: number): FeedResult {
  const size = data.length;
  if (size > MAX_BODY_BYTES) return renfeError("too_large", null, size);
  const sourceTs = readHeaderTimestamp(data);
  if (sourceTs === null) return renfeError("unreadable", null, size);
  if (sourceTs > now + CLOCK_TOLERANCE_S) return renfeError("future", sourceTs, size);
  if (previousTs !== null && sourceTs < previousTs) return renfeError("backwards", sourceTs, size);
  if (previousTs !== null && sourceTs === previousTs) {
    return { publish: false, outcome: "unchanged", reason: "unchanged", sourceTs, size };
  }
  return { publish: true, outcome: "ok", reason: "new", sourceTs, size };
}

/** Check any download, including the ones where Renfe did not answer properly. */
export function checkDownload(download: Download, previousTs: number | null, now: number): FeedResult {
  if (download.kind === "timeout") return renfeError("timeout", null, null);
  if (download.kind === "network") return renfeError("network", null, null);
  if (download.status !== 200) return renfeError(`http_${download.status}`, null, download.body.length);
  return checkFeed(download.body, previousTs, now);
}

/** The feed was valid but could not be saved: our own failure (RF-3). */
export function storeFailed(result: FeedResult, reason: StoreReason): FeedResult {
  return { ...result, publish: false, outcome: "own_error", reason };
}

function renfeError(reason: Reason, sourceTs: number | null, size: number | null): FeedResult {
  return { publish: false, outcome: "renfe_error", reason, sourceTs, size };
}

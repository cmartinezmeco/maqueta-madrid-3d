/**
 * The ingestion log (RF-3): one row per attempt with the result of each feed,
 * and the 24 h summary built from those rows.
 */
import type { FeedResult, LoggedOutcome, Outcome } from "./feedCheck.js";

export const FEEDS = ["positions", "trips", "alerts"] as const;
export type Feed = (typeof FEEDS)[number];

export const ROUNDS_PER_MINUTE = 3;
export const SLOT_MS = 60_000 / ROUNDS_PER_MINUTE;

const DAY_MS = 86_400_000;
/** RF-3 asks for at least 7 days; one more keeps a margin. */
export const LOG_RETENTION_MS = 8 * DAY_MS;

export interface Attempt {
  /** When the round started, Unix milliseconds (UTC). Unique per attempt. */
  attemptedAtMs: number;
  /** 0, 1 or 2: the slot of the Worker that ran it. */
  round: number;
  /** null for a feed that was not due in this round (alerts outside slot 0). */
  feeds: Record<Feed, FeedResult | null>;
}

/** Flat row as stored in the `ingest_log` table. */
export interface LogRow {
  attempted_at_ms: number;
  round: number;
  positions_outcome: LoggedOutcome;
  positions_reason: string;
  positions_size: number | null;
  positions_source_ts: number | null;
  trips_outcome: LoggedOutcome;
  trips_reason: string;
  trips_size: number | null;
  trips_source_ts: number | null;
  alerts_outcome: LoggedOutcome;
  alerts_reason: string;
  alerts_size: number | null;
  alerts_source_ts: number | null;
}

export const LOG_COLUMNS = [
  "attempted_at_ms",
  "round",
  ...FEEDS.flatMap((feed) => [`${feed}_outcome`, `${feed}_reason`, `${feed}_size`, `${feed}_source_ts`]),
] as (keyof LogRow)[];

export function toLogRow(attempt: Attempt): LogRow {
  const row: Record<string, unknown> = { attempted_at_ms: attempt.attemptedAtMs, round: attempt.round };
  for (const feed of FEEDS) {
    const result = attempt.feeds[feed];
    row[`${feed}_outcome`] = result?.outcome ?? "skipped";
    row[`${feed}_reason`] = result?.reason ?? "not_due";
    row[`${feed}_size`] = result?.size ?? null;
    row[`${feed}_source_ts`] = result?.sourceTs ?? null;
  }
  return row as unknown as LogRow;
}

/** Only what the summary needs, so the query reads little. */
export type SummaryRow = Pick<LogRow, "attempted_at_ms" | "positions_outcome" | "trips_outcome" | "alerts_outcome">;

/** One attempt that could not be saved, for the daily check. */
export interface OwnFailure {
  atMs: number;
  reason: string;
}

export type OutcomeCounts = Record<Outcome, number>;

export interface Summary {
  /** Start and end of the window, Unix milliseconds. */
  fromMs: number;
  toMs: number;
  /** Rounds that should have run in the window. */
  expected: number;
  /** Rounds with a row in the log. */
  done: number;
  /** Expected rounds without a row: they never ran, or could not even log. */
  missing: number;
  /** Rounds where at least one feed could not be saved. */
  ownErrors: number;
  byFeed: Record<Feed, OutcomeCounts>;
}

/**
 * Summary of the last 24 h. `firstAttemptMs` is the oldest row in the whole
 * log: right after the first deployment the window starts there, so the
 * expected count is not inflated by hours when the ingestion did not exist.
 */
export function summarize(rows: SummaryRow[], nowMs: number, firstAttemptMs: number | null): Summary {
  const windowStart = nowMs - DAY_MS;
  const fromMs = firstAttemptMs === null ? nowMs : Math.max(windowStart, firstAttemptMs);
  const inWindow = rows.filter((row) => row.attempted_at_ms >= fromMs && row.attempted_at_ms <= nowMs);
  // A round counts as expected once its slot has started; the first one in the window counts too.
  const expected = firstAttemptMs === null ? 0 : Math.floor((nowMs - fromMs) / SLOT_MS) + 1;
  const byFeed = Object.fromEntries(FEEDS.map((feed) => [feed, emptyCounts()])) as Record<Feed, OutcomeCounts>;
  let ownErrors = 0;
  for (const row of inWindow) {
    let own = false;
    for (const feed of FEEDS) {
      const outcome = row[`${feed}_outcome`];
      if (outcome === "skipped") continue;
      byFeed[feed][outcome] += 1;
      if (outcome === "own_error") own = true;
    }
    if (own) ownErrors += 1;
  }
  const done = inWindow.length;
  return { fromMs, toMs: nowMs, expected, done, missing: Math.max(0, expected - done), ownErrors, byFeed };
}

function emptyCounts(): OutcomeCounts {
  return { ok: 0, unchanged: 0, renfe_error: 0, own_error: 0 };
}

/**
 * Three ingestion Workers share the minute: each one waits for its target
 * second of the clock and runs a single round. Waiting does not use CPU time.
 * Everything that touches the network or the database comes in through
 * `Deps`, so this file can be tested without Cloudflare.
 */
import { checkDownload, storeFailed, type Download, type FeedResult, type StoreReason } from "./feedCheck.js";
import { LOG_RETENTION_MS, ROUNDS_PER_MINUTE, type Attempt, type Feed } from "./ingestLog.js";
import { StoreTimeout } from "./resilientStore.js";
import { feedsForSlot } from "./slot.js";

const MINUTE_MS = 60_000;
/**
 * A cron that starts up to this long after its target second runs right away
 * instead of waiting for the next minute, so a small delay never skips a round.
 */
export const LATE_TOLERANCE_MS = 10_000;

export interface SnapshotWrite {
  feed: Feed;
  body: Uint8Array;
  sourceTs: number;
  fetchedAtMs: number;
}

/** Every write must be safe to repeat: a call can be tried twice (see `resilientStore`). */
export interface Store {
  /** Header timestamp of each stored snapshot (null when there is none yet). */
  previous(): Promise<Record<Feed, number | null>>;
  /** Replace the given snapshots and log the attempt, all or nothing. */
  save(writes: SnapshotWrite[], attempt: Attempt): Promise<void>;
  /** Log an attempt on its own (used when `save` failed). */
  log(attempt: Attempt): Promise<void>;
  /** Delete log rows older than the given time. */
  prune(beforeMs: number): Promise<void>;
}

/** Header timestamp of each stored snapshot, or why they could not be read. */
type Previous = Record<Feed, number | null> | { failed: StoreReason };

export interface Deps {
  download(feed: Feed): Promise<Download>;
  store: Store;
  wait(ms: number): Promise<void>;
  nowMs(): number;
  logError(message: string, error: unknown): void;
}

/**
 * Run the one round of this Worker: wait until `targetSecond` of the clock
 * (0–59), then download the feeds of its `slot` (0, 1 or 2).
 */
export async function runSlot(slot: number, targetSecond: number, deps: Deps): Promise<Attempt> {
  if (!Number.isInteger(slot) || slot < 0 || slot >= ROUNDS_PER_MINUTE) throw new Error(`invalid slot ${slot}`);
  if (!Number.isInteger(targetSecond) || targetSecond < 0 || targetSecond > 59) {
    throw new Error(`invalid target second ${targetSecond}`);
  }
  const delay = waitUntilSecond(deps.nowMs(), targetSecond);
  if (delay > 0) await deps.wait(delay);
  let previous: Previous;
  try {
    previous = await deps.store.previous();
  } catch (error) {
    deps.logError("could not read the stored snapshots", error);
    previous = { failed: error instanceof StoreTimeout ? "read_timeout" : "read_failed" };
  }
  const attempt = await runRound(slot, feedsForSlot(slot), previous, deps);
  if (slot === 0 && isFirstMinuteOfHour(attempt.attemptedAtMs)) {
    try {
      await deps.store.prune(attempt.attemptedAtMs - LOG_RETENTION_MS);
    } catch (error) {
      deps.logError("could not prune the ingestion log", error);
    }
  }
  return attempt;
}

/** Milliseconds from `nowMs` to the next `targetSecond`, or 0 if it passed less than LATE_TOLERANCE_MS ago. */
export function waitUntilSecond(nowMs: number, targetSecond: number): number {
  const ahead = (((targetSecond * 1000 - (nowMs % MINUTE_MS)) % MINUTE_MS) + MINUTE_MS) % MINUTE_MS;
  return ahead > MINUTE_MS - LATE_TOLERANCE_MS ? 0 : ahead;
}

/**
 * One round: download the given feeds at once, check them, save the new ones
 * and log the attempt; feeds not in `due` are logged as skipped. `previous` says
 * why when the stored snapshots could not be read: then nothing is saved, and
 * the valid feeds count as our own failure.
 */
export async function runRound(
  round: number,
  due: readonly Feed[],
  previous: Previous,
  deps: Deps,
): Promise<Attempt> {
  const readFailure = "failed" in previous ? previous.failed : null;
  const stored = "failed" in previous ? null : previous;
  const attemptedAtMs = deps.nowMs();
  const downloads = await Promise.all(due.map((feed) => deps.download(feed)));
  const fetchedAtMs = deps.nowMs();
  const nowS = Math.floor(fetchedAtMs / 1000);

  const feeds: Record<Feed, FeedResult | null> = { positions: null, trips: null, alerts: null };
  const writes: SnapshotWrite[] = [];
  due.forEach((feed, i) => {
    const download = downloads[i];
    const checked = checkDownload(download, stored?.[feed] ?? null, nowS);
    if (readFailure !== null && checked.outcome !== "renfe_error") {
      feeds[feed] = storeFailed(checked, readFailure);
      return;
    }
    feeds[feed] = checked;
    if (checked.publish && download.kind === "response" && checked.sourceTs !== null) {
      writes.push({ feed, body: download.body, sourceTs: checked.sourceTs, fetchedAtMs });
    }
  });

  const attempt: Attempt = { attemptedAtMs, round, feeds };
  if (readFailure !== null) {
    await logAlone(attempt, deps);
    return attempt;
  }
  try {
    await deps.store.save(writes, attempt);
    return attempt;
  } catch (error) {
    deps.logError("could not save the round", error);
    const failed = markWritesFailed(attempt, writes, error instanceof StoreTimeout ? "save_timeout" : "save_failed");
    await logAlone(failed, deps);
    return failed;
  }
}

function markWritesFailed(attempt: Attempt, writes: SnapshotWrite[], reason: StoreReason): Attempt {
  const feeds = { ...attempt.feeds };
  for (const write of writes) feeds[write.feed] = storeFailed(feeds[write.feed]!, reason);
  return { ...attempt, feeds };
}

async function logAlone(attempt: Attempt, deps: Deps): Promise<void> {
  try {
    await deps.store.log(attempt);
  } catch (error) {
    // Without a row the round shows up as missing in the summary.
    deps.logError("could not log the round", error);
  }
}

function isFirstMinuteOfHour(ms: number): boolean {
  return new Date(ms).getUTCMinutes() === 0;
}

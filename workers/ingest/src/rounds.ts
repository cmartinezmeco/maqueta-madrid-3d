/**
 * One cron invocation per minute runs three rounds, 20 s apart. Waiting does
 * not use CPU time, so the three rounds fit in the free plan. Everything that
 * touches the network or the database comes in through `Deps`, so this file
 * can be tested without Cloudflare.
 */
import { checkDownload, storeFailed, type Download, type FeedResult } from "./feedCheck.js";
import { FEEDS, LOG_RETENTION_MS, ROUNDS_PER_MINUTE, SLOT_MS, type Attempt, type Feed } from "./ingestLog.js";

export interface SnapshotWrite {
  feed: Feed;
  body: Uint8Array;
  sourceTs: number;
  fetchedAtMs: number;
}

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

export interface Deps {
  download(feed: Feed): Promise<Download>;
  store: Store;
  wait(ms: number): Promise<void>;
  nowMs(): number;
  logError(message: string, error: unknown): void;
}

/** Run the rounds of one invocation. `scheduledMs` is the minute the cron fired for. */
export async function runInvocation(scheduledMs: number, deps: Deps): Promise<Attempt[]> {
  const attempts: Attempt[] = [];
  let previous: Record<Feed, number | null> | null = null;
  for (let round = 0; round < ROUNDS_PER_MINUTE; round++) {
    const startMs = scheduledMs + round * SLOT_MS;
    const delay = startMs - deps.nowMs();
    if (delay > 0) await deps.wait(delay);
    if (previous === null) {
      try {
        previous = await deps.store.previous();
      } catch (error) {
        deps.logError("could not read the stored snapshots", error);
      }
    }
    const attempt = await runRound(round, previous, deps);
    if (previous !== null) {
      for (const feed of FEEDS) {
        const result = attempt.feeds[feed];
        if (result.outcome === "ok") previous[feed] = result.sourceTs;
      }
    }
    attempts.push(attempt);
  }
  if (isFirstMinuteOfHour(scheduledMs)) {
    try {
      await deps.store.prune(scheduledMs - LOG_RETENTION_MS);
    } catch (error) {
      deps.logError("could not prune the ingestion log", error);
    }
  }
  return attempts;
}

/**
 * One round: download the three feeds at once, check them, save the new ones
 * and log the attempt. `previous` is null when the stored snapshots could not
 * be read: then nothing is saved, and the valid feeds count as our own failure.
 */
export async function runRound(
  round: number,
  previous: Record<Feed, number | null> | null,
  deps: Deps,
): Promise<Attempt> {
  const attemptedAtMs = deps.nowMs();
  const downloads = await Promise.all(FEEDS.map((feed) => deps.download(feed)));
  const fetchedAtMs = deps.nowMs();
  const nowS = Math.floor(fetchedAtMs / 1000);

  const feeds = {} as Record<Feed, FeedResult>;
  const writes: SnapshotWrite[] = [];
  FEEDS.forEach((feed, i) => {
    const download = downloads[i];
    const checked = checkDownload(download, previous?.[feed] ?? null, nowS);
    if (previous === null && checked.outcome !== "renfe_error") {
      feeds[feed] = storeFailed(checked);
      return;
    }
    feeds[feed] = checked;
    if (checked.publish && download.kind === "response" && checked.sourceTs !== null) {
      writes.push({ feed, body: download.body, sourceTs: checked.sourceTs, fetchedAtMs });
    }
  });

  const attempt: Attempt = { attemptedAtMs, round, feeds };
  if (previous === null) {
    await logAlone(attempt, deps);
    return attempt;
  }
  try {
    await deps.store.save(writes, attempt);
    return attempt;
  } catch (error) {
    deps.logError("could not save the round", error);
    const failed = markWritesFailed(attempt, writes);
    await logAlone(failed, deps);
    return failed;
  }
}

function markWritesFailed(attempt: Attempt, writes: SnapshotWrite[]): Attempt {
  const feeds = { ...attempt.feeds };
  for (const write of writes) feeds[write.feed] = storeFailed(feeds[write.feed]);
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

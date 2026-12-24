/**
 * Ingestion Worker: a cron each minute downloads Renfe's Cercanías feeds once,
 * at this Worker's second of the minute (three Workers share the code, at
 * :02, :22 and :42; alerts only in one of them), and keeps the latest valid
 * snapshot of each feed in D1, with a log row per attempt. Visitors never
 * reach Renfe.
 */
import { toBase64 } from "./base64.js";
import type { Download } from "./feedCheck.js";
import { LOG_COLUMNS, toLogRow, type Attempt, type Feed } from "./ingestLog.js";
import { resilientStore } from "./resilientStore.js";
import { runSlot, type SnapshotWrite, type Store } from "./rounds.js";
import { slotFromEnv } from "./slot.js";

export interface Env {
  DB: D1Database;
  /** "0", "1" or "2": this Worker's slot. */
  SLOT: string;
  /** "0" to "59": the second of the clock when it downloads. */
  TARGET_SECOND: string;
}

const FEED_URLS: Record<Feed, string> = {
  positions: "https://gtfsrt.renfe.com/vehicle_positions.pb",
  trips: "https://gtfsrt.renfe.com/trip_updates.pb",
  alerts: "https://gtfsrt.renfe.com/alerts.pb",
};

const USER_AGENT = "maqueta-madrid-3d-ingest/1.0";
/** Ends a slow download well before the next slot starts. */
const DOWNLOAD_TIMEOUT_MS = 8_000;

export default {
  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    const { slot, targetSecond } = slotFromEnv(env);
    const logError = (message: string, error: unknown) => console.error(message, error);
    await runSlot(slot, targetSecond, {
      download,
      store: resilientStore(d1Store(env.DB), logError),
      wait: (ms) => scheduler.wait(ms),
      nowMs: () => Date.now(),
      logError,
    });
  },
} satisfies ExportedHandler<Env>;

async function download(feed: Feed): Promise<Download> {
  try {
    const response = await fetch(FEED_URLS[feed], {
      headers: { "User-Agent": USER_AGENT },
      cache: "no-store",
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
    if (response.status !== 200) {
      await response.body?.cancel();
      return { kind: "response", status: response.status, body: new Uint8Array() };
    }
    return { kind: "response", status: 200, body: new Uint8Array(await response.arrayBuffer()) };
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    return name === "TimeoutError" || name === "AbortError" ? { kind: "timeout" } : { kind: "network" };
  }
}

const INSERT_LOG =
  `INSERT INTO ingest_log (${LOG_COLUMNS.join(", ")}) VALUES (${LOG_COLUMNS.map(() => "?").join(", ")}) ` +
  // The first try may have been stored although its answer never arrived.
  "ON CONFLICT (attempted_at_ms) DO NOTHING";
const UPSERT_SNAPSHOT =
  "INSERT INTO feed_snapshot (feed, body_b64, source_ts, fetched_at_ms) VALUES (?, ?, ?, ?) " +
  "ON CONFLICT (feed) DO UPDATE SET body_b64 = excluded.body_b64, source_ts = excluded.source_ts, fetched_at_ms = excluded.fetched_at_ms " +
  // A slow slot finishing after the next one must not replace a newer snapshot.
  "WHERE excluded.source_ts > feed_snapshot.source_ts";

function d1Store(db: D1Database): Store {
  const logStatement = (attempt: Attempt) => {
    const row = toLogRow(attempt);
    return db.prepare(INSERT_LOG).bind(...LOG_COLUMNS.map((column) => row[column]));
  };
  const snapshotStatement = (write: SnapshotWrite) =>
    db.prepare(UPSERT_SNAPSHOT).bind(write.feed, toBase64(write.body), write.sourceTs, write.fetchedAtMs);

  return {
    async previous() {
      const { results } = await db.prepare("SELECT feed, source_ts FROM feed_snapshot").all<{ feed: Feed; source_ts: number }>();
      const previous: Record<Feed, number | null> = { positions: null, trips: null, alerts: null };
      for (const row of results) previous[row.feed] = row.source_ts;
      return previous;
    },
    async save(writes, attempt) {
      // A batch runs as a single transaction: snapshots and log row, or nothing.
      await db.batch([...writes.map(snapshotStatement), logStatement(attempt)]);
    },
    async log(attempt) {
      await logStatement(attempt).run();
    },
    async prune(beforeMs) {
      await db.prepare("DELETE FROM ingest_log WHERE attempted_at_ms < ?").bind(beforeMs).run();
    },
  };
}

/**
 * The visitor-facing API: /api/snapshot, /api/recent and /api/health. Reads what the
 * ingestion stored and never contacts Renfe (RF-4). The data comes in through
 * `DataSource`, so this file can be tested without Cloudflare.
 */
import { fromBase64 } from "../../ingest/src/base64.js";
import { FEEDS, summarize, type Feed, type OwnFailure, type SummaryRow } from "../../ingest/src/ingestLog.js";
import { encodeRecent, encodeSnapshot, type FeedInput } from "./snapshotFormat.js";

const DAY_MS = 86_400_000;

/** A row of the `feed_snapshot` table: the feed bytes travel as base64 text. */
export interface StoredSnapshot {
  feed: Feed;
  body_b64: string;
  source_ts: number;
  fetched_at_ms: number;
}

export type StoredPositions = Omit<StoredSnapshot, "feed">;

export interface DataSource {
  snapshots(): Promise<StoredSnapshot[]>;
  /** The positions of the two minutes before the current ones, oldest first. */
  recentPositions(): Promise<StoredPositions[]>;
  logSince(fromMs: number): Promise<SummaryRow[]>;
  firstAttemptMs(): Promise<number | null>;
  /** Attempts since then that could not be saved, oldest first. */
  ownFailuresSince(fromMs: number): Promise<OwnFailure[]>;
}

const COMMON_HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

export async function handleApi(request: Request, data: DataSource, nowMs: number): Promise<Response> {
  if (request.method !== "GET") {
    return json({ error: "method_not_allowed" }, 405, { Allow: "GET" });
  }
  const path = new URL(request.url).pathname;
  try {
    if (path === "/api/snapshot") return await snapshot(data, nowMs);
    if (path === "/api/recent") return await recent(data);
    if (path === "/api/health") return await health(data, nowMs);
  } catch (error) {
    console.error("storage error", error);
    return json({ error: "storage_unavailable" }, 503);
  }
  return json({ error: "not_found" }, 404);
}

async function snapshot(data: DataSource, nowMs: number): Promise<Response> {
  const rows = await data.snapshots();
  if (rows.length === 0) return json({ error: "no_snapshot" }, 503);
  const feeds: Record<Feed, FeedInput | null> = { positions: null, trips: null, alerts: null };
  for (const row of rows) {
    if (!FEEDS.includes(row.feed)) continue;
    feeds[row.feed] = feedInput(row);
  }
  return new Response(encodeSnapshot(nowMs, feeds), {
    headers: { ...COMMON_HEADERS, "Content-Type": "application/octet-stream" },
  });
}

/** Asked for only once per visit, so that the trains are already moving (RF-40). */
async function recent(data: DataSource): Promise<Response> {
  return new Response(encodeRecent((await data.recentPositions()).map(feedInput)), {
    // With this type Cloudflare compresses the answer: the feeds are almost the same.
    headers: { ...COMMON_HEADERS, "Content-Type": "application/x-protobuf" },
  });
}

const feedInput = (row: StoredPositions): FeedInput => ({
  body: fromBase64(row.body_b64),
  sourceTs: row.source_ts,
  fetchedAtMs: row.fetched_at_ms,
});

async function health(data: DataSource, nowMs: number): Promise<Response> {
  const [rows, first] = await Promise.all([data.logSince(nowMs - DAY_MS), data.firstAttemptMs()]);
  const summary = summarize(rows, nowMs, first);
  // Rare, so the second query only runs when there is something to explain.
  const ownFailures = summary.ownErrors > 0 ? await data.ownFailuresSince(summary.fromMs) : [];
  return json({ ...summary, ownFailures }, 200);
}

function json(body: unknown, status: number, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...COMMON_HEADERS, "Content-Type": "application/json; charset=utf-8", ...extra },
  });
}

/**
 * The visitor-facing API: /api/snapshot and /api/health. Reads what the
 * ingestion stored and never contacts Renfe (RF-4). The data comes in through
 * `DataSource`, so this file can be tested without Cloudflare.
 */
import { FEEDS, summarize, type Feed, type SummaryRow } from "../../ingest/src/ingestLog.js";
import { encodeSnapshot, type FeedInput } from "./snapshotFormat.js";

const DAY_MS = 86_400_000;

/** A row of the `snapshot` table. D1 returns BLOBs as arrays of numbers. */
export interface StoredSnapshot {
  feed: Feed;
  body: number[] | ArrayBuffer | Uint8Array;
  source_ts: number;
  fetched_at_ms: number;
}

export interface DataSource {
  snapshots(): Promise<StoredSnapshot[]>;
  logSince(fromMs: number): Promise<SummaryRow[]>;
  firstAttemptMs(): Promise<number | null>;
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
    feeds[row.feed] = { body: toBytes(row.body), sourceTs: row.source_ts, fetchedAtMs: row.fetched_at_ms };
  }
  return new Response(encodeSnapshot(nowMs, feeds), {
    headers: { ...COMMON_HEADERS, "Content-Type": "application/octet-stream" },
  });
}

async function health(data: DataSource, nowMs: number): Promise<Response> {
  const [rows, first] = await Promise.all([data.logSince(nowMs - DAY_MS), data.firstAttemptMs()]);
  return json(summarize(rows, nowMs, first), 200);
}

function toBytes(body: StoredSnapshot["body"]): Uint8Array {
  if (body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  return new Uint8Array(body);
}

function json(body: unknown, status: number, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...COMMON_HEADERS, "Content-Type": "application/json; charset=utf-8", ...extra },
  });
}

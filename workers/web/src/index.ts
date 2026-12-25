/**
 * Web Worker for visitors: static files (the site, map tiles, tracks and
 * schedule) are served by Cloudflare before reaching this code; only /api/*
 * runs here. Invocation logs are off for this Worker (wrangler.jsonc), and
 * nothing about the visitor is read or stored.
 */
import { handleApi, type DataSource, type StoredPositions, type StoredSnapshot } from "./app.js";
import type { OwnFailure, SummaryRow } from "../../ingest/src/ingestLog.js";
import { SELECT_RECENT } from "../../ingest/src/statements.js";

export interface Env {
  DB: D1Database;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return handleApi(request, d1Source(env.DB), Date.now());
  },
} satisfies ExportedHandler<Env>;

/** Every feed of an attempt that failed has the same reason, so the first one is enough. */
const OWN_FAILURES =
  "SELECT attempted_at_ms AS atMs, CASE 'own_error' WHEN positions_outcome THEN positions_reason " +
  "WHEN trips_outcome THEN trips_reason ELSE alerts_reason END AS reason FROM ingest_log " +
  "WHERE attempted_at_ms >= ? AND 'own_error' IN (positions_outcome, trips_outcome, alerts_outcome) " +
  "ORDER BY attempted_at_ms LIMIT 50";

function d1Source(db: D1Database): DataSource {
  return {
    async snapshots() {
      const { results } = await db
        .prepare("SELECT feed, body_b64, source_ts, fetched_at_ms FROM feed_snapshot")
        .all<StoredSnapshot>();
      return results;
    },
    async recentPositions() {
      const { results } = await db.prepare(SELECT_RECENT).all<StoredPositions>();
      return results;
    },
    async logSince(fromMs) {
      const { results } = await db
        .prepare(
          "SELECT attempted_at_ms, positions_outcome, trips_outcome, alerts_outcome FROM ingest_log WHERE attempted_at_ms >= ?",
        )
        .bind(fromMs)
        .all<SummaryRow>();
      return results;
    },
    async ownFailuresSince(fromMs) {
      const { results } = await db.prepare(OWN_FAILURES).bind(fromMs).all<OwnFailure>();
      return results;
    },
    async firstAttemptMs() {
      return db.prepare("SELECT MIN(attempted_at_ms) AS first FROM ingest_log").first<number | null>("first");
    },
  };
}

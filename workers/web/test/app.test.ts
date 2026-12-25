import { describe, expect, it } from "vitest";
import type { OwnFailure, Summary, SummaryRow } from "../../ingest/src/ingestLog.js";
import { handleApi, type DataSource, type StoredSnapshot } from "../src/app.js";
import { toBase64 } from "../../ingest/src/base64.js";
import { decodeRecent, decodeSnapshot } from "../src/snapshotFormat.js";

const NOW = Date.UTC(2026, 10, 11, 9, 30, 0);
const get = (path: string, method = "GET") => new Request(`https://example.workers.dev${path}`, { method });

function source(options: { snapshots?: StoredSnapshot[]; rows?: SummaryRow[]; first?: number | null; failures?: OwnFailure[]; broken?: boolean } = {}) {
  const asked: number[] = [];
  const askedFailures: number[] = [];
  const fail = () => {
    if (options.broken) throw new Error("D1 limit reached");
  };
  const data: DataSource = {
    async snapshots() {
      fail();
      return options.snapshots ?? [];
    },
    async recentPositions() {
      fail();
      return options.snapshots ?? [];
    },
    async logSince(fromMs) {
      fail();
      asked.push(fromMs);
      return options.rows ?? [];
    },
    async firstAttemptMs() {
      fail();
      return options.first ?? null;
    },
    async ownFailuresSince(fromMs) {
      askedFailures.push(fromMs);
      return options.failures ?? [];
    },
  };
  return { data, asked, askedFailures };
}

const stored = (feed: StoredSnapshot["feed"], bytes: number[]): StoredSnapshot => ({
  feed,
  body_b64: toBase64(new Uint8Array(bytes)),
  source_ts: 1_794_384_819,
  fetched_at_ms: NOW - 7_000,
});

describe("/api/recent", () => {
  it("serves the earlier positions in one answer that can be compressed", async () => {
    const { data } = source({ snapshots: [stored("positions", [1, 2, 3]), { ...stored("positions", [4]), source_ts: 1_794_384_839 }] });
    const response = await handleApi(get("/api/recent"), data, NOW);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/x-protobuf");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(decodeRecent(new Uint8Array(await response.arrayBuffer()))).toEqual([
      { sourceTs: 1_794_384_819, fetchedAtMs: NOW - 7_000, body: new Uint8Array([1, 2, 3]) },
      { sourceTs: 1_794_384_839, fetchedAtMs: NOW - 7_000, body: new Uint8Array([4]) },
    ]);
  });

  it("serves an empty list when there are none, and 503 without the database", async () => {
    const empty = await handleApi(get("/api/recent"), source().data, NOW);
    expect(decodeRecent(new Uint8Array(await empty.arrayBuffer()))).toEqual([]);
    expect((await handleApi(get("/api/recent"), source({ broken: true }).data, NOW)).status).toBe(503);
  });

  it("is not readable if a part is missing", async () => {
    const answer = await handleApi(get("/api/recent"), source({ snapshots: [stored("positions", [1, 2, 3])] }).data, NOW);
    const bytes = new Uint8Array(await answer.arrayBuffer());
    expect(() => decodeRecent(bytes.subarray(0, bytes.length - 1))).toThrow();
  });
});

describe("/api/snapshot", () => {
  it("serves the stored feeds in one answer, as bytes again", async () => {
    const { data } = source({
      snapshots: [stored("positions", [1, 2, 3]), stored("trips", [4]), stored("alerts", [5, 6])],
    });
    const response = await handleApi(get("/api/snapshot"), data, NOW);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/octet-stream");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const decoded = decodeSnapshot(new Uint8Array(await response.arrayBuffer()));
    expect(decoded.header.serverTimeMs).toBe(NOW);
    expect(decoded.header.feeds.positions).toEqual({ sourceTs: 1_794_384_819, fetchedAtMs: NOW - 7_000, size: 3 });
    expect(decoded.bodies.positions).toEqual(new Uint8Array([1, 2, 3]));
    expect(decoded.bodies.trips).toEqual(new Uint8Array([4]));
    expect(decoded.bodies.alerts).toEqual(new Uint8Array([5, 6]));
  });

  it("serves what there is when a feed has never been stored", async () => {
    const { data } = source({ snapshots: [stored("positions", [1])] });
    const decoded = decodeSnapshot(new Uint8Array(await (await handleApi(get("/api/snapshot"), data, NOW)).arrayBuffer()));
    expect(decoded.bodies.trips).toBeNull();
  });

  it("answers 503 when a stored feed is not valid base64", async () => {
    const { data } = source({ snapshots: [{ ...stored("positions", [1]), body_b64: "not base64!" }] });
    const response = await handleApi(get("/api/snapshot"), data, NOW);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "storage_unavailable" });
  });

  it("answers 503 when nothing has been stored yet", async () => {
    const response = await handleApi(get("/api/snapshot"), source().data, NOW);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "no_snapshot" });
  });
});

describe("/api/health", () => {
  it("summarizes the last 24 h of the log", async () => {
    const first = NOW - 40_000;
    const rows: SummaryRow[] = [0, 20_000, 40_000].map((offset) => ({
      attempted_at_ms: first + offset,
      positions_outcome: "ok",
      trips_outcome: "ok",
      alerts_outcome: "unchanged",
    }));
    const { data, asked } = source({ rows, first });
    const response = await handleApi(get("/api/health"), data, NOW);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
    const body = (await response.json()) as Summary;
    expect(body).toMatchObject({ expected: 3, done: 3, missing: 0, ownErrors: 0 });
    expect(body.byFeed.alerts.unchanged).toBe(3);
    expect(asked).toEqual([NOW - 86_400_000]);
  });

  it("tells when and why an attempt could not be saved, and only asks for it when there is one", async () => {
    const at = NOW - 20_000;
    const row: SummaryRow = { attempted_at_ms: at, positions_outcome: "own_error", trips_outcome: "ok", alerts_outcome: "skipped" };
    const failures = [{ atMs: at, reason: "save_timeout" }];
    const broken = source({ rows: [row], first: at, failures });
    const body = await (await handleApi(get("/api/health"), broken.data, NOW)).json();
    expect(body).toMatchObject({ ownErrors: 1, ownFailures: failures });
    expect(broken.askedFailures).toEqual([at]);

    const healthy = source({ rows: [{ ...row, positions_outcome: "ok" }], first: at, failures });
    expect(await (await handleApi(get("/api/health"), healthy.data, NOW)).json()).toMatchObject({ ownErrors: 0, ownFailures: [] });
    expect(healthy.askedFailures).toEqual([]);
  });

  it("works with an empty log", async () => {
    const body = await (await handleApi(get("/api/health"), source().data, NOW)).json();
    expect(body).toMatchObject({ expected: 0, done: 0 });
  });
});

describe("every API answer", () => {
  it("answers 503 when the database fails", async () => {
    const { data } = source({ broken: true });
    for (const path of ["/api/snapshot", "/api/health"]) {
      const response = await handleApi(get(path), data, NOW);
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: "storage_unavailable" });
    }
  });

  it("only accepts GET", async () => {
    const response = await handleApi(get("/api/snapshot", "POST"), source().data, NOW);
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("GET");
  });

  it("answers 404 for unknown API paths", async () => {
    expect((await handleApi(get("/api/nothing"), source().data, NOW)).status).toBe(404);
  });

  it("never sets cookies and never lets the answer be cached", async () => {
    const { data } = source({ snapshots: [stored("positions", [1])] });
    for (const request of [get("/api/snapshot"), get("/api/health"), get("/api/x"), get("/api/health", "PUT")]) {
      const response = await handleApi(request, data, NOW);
      expect(response.headers.get("Set-Cookie")).toBeNull();
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    }
  });
});

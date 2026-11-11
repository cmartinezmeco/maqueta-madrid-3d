import { describe, expect, it } from "vitest";
import type { FeedResult, LoggedOutcome, Outcome } from "../src/feedCheck.js";
import { LOG_COLUMNS, SLOT_MS, summarize, toLogRow, type SummaryRow } from "../src/ingestLog.js";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 12, 10, 0, 0);

const result = (outcome: Outcome): FeedResult => ({
  publish: false,
  outcome,
  reason: outcome === "ok" ? "new" : "unchanged",
  sourceTs: 1_794_212_283,
  size: 1234,
});
const row = (at: number, p: LoggedOutcome = "ok", t: LoggedOutcome = "ok", a: LoggedOutcome = "unchanged"): SummaryRow => ({
  attempted_at_ms: at,
  positions_outcome: p,
  trips_outcome: t,
  alerts_outcome: a,
});
/** Every round of the window, as a healthy ingestion would log them. */
const fullDay = () => Array.from({ length: DAY / SLOT_MS + 1 }, (_, i) => row(NOW - DAY + i * SLOT_MS));

describe("toLogRow", () => {
  it("flattens an attempt into the table columns", () => {
    const logRow = toLogRow({
      attemptedAtMs: NOW,
      round: 2,
      feeds: { positions: result("ok"), trips: result("unchanged"), alerts: { ...result("renfe_error"), reason: "http_503", size: 0, sourceTs: null } },
    });
    expect(Object.keys(logRow).sort()).toEqual([...LOG_COLUMNS].sort());
    expect(logRow).toMatchObject({
      attempted_at_ms: NOW,
      round: 2,
      positions_outcome: "ok",
      positions_size: 1234,
      trips_outcome: "unchanged",
      alerts_outcome: "renfe_error",
      alerts_reason: "http_503",
      alerts_source_ts: null,
    });
  });
});

describe("toLogRow with a feed that was not due", () => {
  it("logs it as skipped, with no size or timestamp", () => {
    const logRow = toLogRow({ attemptedAtMs: NOW, round: 1, feeds: { positions: result("ok"), trips: result("ok"), alerts: null } });
    expect(logRow).toMatchObject({ alerts_outcome: "skipped", alerts_reason: "not_due", alerts_size: null, alerts_source_ts: null });
  });
});

describe("summarize", () => {
  it("does not count feeds that were not due in that round", () => {
    const rows = [row(NOW - 40_000, "ok", "ok", "ok"), row(NOW - 20_000, "ok", "ok", "skipped"), row(NOW, "ok", "ok", "skipped")];
    const summary = summarize(rows, NOW, NOW - 40_000);
    expect(summary.done).toBe(3);
    expect(summary.byFeed.positions.ok).toBe(3);
    expect(summary.byFeed.alerts).toEqual({ ok: 1, unchanged: 0, renfe_error: 0, own_error: 0 });
  });

  it("expects 4,320 rounds in a full day and counts each result per feed", () => {
    const rows = fullDay();
    rows[10] = row(rows[10].attempted_at_ms, "renfe_error", "renfe_error", "renfe_error");
    const summary = summarize(rows, NOW, NOW - 3 * DAY);
    expect(summary.expected).toBe(4321); // both ends of the window included
    expect(summary.done).toBe(4321);
    expect(summary.missing).toBe(0);
    expect(summary.ownErrors).toBe(0);
    expect(summary.byFeed.positions).toEqual({ ok: 4320, unchanged: 0, renfe_error: 1, own_error: 0 });
    expect(summary.byFeed.alerts.unchanged).toBe(4320);
  });

  it("counts rounds that never ran as missing", () => {
    const rows = fullDay().filter((_, i) => i % 100 !== 0);
    const summary = summarize(rows, NOW, NOW - 3 * DAY);
    expect(summary.missing).toBe(44);
    expect(summary.done + summary.missing).toBe(summary.expected);
  });

  it("counts a round with any feed that could not be saved as one own failure", () => {
    const rows = [row(NOW - 40_000, "own_error", "own_error", "unchanged"), row(NOW - 20_000, "ok", "own_error"), row(NOW)];
    const summary = summarize(rows, NOW, NOW - 40_000);
    expect(summary.ownErrors).toBe(2);
    expect(summary.byFeed.trips.own_error).toBe(2);
  });

  it("ignores rows outside the last 24 h", () => {
    const rows = [row(NOW - DAY - 1), row(NOW - DAY), row(NOW + 1)];
    expect(summarize(rows, NOW, NOW - 2 * DAY).done).toBe(1);
  });

  it("starts the window at the first attempt right after the first deployment", () => {
    const first = NOW - 60 * 60_000; // one hour ago
    const rows = Array.from({ length: 181 }, (_, i) => row(first + i * SLOT_MS));
    const summary = summarize(rows, NOW, first);
    expect(summary.fromMs).toBe(first);
    expect(summary.expected).toBe(181);
    expect(summary.missing).toBe(0);
  });

  it("expects nothing when the log is empty", () => {
    expect(summarize([], NOW, null)).toMatchObject({ expected: 0, done: 0, missing: 0 });
  });
});

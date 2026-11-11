import { describe, expect, it } from "vitest";
import type { Download } from "../src/feedCheck.js";
import { readHeaderTimestamp } from "../src/header.js";
import type { Attempt, Feed } from "../src/ingestLog.js";
import { runSlot, type Deps, type SnapshotWrite } from "../src/rounds.js";
import { ALERTS, POSITIONS, POSITIONS_TS, TRIPS } from "./fixtures.js";
import { feedWithTs } from "./protobuf.js";

/** Some seconds after the newest fixture was published, and not on the hour. */
const START = Math.max(...[POSITIONS, TRIPS, ALERTS].map((feed) => readHeaderTimestamp(feed)!)) * 1000 + 17_000;
const BODIES: Record<Feed, Uint8Array> = { positions: POSITIONS, trips: TRIPS, alerts: ALERTS };

/**
 * A fake world shared by the three ingestion Workers: a clock moved by `wait`,
 * Renfe answering from a script, and an in-memory D1 that keeps the latest
 * header timestamp of each feed.
 */
function world(
  options: {
    answers?: (feed: Feed, slot: number) => Download;
    failSave?: (slot: number) => boolean;
    failLog?: boolean;
    failPrevious?: boolean;
    stored?: Record<Feed, number | null>;
  } = {},
) {
  let now = START;
  const saved: SnapshotWrite[][] = [];
  const logged: Attempt[] = [];
  const pruned: number[] = [];
  const errors: string[] = [];
  const waits: number[] = [];
  const stored: Record<Feed, number | null> = options.stored ?? { positions: null, trips: null, alerts: null };
  const deps = (slot: number): Deps => ({
    async download(feed) {
      return options.answers?.(feed, slot) ?? { kind: "response", status: 200, body: BODIES[feed] };
    },
    store: {
      async previous() {
        if (options.failPrevious) throw new Error("D1 unavailable");
        return { ...stored };
      },
      async save(writes, attempt) {
        if (options.failSave?.(attempt.round)) throw new Error("D1 write failed");
        for (const write of writes) stored[write.feed] = write.sourceTs;
        saved.push(writes);
        logged.push(attempt);
      },
      async log(attempt) {
        if (options.failLog) throw new Error("D1 write failed");
        logged.push(attempt);
      },
      async prune(beforeMs) {
        pruned.push(beforeMs);
      },
    },
    async wait(ms) {
      waits.push(ms);
      now += ms;
    },
    nowMs: () => now,
    logError: (message) => errors.push(message),
  });
  /** The three Workers of one minute, one after the other. */
  const minute = async (scheduledMs = START) => {
    const attempts: Attempt[] = [];
    for (const slot of [0, 1, 2]) {
      now = Math.max(now, scheduledMs);
      attempts.push(await runSlot(scheduledMs, slot, deps(slot)));
    }
    return attempts;
  };
  return { deps, minute, saved, logged, pruned, errors, waits };
}

const outcomes = (attempt: Attempt) => [attempt.feeds.positions.outcome, attempt.feeds.trips.outcome, attempt.feeds.alerts.outcome];

describe("runSlot", () => {
  it("waits for its own slot of the minute: 0, 20 or 40 s", async () => {
    const w = world();
    const attempts = await w.minute();
    expect(attempts.map((a) => a.round)).toEqual([0, 1, 2]);
    expect(attempts.map((a) => a.attemptedAtMs - START)).toEqual([0, 20_000, 40_000]);
    expect(w.waits).toEqual([20_000, 20_000]);
  });

  it("saves new feeds once and then logs them as unchanged without rewriting", async () => {
    const w = world();
    await w.minute();
    expect(w.saved.map((writes) => writes.map((write) => write.feed))).toEqual([["positions", "trips", "alerts"], [], []]);
    expect(w.saved[0][0].body).toBe(POSITIONS);
    expect(w.saved[0][0].sourceTs).toBe(POSITIONS_TS);
    expect(w.logged.map(outcomes)).toEqual([
      ["ok", "ok", "ok"],
      ["unchanged", "unchanged", "unchanged"],
      ["unchanged", "unchanged", "unchanged"],
    ]);
  });

  it("keeps the last valid snapshot when Renfe fails, and logs why", async () => {
    const w = world({
      stored: { positions: POSITIONS_TS - 20, trips: null, alerts: null },
      answers: (feed, slot) =>
        feed === "positions" && slot === 1
          ? { kind: "timeout" }
          : feed === "trips" && slot > 0
            ? { kind: "response", status: 200, body: feedWithTs(POSITIONS_TS - 60) }
            : { kind: "response", status: 200, body: BODIES[feed] },
    });
    await w.minute();
    expect(w.saved[1]).toEqual([]);
    expect(w.logged[1].feeds.positions).toMatchObject({ outcome: "renfe_error", reason: "timeout" });
    expect(w.logged[1].feeds.trips).toMatchObject({ outcome: "renfe_error", reason: "backwards" });
    expect(w.logged[2].feeds.positions.outcome).toBe("unchanged");
  });

  it("logs our own failure when the round cannot be saved, and the next slot saves the feed", async () => {
    const w = world({ failSave: (slot) => slot === 0 });
    await w.minute();
    expect(w.logged.map(outcomes)).toEqual([
      ["own_error", "own_error", "own_error"],
      ["ok", "ok", "ok"],
      ["unchanged", "unchanged", "unchanged"],
    ]);
    expect(w.errors).toEqual(["could not save the round"]);
  });

  it("only marks the feeds that had to be saved as our own failure", async () => {
    const w = world({
      stored: { positions: POSITIONS_TS, trips: null, alerts: null },
      failSave: () => true,
      answers: (feed) => (feed === "alerts" ? { kind: "network" } : { kind: "response", status: 200, body: BODIES[feed] }),
    });
    await runSlot(START, 0, w.deps(0));
    expect(outcomes(w.logged[0])).toEqual(["unchanged", "own_error", "renfe_error"]);
  });

  it("does not save anything while the stored snapshots cannot be read", async () => {
    const w = world({ failPrevious: true });
    await w.minute();
    expect(w.saved).toEqual([]);
    expect(w.logged.map(outcomes)).toEqual(Array(3).fill(["own_error", "own_error", "own_error"]));
  });

  it("leaves the round out of the log when not even the log can be written", async () => {
    const w = world({ failSave: () => true, failLog: true });
    const attempts = await w.minute();
    expect(attempts).toHaveLength(3);
    expect(w.logged).toEqual([]);
    expect(w.errors.filter((e) => e === "could not log the round")).toHaveLength(3);
  });

  it("prunes the log once per hour, only from slot 0, keeping 8 days", async () => {
    const onTheHour = Date.UTC(2026, 10, 12, 10, 0, 0);
    const w = world();
    await w.minute(onTheHour);
    expect(w.pruned).toEqual([onTheHour - 8 * 86_400_000]);

    const later = world();
    await later.minute(onTheHour + 60_000);
    expect(later.pruned).toEqual([]);
  });

  it("does not wait when it starts after its slot", async () => {
    const w = world();
    const deps = w.deps(1);
    await deps.wait(25_000); // the cron fired late
    const attempt = await runSlot(START, 1, deps);
    expect(attempt.attemptedAtMs - START).toBe(25_000);
    expect(w.waits).toEqual([25_000]);
  });

  it("rejects slots outside the minute", async () => {
    const w = world();
    await expect(runSlot(START, 3, w.deps(3))).rejects.toThrow("slot");
    await expect(runSlot(START, -1, w.deps(0))).rejects.toThrow("slot");
  });
});

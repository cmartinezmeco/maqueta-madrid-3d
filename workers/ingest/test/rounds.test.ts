import { describe, expect, it } from "vitest";
import type { Download } from "../src/feedCheck.js";
import { readHeaderTimestamp } from "../src/header.js";
import type { Attempt, Feed } from "../src/ingestLog.js";
import { StoreTimeout } from "../src/resilientStore.js";
import { runSlot, type Deps, type SnapshotWrite } from "../src/rounds.js";
import { ALERTS, POSITIONS, POSITIONS_TS, TRIPS } from "./fixtures.js";
import { feedWithTs } from "./protobuf.js";

const NEWEST_TS = Math.max(...[POSITIONS, TRIPS, ALERTS].map((feed) => readHeaderTimestamp(feed)!));
/** Start of a minute after every fixture was published, and not on the hour. */
const MINUTE = Math.ceil((NEWEST_TS * 1000) / 60_000) * 60_000 + 60_000;
const at = (second: number) => MINUTE + second * 1000;
const BODIES: Record<Feed, Uint8Array> = { positions: POSITIONS, trips: TRIPS, alerts: ALERTS };

/** The three Workers as deployed: slot, target second and the second their cron starts. */
const WORKERS = [
  { slot: 1, target: 2, start: -15 }, // cron starts at :45 of the minute before
  { slot: 2, target: 22, start: -13 }, // cron starts at :47 of the minute before
  { slot: 0, target: 42, start: 10 }, // cron starts at :10
];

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
    /** What D1 throws when it fails; a plain error by default. */
    storeError?: Error;
    stored?: Record<Feed, number | null>;
  } = {},
) {
  let now = MINUTE;
  const saved: SnapshotWrite[][] = [];
  const logged: Attempt[] = [];
  const pruned: number[] = [];
  const errors: string[] = [];
  const waits: number[] = [];
  const downloads: Feed[][] = [];
  const stored: Record<Feed, number | null> = options.stored ?? { positions: null, trips: null, alerts: null };
  const deps = (slot: number): Deps => ({
    async download(feed) {
      downloads.at(-1)!.push(feed);
      return options.answers?.(feed, slot) ?? { kind: "response", status: 200, body: BODIES[feed] };
    },
    store: {
      async previous() {
        downloads.push([]);
        if (options.failPrevious) throw options.storeError ?? new Error("D1 unavailable");
        return { ...stored };
      },
      async save(writes, attempt) {
        if (options.failSave?.(attempt.round)) throw options.storeError ?? new Error("D1 write failed");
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
  /** Start a Worker at a given time of the clock and run it. */
  const run = async (startMs: number, slot: number, target: number) => {
    now = startMs;
    return runSlot(slot, target, deps(slot));
  };
  /** The three Workers of one minute, in the order they download. */
  const minute = async (base = 0) => {
    const attempts: Attempt[] = [];
    for (const w of WORKERS) attempts.push(await run(at(base + w.start), w.slot, w.target));
    return attempts;
  };
  return { deps, run, minute, saved, logged, pruned, errors, waits, downloads, now: () => now };
}

const outcomes = (attempt: Attempt) =>
  [attempt.feeds.positions?.outcome, attempt.feeds.trips?.outcome, attempt.feeds.alerts?.outcome ?? "skipped"];

describe("runSlot timing", () => {
  it("waits for its target second of the clock, whenever its cron starts", async () => {
    const w = world();
    const attempt = await w.run(at(10), 0, 42);
    expect(w.waits).toEqual([32_000]);
    expect(attempt.attemptedAtMs).toBe(at(42));
  });

  it("waits into the next minute when its target second has passed long ago", async () => {
    const w = world();
    const attempt = await w.run(at(45), 1, 2);
    expect(attempt.attemptedAtMs).toBe(at(62));
  });

  it("starts right away when it is only a few seconds late, instead of skipping a minute", async () => {
    const w = world();
    const attempt = await w.run(at(65), 1, 2); // 3 s after :02
    expect(w.waits).toEqual([]);
    expect(attempt.attemptedAtMs).toBe(at(65));
  });

  it("does not wait when it starts exactly on its second", async () => {
    const w = world();
    await w.run(at(22), 2, 22);
    expect(w.waits).toEqual([]);
  });

  it("spreads the three Workers 20 s apart", async () => {
    const w = world();
    const attempts = await w.minute();
    expect(attempts.map((a) => (a.attemptedAtMs - MINUTE) / 1000)).toEqual([2, 22, 42]);
  });

  it("rejects slots or seconds outside the minute", async () => {
    const w = world();
    await expect(w.run(at(0), 3, 2)).rejects.toThrow("slot");
    await expect(w.run(at(0), 0, 60)).rejects.toThrow("second");
  });
});

describe("runSlot feeds", () => {
  it("downloads alerts only in slot 0, and logs them as skipped in the others", async () => {
    const w = world();
    await w.minute();
    expect(w.downloads).toEqual([
      ["positions", "trips"],
      ["positions", "trips"],
      ["positions", "trips", "alerts"],
    ]);
    expect(w.logged.map((a) => a.feeds.alerts)).toEqual([null, null, expect.objectContaining({ outcome: "ok" })]);
  });

  it("saves new feeds and logs repeated ones as unchanged without rewriting", async () => {
    const w = world();
    await w.minute();
    expect(w.saved.map((writes) => writes.map((write) => write.feed))).toEqual([["positions", "trips"], [], ["alerts"]]);
    expect(w.saved[0][0].body).toBe(POSITIONS);
    expect(w.saved[0][0].sourceTs).toBe(POSITIONS_TS);
    expect(w.logged.map(outcomes)).toEqual([
      ["ok", "ok", "skipped"],
      ["unchanged", "unchanged", "skipped"],
      ["unchanged", "unchanged", "ok"],
    ]);
  });

  it("keeps the last valid snapshot when Renfe fails, and logs why", async () => {
    const w = world({
      stored: { positions: POSITIONS_TS - 20, trips: null, alerts: null },
      answers: (feed, slot) =>
        feed === "positions" && slot === 2
          ? { kind: "timeout" }
          : feed === "trips" && slot === 2
            ? { kind: "response", status: 200, body: feedWithTs(POSITIONS_TS - 60) }
            : { kind: "response", status: 200, body: BODIES[feed] },
    });
    await w.minute();
    expect(w.saved[1]).toEqual([]);
    expect(w.logged[1].feeds.positions).toMatchObject({ outcome: "renfe_error", reason: "timeout" });
    expect(w.logged[1].feeds.trips).toMatchObject({ outcome: "renfe_error", reason: "backwards" });
    expect(w.logged[2].feeds.positions?.outcome).toBe("unchanged");
  });

  it("logs our own failure when the round cannot be saved, and the next slot saves the feed", async () => {
    const w = world({ failSave: (slot) => slot === 1 });
    await w.minute();
    expect(w.logged.map(outcomes)).toEqual([
      ["own_error", "own_error", "skipped"],
      ["ok", "ok", "skipped"],
      ["unchanged", "unchanged", "ok"],
    ]);
    expect(w.errors).toEqual(["could not save the round"]);
  });

  it("only marks the feeds that had to be saved as our own failure", async () => {
    const w = world({
      stored: { positions: POSITIONS_TS, trips: null, alerts: null },
      failSave: () => true,
      answers: (feed) => (feed === "alerts" ? { kind: "network" } : { kind: "response", status: 200, body: BODIES[feed] }),
    });
    await w.run(at(42), 0, 42);
    expect(outcomes(w.logged[0])).toEqual(["unchanged", "own_error", "renfe_error"]);
  });

  it("does not save anything while the stored snapshots cannot be read", async () => {
    const w = world({ failPrevious: true });
    await w.minute();
    expect(w.saved).toEqual([]);
    expect(w.logged.map(outcomes)).toEqual([
      ["own_error", "own_error", "skipped"],
      ["own_error", "own_error", "skipped"],
      ["own_error", "own_error", "own_error"],
    ]);
  });

  it("logs whether reading or saving failed, and whether D1 did not answer", async () => {
    const reasonFor = async (options: Parameters<typeof world>[0]) => {
      const w = world(options);
      await w.run(at(2), 1, 2);
      return w.logged[0].feeds.positions?.reason;
    };
    const storeError = new StoreTimeout();
    expect(await reasonFor({ failPrevious: true })).toBe("read_failed");
    expect(await reasonFor({ failPrevious: true, storeError })).toBe("read_timeout");
    expect(await reasonFor({ failSave: () => true })).toBe("save_failed");
    expect(await reasonFor({ failSave: () => true, storeError })).toBe("save_timeout");
  });

  it("leaves the round out of the log when not even the log can be written", async () => {
    const w = world({ failSave: () => true, failLog: true });
    const attempts = await w.minute();
    expect(attempts).toHaveLength(3);
    expect(w.logged).toEqual([]);
    expect(w.errors.filter((e) => e === "could not log the round")).toHaveLength(3);
  });
});

describe("runSlot pruning", () => {
  it("prunes the log once per hour, from slot 0, keeping 8 days", async () => {
    const hour = Date.UTC(2026, 10, 12, 10, 0, 0);
    const w = world();
    await w.run(hour + 10_000, 0, 42); // downloads at 10:00:42
    expect(w.pruned).toEqual([hour + 42_000 - 8 * 86_400_000]);

    const otherSlot = world();
    await otherSlot.run(hour - 15_000, 1, 2); // downloads at 10:00:02
    expect(otherSlot.pruned).toEqual([]);

    const laterMinute = world();
    await laterMinute.run(hour + 70_000, 0, 42); // downloads at 10:01:42
    expect(laterMinute.pruned).toEqual([]);
  });
});

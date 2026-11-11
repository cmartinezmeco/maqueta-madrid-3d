import { describe, expect, it } from "vitest";
import type { Download } from "../src/feedCheck.js";
import type { Attempt, Feed } from "../src/ingestLog.js";
import { readHeaderTimestamp } from "../src/header.js";
import { runInvocation, type Deps, type SnapshotWrite } from "../src/rounds.js";
import { ALERTS, POSITIONS, POSITIONS_TS, TRIPS } from "./fixtures.js";
import { feedWithTs } from "./protobuf.js";

/** Some seconds after the newest fixture was published, and not on the hour. */
const START = Math.max(...[POSITIONS, TRIPS, ALERTS].map((feed) => readHeaderTimestamp(feed)!)) * 1000 + 17_000;

/** A fake world: a clock moved by `wait`, Renfe answering from a script, and an in-memory store. */
function world(options: {
  answers?: (feed: Feed, round: number) => Download;
  failSave?: (round: number) => boolean;
  failLog?: boolean;
  failPrevious?: boolean;
  stored?: Record<Feed, number | null>;
  start?: number;
}) {
  let now = options.start ?? START;
  let round = -1;
  const saved: SnapshotWrite[][] = [];
  const logged: Attempt[] = [];
  const pruned: number[] = [];
  const errors: string[] = [];
  const waits: number[] = [];
  const stored = options.stored ?? { positions: null, trips: null, alerts: null };
  const bodies: Record<Feed, Uint8Array> = { positions: POSITIONS, trips: TRIPS, alerts: ALERTS };
  const deps: Deps = {
    async download(feed) {
      if (feed === "positions") round += 1;
      return options.answers?.(feed, round) ?? { kind: "response", status: 200, body: bodies[feed] };
    },
    store: {
      async previous() {
        if (options.failPrevious) throw new Error("D1 unavailable");
        return { ...stored };
      },
      async save(writes, attempt) {
        if (options.failSave?.(attempt.round)) throw new Error("D1 write failed");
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
  };
  return { deps, saved, logged, pruned, errors, waits, start: options.start ?? START };
}

const outcomes = (attempt: Attempt) => [attempt.feeds.positions.outcome, attempt.feeds.trips.outcome, attempt.feeds.alerts.outcome];

describe("runInvocation", () => {
  it("runs three rounds 20 s apart", async () => {
    const w = world({});
    const attempts = await runInvocation(w.start, w.deps);
    expect(attempts.map((a) => a.round)).toEqual([0, 1, 2]);
    expect(attempts.map((a) => a.attemptedAtMs - w.start)).toEqual([0, 20_000, 40_000]);
    expect(w.waits).toEqual([20_000, 20_000]);
  });

  it("saves new feeds once and then logs them as unchanged without rewriting", async () => {
    const w = world({});
    await runInvocation(w.start, w.deps);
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
      answers: (feed, round) =>
        feed === "positions" && round === 1
          ? { kind: "timeout" }
          : feed === "trips" && round > 0
            ? { kind: "response", status: 200, body: feedWithTs(POSITIONS_TS - 60) }
            : { kind: "response", status: 200, body: feed === "positions" ? POSITIONS : feed === "trips" ? TRIPS : ALERTS },
    });
    await runInvocation(w.start, w.deps);
    expect(w.saved[1]).toEqual([]);
    expect(w.logged[1].feeds.positions).toMatchObject({ outcome: "renfe_error", reason: "timeout" });
    expect(w.logged[1].feeds.trips).toMatchObject({ outcome: "renfe_error", reason: "backwards" });
    expect(w.logged[2].feeds.positions.outcome).toBe("unchanged");
  });

  it("logs our own failure when the round cannot be saved, and retries the feed next round", async () => {
    const w = world({ failSave: (round) => round === 0 });
    await runInvocation(w.start, w.deps);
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
      answers: (feed) =>
        feed === "alerts" ? { kind: "network" } : { kind: "response", status: 200, body: feed === "positions" ? POSITIONS : TRIPS },
    });
    await runInvocation(w.start, w.deps);
    expect(outcomes(w.logged[0])).toEqual(["unchanged", "own_error", "renfe_error"]);
  });

  it("does not save anything while the stored snapshots cannot be read", async () => {
    const w = world({ failPrevious: true });
    await runInvocation(w.start, w.deps);
    expect(w.saved).toEqual([]);
    expect(w.logged.map(outcomes)).toEqual(Array(3).fill(["own_error", "own_error", "own_error"]));
  });

  it("leaves the round out of the log when not even the log can be written", async () => {
    const w = world({ failSave: () => true, failLog: true });
    const attempts = await runInvocation(w.start, w.deps);
    expect(attempts).toHaveLength(3);
    expect(w.logged).toEqual([]);
    expect(w.errors.filter((e) => e === "could not log the round")).toHaveLength(3);
  });

  it("prunes the log once per hour, keeping 8 days", async () => {
    const onTheHour = Date.UTC(2026, 10, 12, 10, 0, 0);
    const w = world({ start: onTheHour });
    await runInvocation(onTheHour, w.deps);
    expect(w.pruned).toEqual([onTheHour - 8 * 86_400_000]);

    const later = world({ start: onTheHour + 60_000 });
    await runInvocation(onTheHour + 60_000, later.deps);
    expect(later.pruned).toEqual([]);
  });

  it("does not wait when a slow round already used up the gap", async () => {
    const w = world({});
    w.deps.download = async (feed) => {
      if (feed === "positions") await w.deps.wait(25_000); // Renfe takes 25 s
      return { kind: "response", status: 200, body: feed === "positions" ? POSITIONS : feed === "trips" ? TRIPS : ALERTS };
    };
    const attempts = await runInvocation(w.start, w.deps);
    expect(attempts.map((a) => a.attemptedAtMs - w.start)).toEqual([0, 25_000, 50_000]);
  });
});

import { describe, expect, it } from "vitest";
import { buildCycles, percentile, type LogRecord } from "../bench/cycles.js";

const rec = (feed: string, path: string | null, changed: boolean | null, bytes = 10, result = "ok"): LogRecord =>
  ({ feed, path, changed, bytes, result });

describe("buildCycles", () => {
  it("groups the three feeds and reuses the last stored file when unchanged", () => {
    const cycles = buildCycles([
      rec("vehicle_positions", "a/vp1.pb", true),
      rec("trip_updates", "a/tu1.pb", true),
      rec("alerts", "a/al1.pb", true),
      rec("vehicle_positions", "a/vp2.pb", true, 20),
      rec("trip_updates", null, false),
      rec("alerts", null, false),
    ]);
    expect(cycles).toEqual([
      { positions: "a/vp1.pb", trips: "a/tu1.pb", alerts: "a/al1.pb", bytes: 30 },
      { positions: "a/vp2.pb", trips: "a/tu1.pb", alerts: "a/al1.pb", bytes: 40 },
    ]);
  });

  it("skips cycles until every feed has a stored file and ignores failed attempts", () => {
    const cycles = buildCycles([
      rec("vehicle_positions", "vp1.pb", true),
      rec("trip_updates", null, null, 0, "network_error"),
      rec("alerts", "al1.pb", true),
      rec("vehicle_positions", null, false),
      rec("trip_updates", "tu1.pb", true),
      rec("alerts", null, false),
    ]);
    expect(cycles).toEqual([{ positions: "vp1.pb", trips: "tu1.pb", alerts: "al1.pb", bytes: 30 }]);
  });

  it("ignores start and stop events", () => {
    const cycles = buildCycles([
      { event: "start" } as unknown as LogRecord,
      rec("vehicle_positions", "vp1.pb", true),
      rec("trip_updates", "tu1.pb", true),
      rec("alerts", "al1.pb", true),
    ]);
    expect(cycles).toHaveLength(1);
  });
});

describe("percentile", () => {
  it("interpolates linearly like numpy", () => {
    expect(percentile([10, 20, 30, 40, 1000], 50)).toBe(30);
    expect(percentile([10, 20, 30, 40, 1000], 95)).toBeCloseTo(808);
    expect(percentile([5], 95)).toBe(5);
    expect(Number.isNaN(percentile([], 50))).toBe(true);
  });
});

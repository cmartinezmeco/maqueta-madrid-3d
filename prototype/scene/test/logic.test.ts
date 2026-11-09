import { describe, expect, it } from "vitest";
import { buildPath, pointAt } from "../src/geometry.js";
import { fpsStats, summarize } from "../src/metrics.js";
import { makeTestTrains, trainPosition } from "../src/trains.js";

const frames = (fps: number, seconds: number, start = 0) =>
  Array.from({ length: Math.round(fps * seconds) + 1 }, (_, i) => start + (i * 1000) / fps);

describe("fpsStats", () => {
  it("steady 60 fps", () => {
    const s = fpsStats(frames(60, 15));
    expect(s.meanFps).toBeCloseTo(60, 1);
    expect(s.worstWindowFps).toBeCloseTo(60, 0);
    expect(s.durationMs).toBeCloseTo(15000, 0);
  });

  it("a half-second freeze drags the worst one-second window down", () => {
    const before = frames(60, 5);
    const last = before[before.length - 1];
    const after = frames(60, 5, last + 500);
    const s = fpsStats([...before, ...after]);
    expect(s.worstWindowFps).toBeLessThanOrEqual(31);
    expect(s.worstWindowFps).toBeGreaterThanOrEqual(29);
    expect(s.meanFps).toBeLessThan(60);
  });

  it("short or empty sessions", () => {
    expect(fpsStats([])).toEqual({ frames: 0, durationMs: 0, meanFps: null, worstWindowFps: null });
    expect(fpsStats([0]).meanFps).toBeNull();
    const short = fpsStats(frames(30, 0.5));
    expect(short.meanFps).toBeCloseTo(30, 0);
    expect(short.worstWindowFps).toBeCloseTo(30, 0); // shorter than a window: falls back to the mean
  });
});

describe("summarize", () => {
  it("median and max of decode times", () => {
    expect(summarize([3, 1, 2, 10])).toEqual({ count: 4, median: 2.5, max: 10 });
    expect(summarize([])).toEqual({ count: 0, median: null, max: null });
  });
});

describe("geometry", () => {
  // Two points 1 km apart along a parallel near Madrid.
  const lat = 40.4;
  const dLon = 1000 / (111194.93 * Math.cos((lat * Math.PI) / 180));
  const path = buildPath([[-3.7, lat], [-3.7 + dLon, lat]]);

  it("measures the path in meters", () => {
    expect(path.length).toBeCloseTo(1000, 0);
  });

  it("interpolates by distance and wraps around", () => {
    const [lon, la] = pointAt(path, 500);
    expect(lon).toBeCloseTo(-3.7 + dLon / 2, 7);
    expect(la).toBeCloseTo(lat, 7);
    expect(pointAt(path, 1500)[0]).toBeCloseTo(-3.7 + dLon / 2, 7);
    expect(pointAt(path, -250)[0]).toBeCloseTo(-3.7 + (dLon * 3) / 4, 7);
  });

  it("skips repeated points", () => {
    const p = buildPath([[-3.7, lat], [-3.7, lat], [-3.7 + dLon, lat]]);
    expect(p.length).toBeCloseTo(1000, 0);
    expect(pointAt(p, 250)[0]).toBeCloseTo(-3.7 + dLon / 4, 7);
  });
});

describe("test trains", () => {
  const lat = 40.4;
  const paths = [buildPath([[-3.7, lat], [-3.69, lat]]), buildPath([[-3.7, lat], [-3.7, lat + 0.01]])];

  it("is deterministic for a seed and uses every path", () => {
    const a = makeTestTrains(paths, 100, 42);
    const b = makeTestTrains(paths, 100, 42);
    expect(a).toEqual(b);
    expect(a).toHaveLength(100);
    expect(new Set(a.map((t) => t.path)).size).toBe(2);
  });

  it("moves trains along their path over time", () => {
    const [train] = makeTestTrains(paths, 1, 1);
    const p0 = trainPosition(paths, train, 0);
    const p1 = trainPosition(paths, train, 10);
    expect(p0).not.toEqual(p1);
  });
});

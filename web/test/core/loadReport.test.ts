import { describe, expect, it } from "vitest";
import { formatReport, onPageClock, summarizeLoad } from "../../src/core/loadReport.js";

const ORIGIN = "https://mapa.maquetamadrid3d.workers.dev";

const entry = (name: string, transferSize: number, responseEnd = 100, startTime = 0, responseStart = responseEnd) =>
  ({ name, transferSize, startTime, responseStart, responseEnd });

describe("summarizeLoad", () => {
  it("adds up what went over the network, by kind", () => {
    const summary = summarizeLoad(
      [
        entry(`${ORIGIN}/`, 2_000),
        entry(`${ORIGIN}/assets/index-abc.js`, 280_000),
        entry(`${ORIGIN}/assets/index-abc.css`, 10_500),
        entry(`${ORIGIN}/tiles/11/1002/772.pbf`, 400_000),
        entry(`${ORIGIN}/tiles/11/1003/772.pbf`, 350_000),
        entry(`${ORIGIN}/outline.json`, 3_000),
        entry(`${ORIGIN}/schedule/index.json`, 4_000),
      ],
      ORIGIN,
    );
    expect(summary.byKind).toEqual({ web: 292_500, teselas: 750_000, datos: 7_000 });
    expect(summary.total).toBe(1_049_500);
    expect(summary.requests).toBe(7);
    expect(summary.thirdParty).toEqual([]);
  });

  it("counts files served from the cache as nothing downloaded", () => {
    const summary = summarizeLoad([entry(`${ORIGIN}/tiles/11/1/1.pbf`, 0)], ORIGIN);
    expect(summary.total).toBe(0);
  });

  it("lists anything asked from other sites, which should never happen (RF-9)", () => {
    const summary = summarizeLoad([entry("https://tiles.example.org/a.pbf", 10)], ORIGIN);
    expect(summary.thirdParty).toEqual(["tiles.example.org"]);
  });
});

describe("network time", () => {
  it("is when the last download finished, so the rest is drawing", () => {
    const summary = summarizeLoad(
      [
        entry(`${ORIGIN}/`, 2_000, 300),
        entry(`${ORIGIN}/tiles/11/1/1.pbf`, 9_000, 2_600),
        entry(`${ORIGIN}/assets/a.js`, 9_000, 900),
      ],
      ORIGIN,
    );
    expect(summary.networkDoneMs).toBe(2_600);
    expect(formatReport({ modelMs: 3_000, trainsMs: 3_400 }, summary)).toContain("red 2,6 s · después 0,8 s");
  });
});

describe("until the trains are drawn", () => {
  it("what comes later does not count", () => {
    const summary = summarizeLoad([entry(`${ORIGIN}/tracks.json`, 60_000, 900), entry(`${ORIGIN}/api/snapshot`, 80_000, 21_000)], ORIGIN, 3_000);
    expect(summary).toMatchObject({ total: 60_000, requests: 1, networkDoneMs: 900 });
  });

  it("tells the slowest requests, waiting and downloading apart", () => {
    const summary = summarizeLoad(
      [entry(`${ORIGIN}/tiles/12/2005/1544.pbf`, 9, 2_600, 600, 1_000), entry(`${ORIGIN}/outline.json`, 9, 500, 400, 450)],
      ORIGIN,
    );
    expect(summary.slowest[0]).toEqual({ path: "/tiles/12/2005/1544.pbf", startMs: 600, waitMs: 400, downloadMs: 1_600 });
    expect(formatReport({ modelMs: 3_000, trainsMs: 3_400 }, summary)).toContain("/tiles/12/2005/1544.pbf 0,6 + 0,4 + 1,6 s");
  });

  it("puts the requests of the worker on the clock of the page", () => {
    const [one] = onPageClock([entry("/tracks.json", 9, 300, 100, 200)], 10_500, 10_000);
    expect(one).toMatchObject({ startTime: 600, responseStart: 700, responseEnd: 800 });
  });
});

describe("formatReport", () => {
  const summary = { total: 1_049_500, requests: 7, byKind: { web: 292_500, teselas: 750_000, datos: 7_000 }, thirdParty: [], networkDoneMs: 3_000, slowest: [] };

  it("writes seconds and megabytes the Spanish way", () => {
    const text = formatReport({ modelMs: 2_900, trainsMs: 3_456 }, summary);
    expect(text).toContain("Maqueta con trenes en 3,5 s");
    expect(text).toContain("maqueta 2,9 s · primeros trenes 3,5 s");
    expect(text).toContain("1,05 MB");
    expect(text).toContain("teselas 0,75 MB");
  });

  it("says when there were no trains", () => {
    expect(formatReport({ modelMs: 2_900, trainsMs: null }, summary)).toContain("Maqueta en 2,9 s, sin trenes");
  });
});

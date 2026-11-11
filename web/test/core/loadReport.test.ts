import { describe, expect, it } from "vitest";
import { formatReport, summarizeLoad } from "../../src/core/loadReport.js";

const ORIGIN = "https://mapa.maquetamadrid3d.workers.dev";

describe("summarizeLoad", () => {
  it("adds up what went over the network, by kind", () => {
    const summary = summarizeLoad(
      [
        { name: `${ORIGIN}/`, transferSize: 2_000 },
        { name: `${ORIGIN}/assets/index-abc.js`, transferSize: 280_000 },
        { name: `${ORIGIN}/assets/index-abc.css`, transferSize: 10_500 },
        { name: `${ORIGIN}/tiles/11/1002/772.pbf`, transferSize: 400_000 },
        { name: `${ORIGIN}/tiles/11/1003/772.pbf`, transferSize: 350_000 },
        { name: `${ORIGIN}/outline.json`, transferSize: 3_000 },
        { name: `${ORIGIN}/schedule/index.json`, transferSize: 4_000 },
      ],
      ORIGIN,
    );
    expect(summary.byKind).toEqual({ web: 292_500, teselas: 750_000, datos: 7_000 });
    expect(summary.total).toBe(1_049_500);
    expect(summary.requests).toBe(7);
    expect(summary.thirdParty).toEqual([]);
  });

  it("counts files served from the cache as nothing downloaded", () => {
    const summary = summarizeLoad([{ name: `${ORIGIN}/tiles/11/1/1.pbf`, transferSize: 0 }], ORIGIN);
    expect(summary.total).toBe(0);
  });

  it("lists anything asked from other sites, which should never happen (RF-9)", () => {
    const summary = summarizeLoad([{ name: "https://tiles.example.org/a.pbf", transferSize: 10 }], ORIGIN);
    expect(summary.thirdParty).toEqual(["tiles.example.org"]);
  });
});

describe("network time", () => {
  it("is when the last download finished, so the rest is drawing", () => {
    const summary = summarizeLoad(
      [
        { name: `${ORIGIN}/`, transferSize: 2_000, responseEnd: 300 },
        { name: `${ORIGIN}/tiles/11/1/1.pbf`, transferSize: 9_000, responseEnd: 2_600 },
        { name: `${ORIGIN}/assets/a.js`, transferSize: 9_000, responseEnd: 900 },
      ],
      ORIGIN,
    );
    expect(summary.networkDoneMs).toBe(2_600);
    expect(formatReport(3_400, summary)).toContain("red 2,6 s · dibujo 0,8 s");
  });
});

describe("formatReport", () => {
  it("writes seconds and megabytes the Spanish way", () => {
    const text = formatReport(3_456, { total: 1_049_500, requests: 7, byKind: { web: 292_500, teselas: 750_000, datos: 7_000 }, thirdParty: [], networkDoneMs: 3_000 });
    expect(text).toContain("3,5 s");
    expect(text).toContain("1,05 MB");
    expect(text).toContain("teselas 0,75 MB");
  });
});

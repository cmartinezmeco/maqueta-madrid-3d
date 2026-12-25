/** ?medir=1: how long the first load took and how much it downloaded (RNF-3). Nothing is sent. */
import maplibregl from "maplibre-gl";
import { formatReport, summarizeLoad, type LoadEntry } from "../core/loadReport.js";
import { showReport, trainsDrawn } from "./report.js";

/** Without trains by then, it says so. */
const TRAINS_LIMIT_MS = 40_000;

/**
 * MapLibre fetches tiles from its own workers, which the page's measurements
 * do not see. In this mode the tiles go through the page instead.
 */
export function measuredTiles(): string {
  performance.setResourceTimingBufferSize(5000);
  maplibregl.addProtocol("medir", async (params, abort) => {
    const response = await fetch(params.url.replace("medir://", `${location.protocol}//`), { signal: abort.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return { data: await response.arrayBuffer() };
  });
  return `medir://${location.host}`;
}

/** `ofWorker` asks the worker of the trains for its own requests. */
export function measureLoad(map: maplibregl.Map, ofWorker: () => Promise<LoadEntry[]>): void {
  let modelMs: number | null = null;
  let trainsMs: number | null = null;
  let done = false;
  const finish = async () => {
    if (done || modelMs === null || (trainsMs === null && performance.now() < TRAINS_LIMIT_MS)) return;
    done = true;
    const times = { modelMs, trainsMs };
    const page = [...performance.getEntriesByType("navigation"), ...performance.getEntriesByType("resource")] as PerformanceResourceTiming[];
    const entries = [...page, ...(await ofWorker())];
    showReport(formatReport(times, summarizeLoad(entries, location.origin, Math.max(modelMs, trainsMs ?? 0))));
  };
  map.once("idle", () => {
    modelMs = performance.now();
    void finish();
  });
  map.on("render", () => {
    if (trainsMs !== null || trainsDrawn() === 0) return;
    trainsMs = performance.now();
    void finish();
  });
  setTimeout(() => void finish(), TRAINS_LIMIT_MS + 100);
}

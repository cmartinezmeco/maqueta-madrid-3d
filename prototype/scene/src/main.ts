import { ColumnLayer } from "@deck.gl/layers";
import { MapboxOverlay } from "@deck.gl/mapbox";
import { AttributionControl, Map as MapLibreMap } from "maplibre-gl";
import { buildPath, type LonLat } from "./geometry.js";
import { fpsStats, summarize } from "./metrics.js";
import { makeTestTrains, trainPosition } from "./trains.js";

const STYLE = "https://tiles.openfreemap.org/styles/liberty";

// Lighter variants for RF-36, chosen from the address: ?dpr=1&edificios=no&trenes=50
const params = new URLSearchParams(location.search);
const PIXEL_RATIO = params.has("dpr") ? Number(params.get("dpr")) : devicePixelRatio;
const BUILDINGS = params.get("edificios") !== "no";
const TRAIN_COUNT = params.has("trenes") ? Number(params.get("trenes")) : 100;
const VARIANT = `resolución ${PIXEL_RATIO}x · edificios ${BUILDINGS ? "sí" : "no"} · ${TRAIN_COUNT} trenes`;
const SESSION_MS = 15_000;
const $ = (id: string) => document.getElementById(id)!;

const map = new MapLibreMap({
  container: "map",
  style: STYLE,
  center: [-3.6925, 40.4065], // Atocha
  zoom: 15,
  pitch: 60,
  bearing: -20,
  maxBounds: [[-3.76, 40.35], [-3.62, 40.5]], // box around the M-30
  attributionControl: false,
  pixelRatio: PIXEL_RATIO,
});
map.addControl(
  new AttributionControl({
    compact: true,
    customAttribution: "Trazados: Origen de los datos: Renfe Operadora · Trenes simulados (datos de prueba)",
  }),
);

// Interleaved: trains are drawn in the map's own WebGL context, so buildings can hide them.
const overlay = new MapboxOverlay({ interleaved: true, layers: [] });
map.addControl(overlay);

// --- frame timing -------------------------------------------------------------
// Counted with requestAnimationFrame, i.e. the frames the browser actually shows.
// (The map alone only redraws while the camera moves; the trains animate every frame.)
const renderTimes: number[] = [];
let session: number[] | null = null;
let firstTrainMs: number | null = null;
function countFrame(now: number) {
  renderTimes.push(now);
  while (renderTimes.length && renderTimes[0] < now - 1000) renderTimes.shift();
  session?.push(now);
}
setInterval(() => ($("fps").textContent = String(renderTimes.length)), 500);

// --- decoding worker ------------------------------------------------------------
const decodeTimes: { ms: number; at: number }[] = [];
const worker = new Worker(new URL("./decoder.worker.ts", import.meta.url), { type: "module" });
worker.onmessage = (e: MessageEvent) => {
  if (e.data.error) {
    $("decode").textContent = "error";
    console.error(e.data.error);
    return;
  }
  decodeTimes.push({ ms: e.data.ms, at: performance.now() });
  $("decode").textContent = `${e.data.ms.toFixed(1)} ms (${e.data.trains} trenes reales)`;
};

// --- test trains ----------------------------------------------------------------
map.on("load", async () => {
  if (!BUILDINGS && map.getLayer("building-3d")) map.setLayoutProperty("building-3d", "visibility", "none");
  const shapes: { id: string; coords: LonLat[] }[] = await (await fetch("/data/shapes.json")).json();
  const paths = shapes.map((s) => buildPath(s.coords)).filter((p) => p.length > 0);
  const trains = makeTestTrains(paths, TRAIN_COUNT, 2026);
  const t0 = performance.now();

  const frame = (now: number) => {
    countFrame(now);
    const seconds = (now - t0) / 1000;
    overlay.setProps({
      layers: [
        new ColumnLayer({
          id: "test-trains",
          data: trains,
          diskResolution: 4,
          radius: 14,
          extruded: true,
          getPosition: (t) => trainPosition(paths, t, seconds),
          getElevation: 10,
          getFillColor: [214, 69, 52],
          updateTriggers: { getPosition: seconds },
        }),
      ],
    });
    if (firstTrainMs === null) firstTrainMs = performance.now();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
});

// --- measurement session ----------------------------------------------------------
function transferredBytes(): { bytes: number; unknown: number } {
  const entries = [
    ...performance.getEntriesByType("navigation"),
    ...performance.getEntriesByType("resource"),
  ] as PerformanceResourceTiming[];
  let bytes = 0;
  let unknown = 0;
  for (const e of entries) {
    if (e.transferSize > 0) bytes += e.transferSize;
    else unknown++; // cached, or cross-origin without Timing-Allow-Origin
  }
  return { bytes, unknown };
}

function memoryMb(): string {
  const memory = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
  return memory ? `${(memory.usedJSHeapSize / 1048576).toFixed(0)} MB` : "no disponible";
}

$("measure").addEventListener("click", () => {
  const button = $("measure") as HTMLButtonElement;
  button.disabled = true;
  session = [];
  const started = performance.now();
  $("result").textContent = "Midiendo… mueve la cámara durante 15 s.";
  setTimeout(() => {
    const stats = fpsStats(session!);
    session = null;
    button.disabled = false;
    const decode = summarize(decodeTimes.map((d) => d.ms));
    const inSession = decodeTimes.filter((d) => d.at >= started).length;
    const transfer = transferredBytes();
    const fmt = (x: number | null, digits = 1) => (x === null ? "–" : x.toFixed(digits));
    $("result").textContent = [
      `fps medio: ${fmt(stats.meanFps)}`,
      `peor tramo de 1 s: ${fmt(stats.worstWindowFps, 0)} fps`,
      `fotogramas: ${stats.frames} en ${(stats.durationMs / 1000).toFixed(1)} s`,
      `hasta el primer tren: ${firstTrainMs === null ? "–" : (firstTrainMs / 1000).toFixed(1) + " s"}`,
      `descargado: ${(transfer.bytes / 1048576).toFixed(1)} MB (+${transfer.unknown} recursos sin tamaño visible)`,
      `memoria JS: ${memoryMb()}`,
      `decodificación: mediana ${fmt(decode.median)} ms, máx. ${fmt(decode.max)} ms (${decode.count} en total, ${inSession} durante la medición)`,
      `variante: ${VARIANT}`,
      `pantalla: ${innerWidth}×${innerHeight} @${devicePixelRatio}x`,
      `${new Date().toLocaleString("es-ES")}`,
    ].join("\n");
  }, SESSION_MS);
});

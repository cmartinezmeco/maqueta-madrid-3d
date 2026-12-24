/**
 * The model: a map of the area inside the M-30, tilted on the table (RF-5),
 * with the camera kept over it (RF-36) and a clear message when the device
 * cannot draw 3D (RF-39).
 */
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { clampToOutline, fitOutline, isAwayFromOverview, LIMITS, type Camera, type LngLat } from "./core/camera.js";
import { formatReport, summarizeLoad } from "./core/loadReport.js";
import { modelStyle } from "./map/style.js";
import { startTrains } from "./trains.js";
import { addBackButton, cameraOf } from "./ui/backButton.js";

/** Overview: the whole model, tilted and slightly turned (approved mock-ups). */
const OVERVIEW = { pitch: 38, bearing: -10 };
/** Kept free around the model: the status line above and the attribution below. */
const MARGIN = { side: 12, top: 84, bottom: 72 };

/** In development, ?opcion=B compares the options of the design decision being taken. */
const OPTION = import.meta.env.DEV ? new URLSearchParams(location.search).get("opcion") : null;
if (OPTION === "B") OVERVIEW.pitch = 25;
if (OPTION === "C") OVERVIEW.pitch = 50;

function overviewFor(map: maplibregl.Map, ring: LngLat[]): Camera {
  const { clientWidth: width, clientHeight: height } = map.getContainer();
  const box = { left: MARGIN.side, right: width - MARGIN.side, top: MARGIN.top, bottom: height - MARGIN.bottom };
  return fitOutline(ring, { width, height }, box, OVERVIEW);
}

function showProblem(text: string): void {
  const box = document.getElementById("problem")!;
  box.textContent = text;
  box.hidden = false;
}

function canDraw3d(): boolean {
  try {
    return !!document.createElement("canvas").getContext("webgl2");
  } catch {
    return false;
  }
}

/** On a phone the native resolution drops to 19 fps in wide views; up to 1.5 it holds (docs/performance.md). */
const PIXEL_RATIO = matchMedia("(pointer: coarse)").matches ? Math.min(devicePixelRatio, 1.5) : devicePixelRatio;

/** ?medir=1 shows how long the first load took and how much it downloaded (RNF-3). Nothing is sent. */
const MEASURE = new URLSearchParams(location.search).get("medir") === "1";
if (MEASURE) {
  performance.setResourceTimingBufferSize(5000);
  // MapLibre fetches tiles from its own workers, which the page's measurements
  // do not see. In this mode the tiles go through the page instead.
  maplibregl.addProtocol("medir", async (params, abort) => {
    const response = await fetch(params.url.replace("medir://", `${location.protocol}//`), { signal: abort.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return { data: await response.arrayBuffer() };
  });
}

function showLoadReport(): void {
  const entries = [
    ...performance.getEntriesByType("navigation"),
    ...performance.getEntriesByType("resource"),
  ] as PerformanceResourceTiming[];
  const box = document.createElement("pre");
  box.className = "load-report";
  box.textContent = formatReport(performance.now(), summarizeLoad(entries, location.origin));
  document.body.append(box);
}

async function start(): Promise<void> {
  if (!canDraw3d()) {
    showProblem("Este dispositivo o navegador no puede dibujar la maqueta en 3D. Prueba con otro navegador o actualízalo.");
    return;
  }
  const outline = (await (await fetch("/outline.json")).json()) as { geometry: { coordinates: LngLat[][] } };
  const ring = outline.geometry.coordinates[0];
  const lons = ring.map(([lon]) => lon);
  const lats = ring.map(([, lat]) => lat);
  const bounds: [LngLat, LngLat] = [
    [Math.min(...lons), Math.min(...lats)],
    [Math.max(...lons), Math.max(...lats)],
  ];

  const map = new maplibregl.Map({
    container: "map",
    style: modelStyle(MEASURE ? `medir://${location.host}` : location.origin, [bounds[0][0], bounds[0][1], bounds[1][0], bounds[1][1]]),
    maxZoom: LIMITS.maxZoom,
    maxPitch: LIMITS.maxPitch,
    attributionControl: { compact: true },
    canvasContextAttributes: { antialias: true },
    pixelRatio: PIXEL_RATIO,
  });
  let overview = overviewFor(map, ring);
  map.jumpTo(overview);
  map.setMinZoom(overview.zoom - LIMITS.zoomOutMargin);
  addBackButton(map, () => overview);
  // The phone turned round, or the browser's bar gone: the overview fits the new screen.
  map.on("resize", () => {
    const before = overview;
    overview = overviewFor(map, ring);
    map.setMinZoom(overview.zoom - LIMITS.zoomOutMargin);
    if (!isAwayFromOverview(cameraOf(map), before)) map.jumpTo(overview);
  });
  map.once("style.load", () => startTrains(map));
  if (import.meta.env.DEV) (window as unknown as { map: maplibregl.Map }).map = map; // for debugging in local only
  // Marks the first complete drawing, for screenshots and load measurements.
  map.once("idle", () => {
    document.documentElement.dataset.ready = "1";
    if (MEASURE) showLoadReport();
  });
  // The centre of the view never leaves the model.
  map.on("moveend", () => {
    const centre = map.getCenter();
    const [lon, lat] = clampToOutline([centre.lng, centre.lat], ring);
    if (lon !== centre.lng || lat !== centre.lat) map.easeTo({ center: [lon, lat], duration: 300 });
  });
  map.on("error", (event) => console.error("map error:", event.error?.message));
  map.on("webglcontextlost", () => showProblem("Se ha perdido el dibujo en 3D. Recarga la página para volver a verlo."));
}

start().catch(() => showProblem("No se ha podido cargar la maqueta. Comprueba la conexión y recarga la página."));

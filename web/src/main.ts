/**
 * The model: a map of the area inside the M-30, tilted on the table (RF-5),
 * with the camera kept over it (RF-36) and a clear message when the device
 * cannot draw 3D (RF-39).
 */
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { clampToOutline, fitOutline, isAwayFromOverview, LIMITS, type Camera, type LngLat } from "./core/camera.js";
import { addSlab } from "./map/slabLayer.js";
import { modelStyle } from "./map/style.js";
import { measuredTiles, measureLoad } from "./measure/load.js";
import { startTrains } from "./trains.js";
import { addBackButton, cameraOf } from "./ui/backButton.js";
import { marginFor } from "./ui/statusLine.js";

/** Overview: the whole model, tilted and slightly turned (approved mock-ups). */
const OVERVIEW = { pitch: 38, bearing: -10 };

function overviewFor(map: maplibregl.Map, ring: LngLat[]): Camera {
  const { clientWidth: width, clientHeight: height } = map.getContainer();
  const { side, top, bottom } = marginFor(width);
  const box = { left: side, right: width - side, top, bottom: height - bottom };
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

/** ?medir=1 measures the first load (RNF-3) and ?medir=fps the frame rate (RNF-2). Nothing is sent. */
const MEASURE = new URLSearchParams(location.search).get("medir");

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
    style: modelStyle(MEASURE === "1" ? measuredTiles() : location.origin, [bounds[0][0], bounds[0][1], bounds[1][0], bounds[1][1]]),
    maxZoom: LIMITS.maxZoom,
    maxPitch: LIMITS.maxPitch,
    attributionControl: false, // the sources go with the time of the data (ui/statusLine.ts)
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
  map.once("style.load", () => {
    addSlab(map, ring);
    const { requests } = startTrains(map, ring);
    if (MEASURE === "1") measureLoad(map, requests);
    if (MEASURE === "fps") void import("./measure/frames.js").then(({ measureFrames }) => measureFrames(map, () => overview));
  });
  if (import.meta.env.DEV) (window as unknown as { map: maplibregl.Map }).map = map; // for debugging in local only
  // Marks the first complete drawing, for screenshots and load measurements.
  map.once("idle", () => {
    document.documentElement.dataset.ready = "1";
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

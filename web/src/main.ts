/**
 * The model: a map of the area inside the M-30, tilted on the table (RF-5),
 * with the camera kept over it (RF-36) and a clear message when the device
 * cannot draw 3D (RF-39).
 */
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { clampToOutline, LIMITS, type LngLat } from "./core/camera.js";
import { addPlateImage, modelStyle, type NamesOption } from "./map/style.js";
import { addBackButton } from "./ui/backButton.js";

/** Overview: the whole model, tilted and slightly turned (approved mock-ups). */
const OVERVIEW = { pitch: 38, bearing: -10 };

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
    // TEMPORARY design mock-up (step 6.3): ?nombres=1|2|3.
    style: modelStyle(location.origin, [bounds[0][0], bounds[0][1], bounds[1][0], bounds[1][1]],
      (["1", "2", "3"].find((o) => o === new URLSearchParams(location.search).get("nombres")) ?? "1") as NamesOption),
    maxZoom: LIMITS.maxZoom,
    maxPitch: LIMITS.maxPitch,
    attributionControl: { compact: true },
    canvasContextAttributes: { antialias: true },
  });
  // Fit the model seen from above and straight, then turn and tilt it: fitting
  // with the turn and tilt already
  // applied leaves the model small in the middle of a phone screen.
  const flat = map.cameraForBounds(bounds, { padding: 12 })!;
  const overview = { center: flat.center!, zoom: flat.zoom!, ...OVERVIEW };
  map.jumpTo(overview);
  map.setMinZoom(overview.zoom - LIMITS.zoomOutMargin);
  const centre = maplibregl.LngLat.convert(overview.center);
  addBackButton(map, { center: [centre.lng, centre.lat], zoom: overview.zoom, pitch: overview.pitch, bearing: overview.bearing });
  if (import.meta.env.DEV) (window as unknown as { map: maplibregl.Map }).map = map; // for debugging in local only
  map.on("styleimagemissing", (event) => {
    if (event.id === "label-plate") addPlateImage(map as never);
  });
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

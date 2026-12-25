/**
 * Frame rate of a measuring session (RNF-2): the camera follows the same path
 * every time, so that sessions and versions can be compared. Nothing is sent.
 */
import type { Camera } from "./camera.js";

export const SESSION_S = 15;

/** Stops of the camera after the overview, one every 3 s: over the tunnels, the busiest stations and the widest views. */
const STOPS: Camera[] = [
  { center: [-3.7035, 40.4169], zoom: 14.2, pitch: 55, bearing: 20 }, // Sol
  { center: [-3.6893, 40.4065], zoom: 15.8, pitch: 62, bearing: 75 }, // Atocha
  { center: [-3.6921, 40.4465], zoom: 14.6, pitch: 62, bearing: 5 }, // Nuevos Ministerios
  { center: [-3.6823, 40.4721], zoom: 13.4, pitch: 50, bearing: -40 }, // Chamartín
];

const mix = (a: number, b: number, share: number) => a + (b - a) * share;

/** Where the camera is at a second of the session. It leaves the overview and comes back to it. */
export function cameraAt(second: number, overview: Camera): Camera {
  const stops = [overview, ...STOPS, overview];
  const at = Math.max(0, Math.min(1, second / SESSION_S)) * (stops.length - 1);
  const from = Math.min(Math.floor(at), stops.length - 2);
  const [a, b, share] = [stops[from], stops[from + 1], at - from];
  return {
    center: [mix(a.center[0], b.center[0], share), mix(a.center[1], b.center[1], share)],
    zoom: mix(a.zoom, b.zoom, share),
    pitch: mix(a.pitch, b.pitch, share),
    bearing: mix(a.bearing, b.bearing, share),
  };
}

export interface FrameRate {
  mean: number;
  /** The fewest frames in any second of the session, and when that second starts. */
  worst: number;
  worstAtS: number;
  /** The longest wait between two frames. */
  longestMs: number;
}

/** `times` are the moments of each drawing, in ms. Null if they do not cover a second. */
export function frameRate(times: number[]): FrameRate | null {
  const first = times[0];
  const last = times[times.length - 1];
  if (times.length < 2 || last - first < 1000) return null;
  let [worst, worstAt, longestMs] = [Infinity, first, 0];
  let end = 0;
  for (let i = 0; i < times.length; i++) {
    if (i > 0) longestMs = Math.max(longestMs, times[i] - times[i - 1]);
    if (times[i] + 1000 > last) continue;
    while (end + 1 < times.length && times[end + 1] <= times[i] + 1000 + 1e-6) end++;
    if (end - i < worst) [worst, worstAt] = [end - i, times[i]];
  }
  return { mean: ((times.length - 1) * 1000) / (last - first), worst, worstAtS: (worstAt - first) / 1000, longestMs };
}

const number = (value: number, decimals: number) => value.toFixed(decimals).replace(".", ",");

export function formatFrameRate(rate: FrameRate | null, trains: number[], screen: { width: number; height: number; pixelRatio: number }): string {
  if (!rate) return "No se ha podido medir. Vuelve a cargar la página.";
  const average = trains.reduce((sum, count) => sum + count, 0) / Math.max(1, trains.length);
  return [
    `Media: ${number(rate.mean, 1)} fps`,
    `Peor segundo: ${rate.worst} fps (segundo ${number(rate.worstAtS, 1)})`,
    `Pausa más larga: ${Math.round(rate.longestMs)} ms`,
    `Trenes: ${number(average, 1)} de media`,
    `Pantalla: ${screen.width}×${screen.height} a ×${number(screen.pixelRatio, 2)}`,
  ].join("\n");
}

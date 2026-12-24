/**
 * How often the model is drawn again while only the trains move. Every frame
 * draws the whole city, so on a phone the fewer the better: from far away a
 * train takes a second to cross a pixel, and close up it needs to be smooth.
 */
import { TOP_SPEED_M_S } from "./motion.js";

const EARTH_M = 40_075_016.7;
/** MapLibre's zoom 0 fits the Earth in 512 px. */
const TILE_PX = 512;

export const metresPerPixel = (zoom: number, lat: number): number =>
  (EARTH_M * Math.cos((lat * Math.PI) / 180)) / (TILE_PX * 2 ** zoom);

/** Enough for the fades of 1 s to look like fades. */
export const MIN_FPS = 10;
export const MAX_FPS = 30;
/** Drawings for each pixel a train moves at full speed. */
const PER_PIXEL = 3;

export function framesPerSecond(zoom: number, lat: number): number {
  return Math.max(MIN_FPS, Math.min(MAX_FPS, (PER_PIXEL * TOP_SPEED_M_S) / metresPerPixel(zoom, lat)));
}

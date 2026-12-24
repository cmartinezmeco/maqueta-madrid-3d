/**
 * Camera limits of the model (RF-36): the centre never leaves the area inside
 * the M-30, the zoom stops where buildings still look right, and the tilt
 * stops before the horizon shows. Pure functions on [lon, lat] pairs.
 */

export type LngLat = [number, number];

export const LIMITS = {
  /** z16 tiles stretched further than this look blurry on the buildings. */
  maxZoom: 17.5,
  /** Beyond this the edge of the table and the horizon come into view. */
  maxPitch: 65,
  /** How far the visitor may zoom out from the overview. */
  zoomOutMargin: 0.5,
};

/** Ray casting on a closed ring. */
export function isInside([x, y]: LngLat, ring: LngLat[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * The point itself if it is inside the outline, otherwise the nearest point
 * of the edge. Distances use longitude scaled by cos(latitude), which is
 * accurate enough for a city.
 */
export function clampToOutline(point: LngLat, ring: LngLat[]): LngLat {
  if (isInside(point, ring)) return point;
  const k = Math.cos((point[1] * Math.PI) / 180);
  let best: LngLat = ring[0];
  let bestDistance = Infinity;
  for (let i = 0; i < ring.length - 1; i++) {
    const [ax, ay] = ring[i];
    const [bx, by] = ring[i + 1];
    const dx = (bx - ax) * k;
    const dy = by - ay;
    const px = (point[0] - ax) * k;
    const py = point[1] - ay;
    const length2 = dx * dx + dy * dy;
    const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, (px * dx + py * dy) / length2));
    const distance = (px - t * dx) ** 2 + (py - t * dy) ** 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = [ax + t * (bx - ax), ay + t * (by - ay)];
    }
  }
  return best;
}

export interface Camera {
  center: LngLat;
  zoom: number;
  pitch: number;
  bearing: number;
}

/** How far the camera may drift before the "back to the overview" button matters. */
export const AWAY = { metres: 400, zoom: 0.3, degrees: 12 };

/** Whether the visitor has moved the model away from the overview (RF-37). */
export function isAwayFromOverview(camera: Camera, overview: Camera): boolean {
  const k = Math.cos((overview.center[1] * Math.PI) / 180);
  const metres =
    Math.hypot((camera.center[0] - overview.center[0]) * k, camera.center[1] - overview.center[1]) * 111_320;
  const turned = Math.abs(((camera.bearing - overview.bearing + 540) % 360) - 180);
  return (
    metres > AWAY.metres ||
    Math.abs(camera.zoom - overview.zoom) > AWAY.zoom ||
    turned > AWAY.degrees ||
    Math.abs(camera.pitch - overview.pitch) > AWAY.degrees
  );
}

/** MapLibre's camera: it sits 1.5 screen heights away from the centre (a field of view of 36.87°). */
const CAMERA_DISTANCE = 1.5;
const TILE_PX = 512;

const mercator = ([lon, lat]: LngLat): [number, number] => [
  lon / 360 + 0.5,
  0.5 + Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI), // northwards
];
const fromMercator = (x: number, y: number): LngLat => [
  (x - 0.5) * 360,
  (Math.atan(Math.exp((y - 0.5) * 2 * Math.PI)) * 360) / Math.PI - 90,
];

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * The view that shows the whole outline as large as it fits in a box of the
 * screen, already turned and tilted. MapLibre's own fitting works on the
 * rectangle around the outline, and leaves the model small on a phone.
 */
export function fitOutline(
  ring: LngLat[],
  screen: { width: number; height: number },
  box: Box,
  { pitch, bearing }: { pitch: number; bearing: number },
): Camera {
  const distance = CAMERA_DISTANCE * screen.height;
  const [tilt, turn] = [(pitch * Math.PI) / 180, (bearing * Math.PI) / 180];
  const turned = ring.map(mercator).map(([x, y]) => [
    x * Math.cos(turn) - y * Math.sin(turn),
    x * Math.sin(turn) + y * Math.cos(turn),
  ]);
  // Where the middle of the box is, from the middle of the screen, upwards.
  const middleX = (box.left + box.right - screen.width) / 2;
  const middleY = (screen.height - box.top - box.bottom) / 2;
  const middle = (axis: 0 | 1) => {
    const values = turned.map((point) => point[axis]);
    return (Math.min(...values) + Math.max(...values)) / 2;
  };
  let [cx, cy] = [middle(0), middle(1)];
  let scale = TILE_PX * 2 ** 11;
  // The perspective moves the edges as the view changes, so it is approached step by step.
  for (let step = 0; step < 100; step++) {
    const seen = turned.map(([x, y]) => {
      const up = (y - cy) * scale;
      const nearer = distance / (distance + up * Math.sin(tilt));
      return [(x - cx) * scale * nearer, up * Math.cos(tilt) * nearer];
    });
    const [xs, ys] = [seen.map(([x]) => x), seen.map(([, y]) => y)];
    const [west, east, south, north] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    cx += (((west + east) / 2 - middleX) / scale) * 0.7;
    cy += (((south + north) / 2 - middleY) / (scale * Math.cos(tilt))) * 0.7;
    scale *= Math.min((box.right - box.left) / (east - west), (box.bottom - box.top) / (north - south)) ** 0.7;
  }
  const center = fromMercator(cx * Math.cos(turn) + cy * Math.sin(turn), -cx * Math.sin(turn) + cy * Math.cos(turn));
  return { center, zoom: Math.log2(scale / TILE_PX), pitch, bearing };
}

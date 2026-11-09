/** Polylines measured in meters on a local plane (good enough at city scale). */

const METERS_PER_DEG = 111194.93; // pi * 6371008.8 / 180

export type LonLat = [number, number];

export interface Path {
  coords: LonLat[];
  cum: number[]; // distance in meters from the start to each point
  length: number;
}

function segmentMeters(a: LonLat, b: LonLat): number {
  const k = Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180);
  return Math.hypot((b[0] - a[0]) * METERS_PER_DEG * k, (b[1] - a[1]) * METERS_PER_DEG);
}

export function buildPath(points: LonLat[]): Path {
  const coords: LonLat[] = [];
  const cum: number[] = [];
  let total = 0;
  for (const p of points) {
    const prev = coords[coords.length - 1];
    if (prev) {
      const d = segmentMeters(prev, p);
      if (d === 0) continue;
      total += d;
    }
    coords.push(p);
    cum.push(total);
  }
  return { coords, cum, length: total };
}

/** Point at `distance` meters along the path, wrapping around its length. */
export function pointAt(path: Path, distance: number): LonLat {
  if (path.coords.length === 1 || path.length === 0) return path.coords[0];
  const d = ((distance % path.length) + path.length) % path.length;
  let lo = 0;
  let hi = path.cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (path.cum[mid] <= d) lo = mid;
    else hi = mid;
  }
  const t = (d - path.cum[lo]) / (path.cum[hi] - path.cum[lo]);
  const a = path.coords[lo];
  const b = path.coords[hi];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

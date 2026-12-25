/**
 * Where a train is on the real tracks (RF-10). Everything about a train is
 * measured along one line: the path of its trip, in metres from its first
 * stop inside the known routes. A position of Renfe is turned into a fraction
 * between two stations on Renfe's own shape, and that fraction is applied
 * between the same two stations on the real track (linear referencing).
 */
import { isInside, type LngLat } from "./camera.js";
import type { Vehicle } from "./madrid.js";
import type { Trip } from "./schedule.js";

export interface Polyline {
  coords: LngLat[];
  /** Distance of each point from the first one, in metres. */
  m: number[];
}

export interface Route {
  line: string;
  real: Polyline & { tunnels: [number, number][]; stations: { stop: string; m: number }[] };
  renfe: Polyline & { stations: { stop: string; m: number }[] };
}

export interface Tracks {
  routes: Record<string, Route>;
}

/** The stretch of a trip between two consecutive stops. */
export interface Leg {
  /** Null where no known route covers it: the train is not drawn there. */
  route: Route | null;
  renfe: [number, number];
  real: [number, number];
  /** Position of the leg along the path. */
  start: number;
  end: number;
}

export interface TripPath {
  trip: Trip;
  /** Position of each stop of the trip along the path. */
  stopM: number[];
  legs: Leg[];
  /** Stretches of the path inside the model. */
  inside: [number, number][];
}

/**
 * How far a position may be from where its own message says the train is.
 * In the capture, 99.6 % of the positions agree with the station and status
 * they come with; the rest are errors, often kilometres away.
 */
export const MAX_OFF_M = 150;

const METRES_PER_DEGREE = 111_320;
const EDGE_STEP_M = 20;

/** Last index of a sorted list whose value is at or below x (0 if none is). */
function indexBelow(sorted: number[], x: number): number {
  let low = 0;
  let high = sorted.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (sorted[middle] <= x) low = middle;
    else high = middle - 1;
  }
  return low;
}

export function pointAt({ coords, m }: Polyline, at: number): LngLat {
  const i = Math.min(indexBelow(m, at), coords.length - 2);
  const span = m[i + 1] - m[i];
  const t = span > 0 ? Math.max(0, Math.min(1, (at - m[i]) / span)) : 0;
  const [ax, ay] = coords[i];
  const [bx, by] = coords[i + 1];
  return [ax + t * (bx - ax), ay + t * (by - ay)];
}

/** Nearest point of a stretch of the line: its distance along it and how far it is, in metres. */
export function project({ coords, m }: Polyline, [lon, lat]: LngLat, [from, to]: [number, number]): { m: number; offM: number } {
  const kx = METRES_PER_DEGREE * Math.cos((lat * Math.PI) / 180);
  let best = { m: from, offM: Infinity };
  for (let i = 0; i < coords.length - 1; i++) {
    if (m[i + 1] < from || m[i] > to) continue;
    const ax = (coords[i][0] - lon) * kx;
    const ay = (coords[i][1] - lat) * METRES_PER_DEGREE;
    const dx = (coords[i + 1][0] - coords[i][0]) * kx;
    const dy = (coords[i + 1][1] - coords[i][1]) * METRES_PER_DEGREE;
    const span = m[i + 1] - m[i];
    const length2 = dx * dx + dy * dy;
    if (span <= 0 || length2 === 0) continue;
    // Keep to the part of the segment that belongs to the stretch.
    const low = Math.max(0, (from - m[i]) / span);
    const high = Math.min(1, (to - m[i]) / span);
    const t = Math.max(low, Math.min(high, -(ax * dx + ay * dy) / length2));
    const offM = Math.hypot(ax + t * dx, ay + t * dy);
    if (offM < best.offM) best = { m: m[i] + t * span, offM };
  }
  return best;
}

/** Stretches of a route inside the model, with their ends on its edge. */
function insideStretches(line: Polyline, outline: LngLat[]): [number, number][] {
  const length = line.m[line.m.length - 1];
  const inside = (at: number) => isInside(pointAt(line, at), outline);
  const crossing = (a: number, b: number) => {
    const first = inside(a);
    while (b - a > 0.5) {
      const middle = (a + b) / 2;
      if (inside(middle) === first) a = middle;
      else b = middle;
    }
    return (a + b) / 2;
  };
  const stretches: [number, number][] = [];
  let start = inside(0) ? 0 : null;
  for (let at = 0; at < length; at += EDGE_STEP_M) {
    const next = Math.min(length, at + EDGE_STEP_M);
    if (inside(next) === (start !== null)) continue;
    const edge = crossing(at, next);
    if (start === null) start = edge;
    else {
      stretches.push([start, edge]);
      start = null;
    }
  }
  if (start !== null) stretches.push([start, length]);
  return stretches;
}

interface KnownRoute {
  route: Route;
  /** Position of each station on both lines, by stop id. */
  stations: Map<string, { real: number; renfe: number }>;
  inside: [number, number][];
}

/** Paths of trips over the known routes; each route is prepared only once. */
export class PathBuilder {
  private readonly routes: KnownRoute[];

  constructor(tracks: Tracks, outline: LngLat[]) {
    this.routes = Object.values(tracks.routes).map((route) => ({
      route,
      stations: new Map(
        route.real.stations.map(({ stop, m }, i) => [stop, { real: m, renfe: route.renfe.stations[i].m }]),
      ),
      inside: insideStretches(route.real, outline),
    }));
  }

  /**
   * The path of a trip. The route is chosen by the order of its stops and not
   * by its `shape`: Renfe gives the shape of the opposite direction to all the
   * trips of the C2, C3, C4 and C7. A few trips a day run beyond their line's
   * shape (a C1 from Atocha), and there they use the route of another line
   * that calls at the same stations.
   */
  build(trip: Trip): TripPath {
    const stops = trip.stops.map(([stopId]) => stopId);
    const legs: Leg[] = [];
    const inside: [number, number][] = [];
    let at = 0;
    while (legs.length < stops.length - 1) {
      const i = legs.length;
      const run = this.longestRun(stops, i, trip.line);
      if (!run) {
        legs.push({ route: null, renfe: [0, 0], real: [0, 0], start: at, end: at });
        continue;
      }
      const { route, stations } = run.known;
      const runStart = at;
      const first = stations.get(stops[i])!.real;
      const last = stations.get(stops[run.end])!.real;
      for (let j = i; j < run.end; j++) {
        const a = stations.get(stops[j])!;
        const b = stations.get(stops[j + 1])!;
        legs.push({ route, renfe: [a.renfe, b.renfe], real: [a.real, b.real], start: at, end: at + b.real - a.real });
        at += b.real - a.real;
      }
      for (const [from, to] of run.known.inside) {
        const start = runStart + Math.max(from, first) - first;
        const end = runStart + Math.min(to, last) - first;
        if (end <= start) continue;
        const previous = inside[inside.length - 1];
        // Two routes meet at a station inside the model: one single stretch.
        if (previous && start - previous[1] < 1) previous[1] = end;
        else inside.push([start, end]);
      }
    }
    return { trip, stopM: [...legs.map((leg) => leg.start), at], legs, inside };
  }

  /** The route that follows the trip for longest from stop i on, its own line's first. */
  private longestRun(stops: string[], i: number, line: string) {
    let best: { known: KnownRoute; end: number; own: boolean } | null = null;
    for (const known of this.routes) {
      let end = i;
      let position = known.stations.get(stops[i])?.real;
      while (position !== undefined && end + 1 < stops.length) {
        const next = known.stations.get(stops[end + 1])?.real;
        if (next === undefined || next <= position) break;
        position = next;
        end++;
      }
      if (end === i) continue;
      const own = known.route.line === line;
      if (!best || (own && !best.own) || (own === best.own && end > best.end)) best = { known, end, own };
    }
    return best;
  }
}

export type Placement =
  /** `covered` is false where no known route covers the train: `m` is then the nearest covered end. */
  | { ok: true; m: number; covered: boolean }
  /** The position contradicts its own message, or there is none: it must be ignored. */
  | { ok: false; reason: "no_position" | "unknown_stop" | "off_route" };

/** Place a position of Renfe on the path of its trip. */
export function placeVehicle(path: TripPath, vehicle: Vehicle): Placement {
  if (!vehicle.position) return { ok: false, reason: "no_position" };
  const stop = path.trip.stops.findIndex(([stopId]) => stopId === vehicle.stopId);
  if (stop < 0) return { ok: false, reason: "unknown_stop" };
  const point: LngLat = [vehicle.position.lon, vehicle.position.lat];

  // IN_TRANSIT_TO names the station already left: the train is on the next leg.
  if (vehicle.status === "IN_TRANSIT_TO" && stop < path.legs.length) {
    const leg = path.legs[stop];
    if (!leg.route) return { ok: true, m: leg.start, covered: false };
    const { m, offM } = project(leg.route.renfe, point, leg.renfe);
    if (offM > MAX_OFF_M) return { ok: false, reason: "off_route" };
    const fraction = (m - leg.renfe[0]) / (leg.renfe[1] - leg.renfe[0]);
    return { ok: true, m: leg.start + fraction * (leg.end - leg.start), covered: true };
  }

  const before = path.legs[stop - 1];
  const after = path.legs[stop];
  const leg = after?.route ? after : before;
  const m = path.stopM[stop];
  if (!leg?.route) return { ok: true, m, covered: false };
  const station = pointAt(leg.route.renfe, leg === after ? leg.renfe[0] : leg.renfe[1]);
  const kx = METRES_PER_DEGREE * Math.cos((point[1] * Math.PI) / 180);
  const offM = Math.hypot((station[0] - point[0]) * kx, (station[1] - point[1]) * METRES_PER_DEGREE);
  return offM > MAX_OFF_M ? { ok: false, reason: "off_route" } : { ok: true, m, covered: true };
}

export interface TrackPoint {
  lon: number;
  lat: number;
  /** Direction of travel, in degrees clockwise from north. */
  bearing: number;
  tunnel: boolean;
}

/** The stretch of the path where the train is at `m`: a route, and the place along its real tracks. */
export function onRoute(path: TripPath, m: number): { route: Route; at: number } | null {
  const covered = path.legs.filter((one) => one.route);
  const leg = covered.find((one) => m <= one.end) ?? covered[covered.length - 1];
  if (!leg?.route) return null;
  return { route: leg.route, at: leg.real[0] + Math.max(0, Math.min(leg.end - leg.start, m - leg.start)) };
}

/** The point of the real track at a position of the path, or null if no route covers it. */
export function trackPoint(path: TripPath, m: number): TrackPoint | null {
  const place = onRoute(path, m);
  return place && routePoint(place.route, place.at);
}

/** A place of the real tracks of a route. */
export function routePoint({ real }: Route, at: number): TrackPoint {
  const [lon, lat] = pointAt(real, at);
  const i = Math.min(indexBelow(real.m, at), real.coords.length - 2);
  const dx = (real.coords[i + 1][0] - real.coords[i][0]) * Math.cos((lat * Math.PI) / 180);
  const dy = real.coords[i + 1][1] - real.coords[i][1];
  return {
    lon,
    lat,
    bearing: ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360,
    tunnel: real.tunnels.some(([from, to]) => from <= at && at <= to),
  };
}

export function isInModel(path: TripPath, m: number): boolean {
  return path.inside.some(([from, to]) => from <= m && m <= to);
}

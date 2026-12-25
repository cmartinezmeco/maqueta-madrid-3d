/**
 * The cars of a train along the real track, so that it bends with the curves
 * and goes in and out of the model car by car. Lengths are in metres on the
 * ground; from far away the trains are drawn larger than they are.
 */
import type { LngLat } from "./camera.js";
import { isInModel, onRoute, routePoint, type Route, type TripPath } from "./placement.js";

const METRES_PER_DEGREE = 111_320;

export interface Car {
  /** Middle of the car. */
  at: LngLat;
  /** Unit vector of its direction of travel: east and north. */
  heading: [number, number];
  length: number;
  tunnel: boolean;
  first: boolean;
  last: boolean;
}

/** A point of the ground, `forward` and `left` metres from the middle of a car. */
export function onCar({ at: [lon, lat], heading: [east, north] }: Car, forward: number, left: number): LngLat {
  const kx = METRES_PER_DEGREE * Math.cos((lat * Math.PI) / 180);
  return [lon + (forward * east - left * north) / kx, lat + (forward * north + left * east) / METRES_PER_DEGREE];
}

/** A place of the tracks of a route; beyond their ends they go on straight, for the cars that stick out at a terminus. */
function along(route: Route, m: number): { point: LngLat; tunnel: boolean } {
  const inside = Math.max(0, Math.min(route.real.m[route.real.m.length - 1], m));
  const track = routePoint(route, inside);
  const turn = (track.bearing * Math.PI) / 180;
  const car = { at: [track.lon, track.lat] as LngLat, heading: [Math.sin(turn), Math.cos(turn)] as [number, number] };
  return { point: m === inside ? car.at : onCar(car as Car, m - inside, 0), tunnel: track.tunnel };
}

/**
 * The cars of a train whose middle is at `m`, first to last, leaving out the
 * ones off the model. They all follow the route where its middle is: a trip can
 * change routes at a station, and those may stop at different platforms.
 */
export function trainCars(path: TripPath, m: number, count: number, carLength: number, gap: number): Car[] {
  const place = onRoute(path, m);
  if (!place) return [];
  const cars: Car[] = [];
  const total = count * carLength + (count - 1) * gap;
  const end = path.stopM[path.stopM.length - 1];
  for (let i = 0; i < count; i++) {
    const ahead = total / 2 - i * (carLength + gap);
    const middle = ahead - carLength / 2;
    if (!isInModel(path, Math.max(0, Math.min(end, m + middle)))) continue;
    const a = along(place.route, place.at + ahead - carLength);
    const b = along(place.route, place.at + ahead);
    const kx = METRES_PER_DEGREE * Math.cos((a.point[1] * Math.PI) / 180);
    const east = (b.point[0] - a.point[0]) * kx;
    const north = (b.point[1] - a.point[1]) * METRES_PER_DEGREE;
    const length = Math.hypot(east, north);
    if (length === 0) continue;
    cars.push({
      at: [(a.point[0] + b.point[0]) / 2, (a.point[1] + b.point[1]) / 2],
      heading: [east / length, north / length],
      length, // on a curve the straight line between its ends is a little shorter
      tunnel: along(place.route, place.at + middle).tunnel,
      first: i === 0,
      last: i === count - 1,
    });
  }
  return cars;
}

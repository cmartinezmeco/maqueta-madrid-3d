/** What to do with the trains that are drawn over each other, which from far away are many. */

/** East and north, in metres. */
type Point = [number, number];

/** The trains in an order that does not depend on the one they arrive in. */
export const inOrder = <T extends { id: string }>(trains: readonly T[]): T[] =>
  [...trains].sort((a, b) => (a.id < b.id ? -1 : 1));

/**
 * Which train goes over which: 0 for the ones on the model, and one more for
 * each train below. `trains` are the middles of the cars of each one, always in
 * the same order (`inOrder`), so that two trains that stay together never swap places.
 */
export function stack(trains: Point[][], reach: number): number[] {
  const levels: number[] = [];
  trains.forEach((cars, i) => {
    const below = levels.filter((_, j) => cars.some((car) => trains[j].some((other) => Math.hypot(car[0] - other[0], car[1] - other[1]) < reach)));
    levels[i] = below.length === 0 ? 0 : Math.max(...below) + 1;
  });
  return levels;
}

/** A point moved to the right of the direction of travel (a unit vector). */
export const toTheRight = ([east, north]: Point, heading: Point, metres: number): Point => [
  east + heading[1] * metres,
  north - heading[0] * metres,
];

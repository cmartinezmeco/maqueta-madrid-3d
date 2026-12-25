/** Which trains are under the finger or the cursor (RF-20 to RF-22). Everything in pixels of the screen. */

export type ScreenPoint = [x: number, y: number];

export interface OnScreen {
  id: string;
  /** The middles of its cars, first to last. */
  cars: ScreenPoint[];
}

/** A fingertip covers about 44 px; the cursor is precise. */
export const FINGER_PX = 22;
export const CURSOR_PX = 8;
/** Trains this much further than the nearest one are not what was meant. */
const CLEARLY_FURTHER_PX = 12;

function toSegment([x, y]: ScreenPoint, [ax, ay]: ScreenPoint, [bx, by]: ScreenPoint): number {
  const [dx, dy] = [bx - ax, by - ay];
  const length = dx * dx + dy * dy;
  const share = length > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length)) : 0;
  return Math.hypot(x - ax - share * dx, y - ay - share * dy);
}

const distanceTo = (point: ScreenPoint, { cars }: OnScreen): number =>
  Math.min(...cars.map((car, i) => toSegment(point, car, cars[i + 1] ?? car)));

/** Whether two trains are still where one finger can touch both. */
export const areTogether = (a: OnScreen, b: OnScreen): boolean => a.cars.some((car) => distanceTo(car, b) <= 2 * FINGER_PX);

/** The trains within reach of a point, nearest first. */
export function trainsUnder(point: ScreenPoint, trains: OnScreen[], reach: number): string[] {
  const near = trains
    .map((train) => ({ id: train.id, px: distanceTo(point, train) }))
    .filter(({ px }) => px <= reach)
    .sort((a, b) => a.px - b.px || (a.id < b.id ? -1 : 1));
  return near.filter(({ px }) => px <= near[0].px + CLEARLY_FURTHER_PX).map(({ id }) => id);
}

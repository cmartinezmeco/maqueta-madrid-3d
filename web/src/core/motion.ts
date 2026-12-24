/**
 * How a train moves between the positions Renfe sends (RF-11, RF-12). A motion
 * tells where the train is at any later moment, so the view only has to ask
 * for the position of each frame. Positions are metres along the path of the
 * trip (see placement.ts) and times are Unix seconds of the server.
 */

/** Longest time a train takes to reach a new position. */
export const MAX_GLIDE_S = 60;
/**
 * Top speed of a train on its way to a new position (120 km/h), unless that
 * would take longer than MAX_GLIDE_S. Renfe moves trains on to the next station
 * before they get there, and without it 18 % of the moves went over 216 km/h.
 */
export const TOP_SPEED_M_S = 120 / 3.6;
/**
 * How long a train waits when Renfe puts it behind where it is drawn. Renfe
 * often goes back to the last station for a while: 75 % of the times it is
 * over in 60 s and 95 % in 3 min (09/11/2026).
 */
export const MAX_HOLD_S = 180;
/** Going back less than this is noise, not a train that has to wait. */
export const BACK_TOLERANCE_M = 30;
export const FADE_S = 1;

/** Position along the path at each moment of the schedule, in order. */
export type Timetable = [time: number, m: number][];

export type Motion =
  /** Moves evenly from one point to another, and stays there. */
  | { kind: "glide"; from: number; to: number; start: number; end: number }
  /** Waits for the real position to catch up; if it does not, fades over to it. */
  | { kind: "hold"; at: number; real: number; start: number }
  /** Follows the timetable, after a first stretch that joins it smoothly (estimated trains). */
  | { kind: "timetable"; from: number; start: number; timetable: Timetable };

export const rest = (m: number, now: number): Motion => ({ kind: "glide", from: m, to: m, start: now, end: now });

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/** Where the timetable puts the train. It stands still at stations and at both ends. */
export function timetableAt(timetable: Timetable, t: number): number {
  let previous = timetable[0];
  for (const point of timetable) {
    if (t < point[0]) {
      const span = point[0] - previous[0];
      return span > 0 ? previous[1] + (point[1] - previous[1]) * clamp01((t - previous[0]) / span) : previous[1];
    }
    previous = point;
  }
  return previous[1];
}

/** The moment a held train gives up and changes place, halfway through its fade. */
const jumpTime = (motion: Motion): number =>
  motion.kind === "hold" ? motion.start + MAX_HOLD_S + FADE_S / 2 : Infinity;

export function positionAt(motion: Motion, t: number): number {
  switch (motion.kind) {
    case "glide": {
      const span = motion.end - motion.start;
      const share = span > 0 ? clamp01((t - motion.start) / span) : 1;
      return motion.from + (motion.to - motion.from) * share;
    }
    case "hold":
      return t < jumpTime(motion) ? motion.at : motion.real;
    case "timetable": {
      const ahead = timetableAt(motion.timetable, t) - motion.from;
      return motion.from + Math.max(0, ahead) * clamp01((t - motion.start) / MAX_GLIDE_S);
    }
  }
}

/** 1 except while a held train changes place: it fades out where it was and in where it is. */
export function motionOpacity(motion: Motion, t: number): number {
  return clamp01(Math.abs(t - jumpTime(motion)) / (FADE_S / 2));
}

/** Whether a held train has already changed place. */
export const hasJumped = (motion: Motion, t: number): boolean => t >= jumpTime(motion);

/**
 * The motion towards a new real position, from wherever the train is drawn.
 * `sinceChange` is the time between its last two changes of coordinates, so
 * the train arrives more or less when the next change does, or later if it
 * would have to go too fast.
 */
export function moveTo(motion: Motion, now: number, real: number, sinceChange: number): Motion {
  const drawn = positionAt(motion, now);
  if (real >= drawn - BACK_TOLERANCE_M) {
    const to = Math.max(drawn, real);
    const duration = Math.max(FADE_S, Math.min(MAX_GLIDE_S, Math.max(sinceChange, (to - drawn) / TOP_SPEED_M_S)));
    return { kind: "glide", from: drawn, to, start: now, end: now + duration };
  }
  // Still behind: keep waiting since the first time, or start to wait.
  if (motion.kind === "hold" && now < jumpTime(motion)) return { ...motion, real };
  return { kind: "hold", at: drawn, real, start: now };
}

/** Join the timetable from where the train is drawn, or directly if `atOnce`. */
export function followTimetable(motion: Motion, now: number, timetable: Timetable, atOnce = false): Motion {
  return { kind: "timetable", from: positionAt(motion, now), start: atOnce ? now - MAX_GLIDE_S : now, timetable };
}

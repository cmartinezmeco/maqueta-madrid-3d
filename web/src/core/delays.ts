/**
 * Delay of each Madrid trip, from the decoded trip updates feed. Renfe sends
 * one delay per trip, sometimes a whole day off, and marks the trips it
 * cancels and the stops it skips.
 */
import { isMadrid } from "./madrid.js";

const DAY_S = 86_400;
/**
 * A correct delay in the capture never went past 1.5 h. Beyond this, once the
 * day is corrected, it is an error of Renfe and not a delay: a C8a train of
 * 09/11/2026 carried −43980 s, half a day off.
 */
export const MAX_DELAY_S = 4 * 3600;

export interface TripStatus {
  /** Seconds late, negative when early; null when Renfe gives none that makes sense. */
  delayS: number | null;
  canceled: boolean;
  /** Stops the train will not serve. */
  skipped: string[];
}

export interface TripUpdateEntity {
  tripUpdate?: {
    trip?: { tripId?: string | null; scheduleRelationship?: number | null } | null;
    delay?: number | null;
    stopTimeUpdate?:
      | {
          stopId?: string | null;
          scheduleRelationship?: number | null;
          arrival?: { delay?: number | null } | null;
          departure?: { delay?: number | null } | null;
        }[]
      | null;
  } | null;
}

const TRIP_CANCELED = 3;
const STOP_SKIPPED = 1;

/** The delay within the same day (RF-18), or null if it is still impossible. */
export function correctDelay(delayS: number): number | null {
  const corrected = delayS - DAY_S * Math.round(delayS / DAY_S);
  return Math.abs(corrected) <= MAX_DELAY_S ? corrected : null;
}

/** The decoder fills absent fields with 0; only own properties were really sent. */
const sent = (message: object | null | undefined, field: string): boolean =>
  !!message && Object.prototype.hasOwnProperty.call(message, field);

export function tripStatuses(entities: TripUpdateEntity[]): Map<string, TripStatus> {
  const statuses = new Map<string, TripStatus>();
  for (const { tripUpdate } of entities) {
    const tripId = tripUpdate?.trip?.tripId?.trim();
    if (!tripUpdate || !isMadrid(tripId)) continue;
    const stops = tripUpdate.stopTimeUpdate ?? [];
    const delays = [tripUpdate, ...stops.flatMap((stop) => [stop.arrival, stop.departure])]
      .filter((source) => sent(source, "delay"))
      .map((source) => source!.delay)
      .filter((delay) => delay !== null && delay !== undefined);
    statuses.set(tripId!, {
      delayS: delays.length > 0 ? correctDelay(delays[0]) : null,
      canceled: tripUpdate.trip?.scheduleRelationship === TRIP_CANCELED,
      skipped: stops
        .filter((stop) => stop.scheduleRelationship === STOP_SKIPPED && stop.stopId)
        .map((stop) => stop.stopId!.trim()),
    });
  }
  return statuses;
}

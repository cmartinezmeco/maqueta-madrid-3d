/**
 * Delay of each Madrid trip, from the decoded trip updates feed. In November
 * 2026 Renfe sent one delay per trip, sometimes a whole day off. In December it
 * sends none, only when it expects the train at its next stop, and the delay
 * has to be worked out with the schedule. It also marks the trips it cancels
 * and the stops it skips.
 */
import { isMadrid } from "./madrid.js";
import type { Trip } from "./schedule.js";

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
  /** When Renfe expects the train at its next stop, in Unix seconds. */
  expected?: { stopId: string; at: number };
}

/** 64-bit times come from the decoder as an object. */
interface StopEvent {
  delay?: number | null;
  time?: number | { toNumber(): number } | null;
}

export interface TripUpdateEntity {
  tripUpdate?: {
    trip?: { tripId?: string | null; scheduleRelationship?: number | null } | null;
    delay?: number | null;
    stopTimeUpdate?:
      | {
          stopId?: string | null;
          scheduleRelationship?: number | null;
          arrival?: StopEvent | null;
          departure?: StopEvent | null;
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

type StopUpdates = NonNullable<NonNullable<TripUpdateEntity["tripUpdate"]>["stopTimeUpdate"]>;

function expectedAt(stops: StopUpdates): TripStatus["expected"] {
  for (const { stopId, scheduleRelationship, arrival, departure } of stops) {
    const time = arrival?.time || departure?.time;
    const at = typeof time === "object" ? time?.toNumber() : time;
    if (stopId && at && scheduleRelationship !== STOP_SKIPPED) return { stopId: stopId.trim(), at };
  }
  return undefined;
}

/** The status of a trip with its delay worked out, if Renfe does not give it (RF-20). */
export function withDelay({ expected, ...status }: TripStatus, trip: Trip, baseUtc: number): TripStatus {
  if (status.delayS !== null || !expected) return status;
  const stop = trip.stops.find(([stopId]) => stopId === expected.stopId);
  return stop ? { ...status, delayS: correctDelay(expected.at - baseUtc - stop[1]) } : status;
}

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
    const expected = expectedAt(stops);
    statuses.set(tripId!, {
      delayS: delays.length > 0 ? correctDelay(delays[0]) : null,
      canceled: tripUpdate.trip?.scheduleRelationship === TRIP_CANCELED,
      skipped: stops
        .filter((stop) => stop.scheduleRelationship === STOP_SKIPPED && stop.stopId)
        .map((stop) => stop.stopId!.trim()),
      ...(expected && { expected }),
    });
  }
  return statuses;
}

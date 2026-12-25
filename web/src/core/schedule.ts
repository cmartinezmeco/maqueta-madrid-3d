/**
 * The compact Madrid schedule built by tools/schedule/build.py: one file per
 * service day, with times in seconds from the start of that day and the start
 * itself in UTC, so nothing here depends on the visitor's time zone or on the
 * clock changes. All instants are Unix seconds.
 */

/** [stop_id, arrival, departure], in seconds from the start of the service day. */
export type StopTime = [stopId: string, arrival: number, departure: number];

export interface Trip {
  id: string;
  line: string;
  shape: string | null;
  /** Stop id of the destination. */
  to: string;
  stops: StopTime[];
}

export interface ScheduleDay {
  date: string;
  /** Start of the service day (noon in Madrid minus 12 h), Unix seconds. */
  baseUtc: number;
  services: string[];
  trips: Trip[];
}

export interface IndexDay {
  date: string;
  services: string[];
  trips: number;
  firstDeparture: number;
  firstStop: string;
  lastArrival: number;
  /**
   * When some train of the day is running: [start, end, first stop], merged.
   * Renfe lists some trains after midnight on the next day (00:04, not 24:04),
   * so a day can start with a short night period and then have a gap.
   */
  periods: [start: number, end: number, stopId: string][];
}

export interface ScheduleIndex {
  v: 1;
  fingerprint: string;
  generatedAt: number;
  days: IndexDay[];
}

export type ServiceStatus =
  /** `since` is the start of the running period. */
  | { inService: true; since: number }
  | { inService: false; next: { at: number; stopId: string } | null };

/**
 * How long before a day's first train its schedule is loaded. Renfe lists the
 * trips up to an hour early, and without their schedule nobody knows that they
 * are still waiting.
 */
export const PRELOAD_S = 90 * 60;

/** Service hours: while some Madrid train is scheduled to run (RF-26, «No hay servicio»). */
export function serviceStatus(index: ScheduleIndex, nowS: number): ServiceStatus {
  const periods = index.days.flatMap((day) => day.periods);
  const running = periods.filter(([start, end]) => start <= nowS && nowS <= end).map(([start]) => start);
  if (running.length > 0) return { inService: true, since: Math.min(...running) };
  const upcoming = periods.filter(([start]) => start > nowS);
  if (upcoming.length === 0) return { inService: false, next: null };
  const [at, , stopId] = upcoming.reduce((a, b) => (b[0] < a[0] ? b : a));
  return { inService: false, next: { at, stopId } };
}

/** Days whose trains may be running now, or start within PRELOAD_S. */
export function daysToLoad(index: ScheduleIndex, nowS: number): string[] {
  return index.days
    .filter((day) => day.firstDeparture - PRELOAD_S <= nowS && nowS <= day.lastArrival)
    .map((day) => day.date);
}

/** Renfe trip ids start with their service id, for example 1015J00001C1 → 1015J. */
export function serviceDayOfTrip(index: ScheduleIndex, tripId: string): IndexDay | null {
  return index.days.find((day) => day.services.some((service) => tripId.startsWith(service))) ?? null;
}

export function findTrip(days: ScheduleDay[], tripId: string): { day: ScheduleDay; trip: Trip } | null {
  for (const day of days) {
    const trip = day.trips.find((candidate) => candidate.id === tripId);
    if (trip) return { day, trip };
  }
  return null;
}

export function stopTimesUtc(day: ScheduleDay, trip: Trip): { stopId: string; arrival: number; departure: number }[] {
  return trip.stops.map(([stopId, arrival, departure]) => ({
    stopId,
    arrival: day.baseUtc + arrival,
    departure: day.baseUtc + departure,
  }));
}

export function scheduledArrival(day: ScheduleDay, trip: Trip): number {
  return day.baseUtc + trip.stops[trip.stops.length - 1][1];
}

/** Scheduled arrival at the destination plus the last known delay (definition in the spec). */
export function expectedArrival(day: ScheduleDay, trip: Trip, delayS: number | null): number {
  return scheduledArrival(day, trip) + (delayS ?? 0);
}

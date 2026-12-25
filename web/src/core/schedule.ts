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
  /** The published day it copies, if the schedule had run out (keepGoing). */
  copyOf?: string;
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

const DAY_S = 86_400;
const MADRID = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Madrid", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
});

/** What the clocks of Madrid show, as if it were UTC. */
function madridClock(nowS: number): number {
  const part = Object.fromEntries(MADRID.formatToParts(nowS * 1000).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second) / 1000;
}

/** Midnight UTC of a date, only to count days. */
const dayNumber = (date: string): number => Date.parse(`${date}T00:00:00Z`) / 1000 / DAY_S;
const dateOf = (day: number): string => new Date(day * DAY_S * 1000).toISOString().slice(0, 10);

/** Noon in Madrid minus 12 h, as in tools/schedule/build.py. */
function serviceStart(date: string): number {
  const noon = dayNumber(date) * DAY_S + DAY_S / 2;
  return noon - (madridClock(noon) - noon) - DAY_S / 2;
}

/** Renfe numbers the services by day: 1085J is one Thursday and 1092J the next. The rest of a trip id does not change. */
const inDays = (id: string, days: number): string => id.replace(/^\d+/, (number) => String(Number(number) + days));

/**
 * The schedule with the days it lacks, if it has run out and there is no newer
 * one: each is the same day of its last week (RNF-12). Trains that Renfe has
 * changed since then find no trip, and the daily check counts them.
 */
export function keepGoing(index: ScheduleIndex, nowS: number): ScheduleIndex {
  const last = Math.max(...index.days.map((day) => dayNumber(day.date)));
  const tomorrow = Math.floor(madridClock(nowS) / DAY_S) + 1;
  const added: IndexDay[] = [];
  // Yesterday's trains may still be running.
  for (let day = Math.max(last + 1, tomorrow - 2); day <= tomorrow; day++) {
    const source = index.days.filter((one) => (day - dayNumber(one.date)) % 7 === 0).pop();
    if (!source) continue;
    const later = serviceStart(dateOf(day)) - serviceStart(source.date);
    added.push({
      ...source,
      date: dateOf(day),
      copyOf: source.date,
      services: source.services.map((id) => inDays(id, day - dayNumber(source.date))),
      firstDeparture: source.firstDeparture + later,
      lastArrival: source.lastArrival + later,
      periods: source.periods.map(([start, end, stopId]) => [start + later, end + later, stopId]),
    });
  }
  return added.length === 0 ? index : { ...index, days: [...index.days, ...added] };
}

/** The trips of a published day as those of another date. */
export function copyDay(source: ScheduleDay, date: string): ScheduleDay {
  const days = dayNumber(date) - dayNumber(source.date);
  return {
    ...source,
    date,
    baseUtc: serviceStart(date),
    services: source.services.map((id) => inDays(id, days)),
    trips: source.trips.map((trip) => ({ ...trip, id: inDays(trip.id, days) })),
  };
}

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

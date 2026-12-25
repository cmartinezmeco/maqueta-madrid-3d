/**
 * The state of the visit: the trains, how fresh the data are and whether the
 * trains stand still, from one answer of the server to the next. Pure: each
 * event gives a new state. `deviceMs` is always the device's clock.
 *
 * The trains stand still under the notices of late or missing data (RF-26)
 * and while the page is in the background. Once there is something newer to
 * show, those that are elsewhere by then appear in their place with a fade,
 * without running along the way (RF-28, RF-38).
 */
import { serverSeconds, updateClock, type Clock } from "./clock.js";
import { FADE_S } from "./motion.js";
import type { Reading } from "./reading.js";
import type { ServiceStatus } from "./schedule.js";
import { LATE_S, lookForAge, noticeFor, trainsLook, type Needed, type Notice, type TrainsLook } from "./status.js";
import { allOutside, applySnapshot, EMPTY_FLEET, lostCount, showAgain, type Context, type Fleet, type TripBook } from "./tracking.js";

/** Requests in a row that do not reach the server before saying there is no connection. */
export const OFFLINE_AFTER = 2;
/** Answers in a row without the same thing, the tracks or the schedule, before saying that it does not load. */
export const NOT_LOADED_AFTER = 2;
/** With a longer hole in the positions, nobody knows whether a train went through the model. */
const KNOWN_GAP_S = 60;

export interface Live {
  clock: Clock | null;
  fleet: Fleet;
  /** Time of the newest positions received, applied to the trains or not. */
  feedTs: number | null;
  /** Requests in a row that got no answer, and that got no usable one. */
  unreachable: number;
  failed: number;
  /** Answers in a row that could not be used because the same thing had not loaded, and what it was. */
  unplaced: number;
  missing: Needed | null;
  /** Since when all the trains that run are out of the model. */
  outsideSince: number | null;
  /** Server time from which the trains no longer move; null while they do. */
  stillAt: number | null;
  /** From the moment the page goes to the background until the next answer. */
  away: boolean;
}

export const NEW_VISIT: Live = {
  clock: null, fleet: EMPTY_FLEET, feedTs: null, unreachable: 0, failed: 0, unplaced: 0, missing: null, outsideSince: null, stillAt: null, away: false,
};

export interface Timetables {
  book: TripBook;
  serviceAt: (now: number) => ServiceStatus;
}

export interface Status {
  notice: Notice | null;
  look: TrainsLook;
}

export function statusOf(live: Live, tables: Timetables | null, deviceMs: number): Status {
  const now = live.clock ? serverSeconds(live.clock, deviceMs) : 0;
  const age = live.feedTs === null ? null : now - live.feedTs;
  // Just back from the background everything is old until the first answer. That
  // deserves no notice yet, but the trains cannot pass for current ones.
  if (live.away) return { notice: null, look: lookForAge(age) };
  const outside = live.outsideSince === null ? null : allOutside(live.fleet, now);
  const notice = noticeFor({
    now,
    offline: live.unreachable >= OFFLINE_AFTER,
    feedTs: live.feedTs,
    feedMissing: live.failed >= OFFLINE_AFTER || (live.clock !== null && live.feedTs === null),
    service: tables?.serviceAt(now) ?? null,
    missing: !tables && live.unplaced >= NOT_LOADED_AFTER ? live.missing : null,
    gap: live.fleet.gap,
    outside: outside === null ? null : { since: live.outsideSince!, count: outside },
    lostTrains: lostCount(live.fleet, now),
  });
  return { notice, look: trainsLook(notice, age) };
}

/** Stop the trains if the notice asks for it. They get a second to finish any fade. */
function settle(live: Live, tables: Timetables | null, deviceMs: number): Live {
  if (live.stillAt !== null || !live.clock || statusOf(live, tables, deviceMs).look === "moving") return live;
  return { ...live, stillAt: serverSeconds(live.clock, deviceMs) + FADE_S };
}

/** Whether the trains start from still, and need the positions before the next ones to be already moving (RF-40). */
export const needsPast = (live: Live): boolean =>
  live.fleet.ts === null || live.away || live.failed >= OFFLINE_AFTER;

/**
 * `past` are the readings before this one, oldest first: the trains go through
 * them as if the page had been open. `appliedAtMs` is now, if the answer had to
 * wait for something else since it came. `missing` is what there is not, if there are no timetables.
 */
export function onReading(
  live: Live,
  reading: Reading,
  times: { sentAtMs: number; receivedAtMs: number; appliedAtMs?: number },
  tables: Timetables | null,
  past: Reading[] = [],
  missing: Needed = "schedule",
): Live {
  const deviceMs = times.appliedAtMs ?? times.receivedAtMs;
  const clock = updateClock(live.clock, reading.serverTimeMs, times.sentAtMs, times.receivedAtMs);
  const now = serverSeconds(clock, deviceMs);
  const feedTs = Math.max(live.feedTs ?? 0, reading.positions?.ts ?? 0) || null;
  // The tracks first and then the schedule are a failure of each, not two of the schedule.
  const unplaced = tables ? 0 : live.missing === missing ? live.unplaced + 1 : 1;
  const next: Live = { ...live, clock, feedTs, unreachable: 0, failed: 0, unplaced, missing: tables ? null : missing, away: false };
  // Without the schedule no train can be placed: the reading is not used up.
  if (!tables || !reading.positions) return settle(next, tables, deviceMs);

  const { ts, vehicles } = reading.positions;
  const fresh = now - ts <= LATE_S;
  const wasStill = live.stillAt !== null;
  const wasHidden = statusOf(live, tables, deviceMs).look === "hidden";
  // Late data that keep coming do not move the trains that already stand still in grey.
  if (wasStill && !fresh && !live.away && !wasHidden) return next;

  let resume: Context["resume"] = !wasStill ? undefined : live.away ? "background" : "cut";
  let outsideSince = live.outsideSince;
  let knownUntil = live.fleet.ts;
  const apply = (fleet: Fleet, one: Reading): Fleet => {
    if (!one.positions) return fleet;
    const at = one.serverTimeMs / 1000;
    const inService = tables.serviceAt(at).inService;
    // Without their own delays, the ones of now are the best that is known.
    const { trips, tripsTs } = one.trips ? one : reading;
    const snapshot = { ...one.positions, trips, tripsTs };
    const next = applySnapshot(fleet, snapshot, { now: at, book: tables.book, inService, resume });
    if (next !== fleet) {
      resume = undefined; // only the first one goes over the cut
      if (knownUntil !== null && one.positions.ts - knownUntil > KNOWN_GAP_S) outsideSince = null;
      knownUntil = one.positions.ts;
    }
    if (!next.gap) outsideSince = allOutside(next, at) === null ? null : (outsideSince ?? at);
    return next;
  };
  // With late data the trains stand still at once: they go straight to their last position.
  const earlier = fresh ? past.filter((one) => one.positions && one.positions.ts < ts) : [];
  const before = earlier.reduce(apply, live.fleet);
  const fleet = apply(before, { ...reading, serverTimeMs: now * 1000 });
  const starts = live.fleet.ts === null;
  return settle(
    wasStill || starts
      ? { ...next, outsideSince, fleet: showAgain(live.fleet, wasHidden || starts ? null : live.stillAt, fleet, now), stillAt: null }
      : { ...next, outsideSince, fleet },
    tables,
    deviceMs,
  );
}

/** A request failed: without reaching the server, or with an answer of no use. */
export function onFailure(live: Live, reason: "unreachable" | "unusable", tables: Timetables | null, deviceMs: number): Live {
  const unreachable = reason === "unreachable" ? live.unreachable + 1 : 0;
  // Back from the background, one failure is not enough to say anything yet.
  const failed = live.failed + 1;
  return settle({ ...live, unreachable, failed, away: live.away && failed < OFFLINE_AFTER }, tables, deviceMs);
}

/** The device says it has no network. Only an answer proves that it is back. */
export const onOffline = (live: Live, tables: Timetables | null, deviceMs: number): Live =>
  settle({ ...live, unreachable: OFFLINE_AFTER, failed: OFFLINE_AFTER, away: false }, tables, deviceMs);

/** Time goes by without news: the data get old. */
export const onTick = settle;

/** The page is no longer in sight. */
export const onHide = (live: Live, deviceMs: number): Live =>
  live.clock ? { ...live, away: true, stillAt: live.stillAt ?? serverSeconds(live.clock, deviceMs) } : live;

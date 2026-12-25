/**
 * The Madrid trains from one snapshot to the next: which are real, which are
 * estimated, which have arrived and which we have stopped following (RF-13 to
 * RF-17, RF-27, RF-28 and RF-38). Every snapshot gives a new fleet, and a
 * fleet tells how each train is drawn at any later moment, so nothing has to
 * run between snapshots. To freeze the trains (old data, no connection), keep
 * asking for the same moment.
 *
 * `now` is always the server's time and `ts` the feed's, in Unix seconds.
 */
import { withDelay, type TripStatus } from "./delays.js";
import type { Vehicle } from "./madrid.js";
import {
  FADE_S,
  followTimetable,
  hasJumped,
  motionOpacity,
  moveTo,
  positionAt,
  rest,
  type Motion,
  type Timetable,
} from "./motion.js";
import { isInModel, placeVehicle, trackPoint, type PathBuilder, type TrackPoint, type TripPath } from "./placement.js";
import type { ScheduleDay } from "./schedule.js";

/** Snapshots in a row without a train before it becomes estimated. */
export const MISSED_SNAPSHOTS = 3;
export const SNAPSHOT_EVERY_S = 20;
export const MAX_ESTIMATED_S = 10 * 60;
/** How long the trains stay when a snapshot comes without any Madrid train. */
export const MAX_MADRID_GAP_S = 3 * 60;
/** Coordinates unchanged for longer than this are doubtful, except at a station. */
export const DOUBTFUL_S = 3 * 60;
/** Older than this, the trains on screen are no longer drawn: start again. */
export const FORGET_S = 10 * 60;
/** How long a train we stopped following is counted (RF-26, the last notice). */
export const LOST_COUNT_S = 5 * 60;

/** What the schedule and the tracks say about a trip. */
export interface TripInfo {
  path: TripPath;
  baseUtc: number;
}

/** Finds the trips of the loaded days and builds each path once. */
export class TripBook {
  private readonly trips = new Map<string, { day: ScheduleDay; index: number }>();
  private readonly known = new Map<string, TripInfo>();

  constructor(
    days: ScheduleDay[],
    private readonly paths: PathBuilder,
  ) {
    for (const day of days) {
      day.trips.forEach((trip, index) => {
        if (!this.trips.has(trip.id)) this.trips.set(trip.id, { day, index });
      });
    }
  }

  /** Null for a train that is not in the schedule: it is not drawn (RF-19). */
  get(tripId: string): TripInfo | null {
    const found = this.trips.get(tripId);
    if (!found) return null;
    let info = this.known.get(tripId);
    if (!info) {
      info = { path: this.paths.build(found.day.trips[found.index]), baseUtc: found.day.baseUtc };
      this.known.set(tripId, info);
    }
    return info;
  }
}

export interface Train {
  id: string;
  info: TripInfo;
  /** When it became estimated; null while it is real. */
  estimatedSince: number | null;
  motion: Motion;
  /** The motion before this one, for the fades that were under way. */
  before: { motion: Motion; until: number } | null;
  /** When it appeared, or was put directly in a new place. */
  shownAt: number;
  /** Last usable position of Renfe, as sent and along the path. */
  position: { lon: number; lat: number };
  realM: number;
  atStation: boolean;
  /** Feed time of its last change of coordinates and of the last snapshot with the train. */
  changedAt: number;
  seenAt: number;
  missed: number;
  /** Feed time since when its positions are impossible, while they are. */
  impossibleSince: number | null;
  /** After a cut: the next time we know where it is, it goes there at once. */
  relocate: boolean;
  /** Last known status of the trip, and the time of the trips feed that gave its last delay. */
  trip: TripStatus;
  delayAt: number | null;
  /** Set when it is already known how it ends. */
  end: { at: number; reason: "arrived" | "canceled" | "lost" | "off_tracks" } | null;
}

export interface Fleet {
  /** Feed time of the last snapshot applied. */
  ts: number | null;
  trains: Map<string, Train>;
  /** Since when the snapshots come without any Madrid train, and when the trains go. */
  gap: { since: number; endsAt: number } | null;
  /** When each of the trains we stopped following went, only those that were in the model. */
  lost: number[];
}

export const EMPTY_FLEET: Fleet = { ts: null, trains: new Map(), gap: null, lost: [] };

export interface Snapshot {
  ts: number;
  vehicles: Vehicle[];
  /** Null when the trips feed could not be read: the last known delays stay. */
  trips: Map<string, TripStatus> | null;
  /** Feed time of the trips; if it is missing, the one of the positions. */
  tripsTs?: number;
}

export interface Context {
  now: number;
  book: TripBook;
  /** Whether some train should be running now (schedule.ts, serviceStatus). */
  inService: boolean;
  /**
   * Set when fresh data arrives after a cut (RF-28) or on coming back from
   * the background (RF-38): the trains go straight to their place.
   */
  resume?: "cut" | "background";
}

const UNKNOWN_TRIP: TripStatus = { delayS: null, canceled: false, skipped: [] };

/** The last stop the train will serve, leaving out the ones Renfe skips; 0 if it skips them all. */
export function lastStop(train: Train): number {
  const { stops } = train.info.path.trip;
  let last = stops.length - 1;
  while (last > 0 && train.trip.skipped.includes(stops[last][0])) last--;
  return last;
}

/** The trip's timetable with its last known delay, up to the last stop it serves. */
function timetableOf(train: Train): Timetable {
  const { path, baseUtc } = train.info;
  const start = baseUtc + (train.trip.delayS ?? 0);
  return path.trip.stops
    .slice(0, lastStop(train) + 1)
    .flatMap(([, arrival, departure], i): Timetable => [
      [start + arrival, path.stopM[i]],
      [start + departure, path.stopM[i]],
    ]);
}

/** Scheduled arrival at the last stop it serves, plus the last known delay. */
export function expectedArrivalOf(train: Train): number {
  const { path, baseUtc } = train.info;
  return baseUtc + path.trip.stops[lastStop(train)][1] + (train.trip.delayS ?? 0);
}

const setMotion = (train: Train, motion: Motion, now: number) => {
  train.before = { motion: train.motion, until: now };
  train.motion = motion;
};

/** Where it is drawn along the path of its trip, in metres. */
export const drawnAt = (train: Train, t: number): number =>
  positionAt(train.before && t < train.before.until ? train.before.motion : train.motion, t);

/** Put the train where it belongs at once, fading in if it was drawn elsewhere (RF-28, RF-38). */
function placeDirectly(train: Train, m: number, now: number) {
  if (Math.abs(drawnAt(train, now) - m) > 1) train.shownAt = now;
  train.motion = rest(m, now);
  train.before = null;
  train.relocate = false;
}

/** Take the new status of a trip, keeping the last known delay. True if anything changed. */
function updateTrip(train: Train, status: TripStatus, ts: number): boolean {
  const old = train.trip;
  train.trip = { ...status, delayS: status.delayS ?? old.delayS };
  if (status.delayS !== null) train.delayAt = ts;
  return (
    train.trip.delayS !== old.delayS ||
    status.canceled !== old.canceled ||
    status.skipped.join() !== old.skipped.join()
  );
}

/**
 * Move an absent train along its timetable, and settle how it will end: at its
 * expected arrival, or after 10 min estimated. Renfe never places the trips it
 * has cancelled, so one that disappears that way is not going any further, nor
 * is one that skips all its stops.
 */
function estimate(train: Train, now: number, since: number, atOnce: boolean) {
  train.estimatedSince = since;
  setMotion(train, followTimetable(train.motion, now, timetableOf(train), atOnce), now);
  if (atOnce) {
    train.before = null;
    train.shownAt = now;
    train.relocate = false;
  }
  settleEnd(train, now, atOnce);
}

/** How an estimated train will end, with what is known now. */
function settleEnd(train: Train, now: number, atOnce = false) {
  if (train.trip.canceled || lastStop(train) === 0) {
    train.end = { at: now, reason: "canceled" };
    return;
  }
  const arrival = expectedArrivalOf(train);
  const limit = train.estimatedSince! + MAX_ESTIMATED_S;
  // If it had already arrived when we noticed, it fades out now.
  train.end = arrival <= limit ? { at: atOnce ? arrival : Math.max(now, arrival), reason: "arrived" } : { at: limit, reason: "lost" };
}

/**
 * Whether a train is still at its first station (RF-19). Renfe lists the trips
 * up to an hour early, and some never leave: it adds delay to them until it
 * takes them off. IN_TRANSIT_TO the first station is that it has already left.
 */
const hasNotLeft = (info: TripInfo, vehicle: Vehicle): boolean =>
  vehicle.stopId === info.path.trip.stops[0][0] && vehicle.status !== "IN_TRANSIT_TO";

/** Whether the train went away unfollowed inside the model, the only ones a visitor misses. */
const wentMissing = (fleet: Fleet, train: Train, now: number): boolean =>
  train.end?.reason === "lost" &&
  train.end.at <= Math.min(now, fleet.gap?.endsAt ?? Infinity) && isInModel(train.info.path, drawnAt(train, train.end.at));

/** Apply a snapshot of the positions feed. Older or repeated ones change nothing. */
export function applySnapshot(previous: Fleet, snapshot: Snapshot, context: Context): Fleet {
  const { ts, trips, tripsTs = ts } = snapshot;
  const { now, book, inService } = context;
  if (previous.ts !== null && ts <= previous.ts) return previous;
  // The ones that had just left stay, even if Renfe puts them back at the station for a while.
  // Past the second one it is Renfe that starts the trip again, often once it has ended: they count as absent.
  const vehicles = snapshot.vehicles.filter((vehicle) => {
    const info = book.get(vehicle.tripId);
    if (!info || !hasNotLeft(info, vehicle)) return true;
    const train = previous.trains.get(vehicle.tripId);
    return train !== undefined && train.realM < info.path.stopM[1];
  });

  const pause = previous.ts === null ? 0 : ts - previous.ts;
  const resume = context.resume ?? (pause > MAX_MADRID_GAP_S ? "cut" : undefined);
  // The gap was too long and the trains have gone (or are fading out, while it goes on).
  const gone = previous.gap !== null && now >= previous.gap.endsAt + (vehicles.length === 0 ? FADE_S : 0);
  const fresh = pause > FORGET_S || gone;
  const lost = previous.lost.filter((at) => at > now - LOST_COUNT_S);
  const trains = new Map<string, Train>();
  for (const [id, train] of previous.trains) {
    if (!fresh && (!train.end || now < train.end.at + FADE_S)) {
      trains.set(id, { ...train, relocate: train.relocate || resume !== undefined });
    } else if (wentMissing(previous, train, now)) lost.push(train.end!.at);
  }

  if (vehicles.length === 0) {
    // Between trains Renfe sometimes sends nothing for Madrid for 10–33 s (RF-27).
    const since = previous.gap?.since ?? now;
    const endsAt = previous.gap?.endsAt ?? (inService ? now + MAX_MADRID_GAP_S : now);
    return { ts, trains, gap: { since, endsAt }, lost };
  }

  const statusOf = (id: string, info: TripInfo): TripStatus | undefined => {
    const status = trips?.get(id);
    return status && withDelay(status, info.path.trip, info.baseUtc);
  };
  const present = new Set<string>();
  for (const vehicle of vehicles) {
    const { tripId } = vehicle;
    const info = book.get(tripId);
    if (!info) continue;
    present.add(tripId);
    const placed = placeVehicle(info.path, vehicle);
    const status = statusOf(tripId, info);
    const train = trains.get(tripId);
    // No route covers it and it would stand still inside the model: do not draw it (RF-19).
    const offTracks = placed.ok && !placed.covered && isInModel(info.path, placed.m);

    if (!train || train.end?.reason === "off_tracks" || (train.end && now >= train.end.at)) {
      if (!placed.ok || offTracks) continue;
      if (train && wentMissing(previous, train, now)) lost.push(train.end!.at);
      trains.set(tripId, {
        id: tripId,
        info,
        estimatedSince: null,
        motion: rest(placed.m, now),
        before: null,
        shownAt: now,
        position: vehicle.position!,
        realM: placed.m,
        atStation: vehicle.status === "STOPPED_AT",
        changedAt: ts,
        seenAt: ts,
        missed: 0,
        impossibleSince: null,
        relocate: false,
        trip: status ?? UNKNOWN_TRIP,
        delayAt: status && status.delayS !== null ? tripsTs : null,
        end: null,
      });
      continue;
    }

    train.seenAt = ts;
    train.missed = 0;
    if (status) updateTrip(train, status, tripsTs);
    if (!placed.ok) {
      // An impossible position is ignored: the train goes on as it was. If it
      // was estimated it stays so, but it is in the feed: it is not being lost.
      train.impossibleSince ??= ts;
      if (train.estimatedSince !== null) {
        train.estimatedSince = now;
        settleEnd(train, now);
      }
      continue;
    }
    train.impossibleSince = null;
    if (offTracks) {
      train.end = { at: now, reason: "off_tracks" };
      continue;
    }
    const changed = vehicle.position!.lon !== train.position.lon || vehicle.position!.lat !== train.position.lat;
    const sinceChange = ts - train.changedAt;
    const back = train.estimatedSince !== null;
    train.atStation = vehicle.status === "STOPPED_AT";
    train.estimatedSince = null;
    train.end = null;
    if (changed) {
      train.position = vehicle.position!;
      train.changedAt = ts;
    }
    train.realM = placed.m;
    if (train.relocate) placeDirectly(train, placed.m, now);
    else if (changed || back) setMotion(train, moveTo(train.motion, now, placed.m, sinceChange), now);
  }

  for (const train of trains.values()) {
    if (present.has(train.id) || (train.end && now >= train.end.at)) continue;
    const status = statusOf(train.id, train.info);
    const changed = status ? updateTrip(train, status, tripsTs) : false;
    // In the background nobody counted the snapshots without the train.
    train.missed =
      resume === "background"
        ? Math.max(train.missed + 1, Math.floor((ts - train.seenAt) / SNAPSHOT_EVERY_S))
        : train.missed + 1;
    if (train.missed < MISSED_SNAPSHOTS) continue;
    if (train.estimatedSince !== null) {
      if (changed || train.relocate) estimate(train, now, train.estimatedSince, train.relocate);
    } else {
      const since = resume === "background" ? train.seenAt + MISSED_SNAPSHOTS * SNAPSHOT_EVERY_S : now;
      estimate(train, now, since, train.relocate);
    }
  }
  return { ts, trains, gap: null, lost };
}

/**
 * The trains after standing still since `stillAt` (null if they were not even
 * drawn): the ones that are now somewhere else, or were not in sight, appear
 * where they are with a fade instead of jumping there (RF-17, RF-28).
 */
export function showAgain(before: Fleet, stillAt: number | null, after: Fleet, now: number): Fleet {
  const trains = new Map<string, Train>();
  for (const [id, train] of after.trains) {
    const old = stillAt === null ? undefined : before.trains.get(id);
    const inPlace = old && drawTrain(before, old, stillAt!) && Math.abs(drawnAt(old, stillAt!) - drawnAt(train, now)) <= 1;
    trains.set(id, inPlace ? train : { ...train, shownAt: now });
  }
  return { ...after, trains };
}

export interface DrawnTrain extends TrackPoint {
  id: string;
  /** Where it is along the path of its trip. */
  path: TripPath;
  m: number;
  line: string;
  estimated: boolean;
  /** 0 to 1: every train that appears, leaves or changes place does it with a fade of about 1 s (RF-17). */
  opacity: number;
}

const EDGE_SAMPLES = 8;

/** Share of a second, just past or about to come, that the train spends inside the model. */
function shareInside(train: Train, from: number, to: number): number {
  const inside = (t: number) => isInModel(train.info.path, drawnAt(train, t));
  if (inside(from) && inside(to)) return 1;
  let count = 0;
  for (let i = 0; i < EDGE_SAMPLES; i++) if (inside(from + ((i + 0.5) / EDGE_SAMPLES) * (to - from))) count++;
  return count / EDGE_SAMPLES;
}

/** Fades out for a second from `at` on. */
const fadeOut = (at: number, t: number) => Math.max(0, Math.min(1, 1 - (t - at) / FADE_S));

/** How a train is drawn at a moment, or null if it is not in sight. */
export function drawTrain(fleet: Fleet, train: Train, t: number): DrawnTrain | null {
  const m = drawnAt(train, t);
  const { path } = train.info;
  if (t < train.shownAt || !isInModel(path, m)) return null;
  const opacity = Math.min(
    1,
    (t - train.shownAt) / FADE_S,
    train.end ? fadeOut(train.end.at, t) : 1,
    fleet.gap ? fadeOut(fleet.gap.endsAt, t) : 1,
    motionOpacity(train.motion, t),
    // A change of place that was under way when the last position came.
    train.before && hasJumped(train.before.motion, train.before.until) ? motionOpacity(train.before.motion, t) : 1,
    // Fading in just after the edge and out just before it, it is never drawn off the table.
    shareInside(train, t - FADE_S, t),
    shareInside(train, t, t + FADE_S),
  );
  const point = opacity > 0 ? trackPoint(path, m) : null;
  return point && { id: train.id, path, m, line: path.trip.line, estimated: train.estimatedSince !== null, opacity, ...point };
}

export function drawFleet(fleet: Fleet, t: number): DrawnTrain[] {
  return [...fleet.trains.values()].map((train) => drawTrain(fleet, train, t)).filter((drawn) => drawn !== null);
}

/** How many trains run if none of them is in the model; null if some is, or if none runs. */
export function allOutside(fleet: Fleet, now: number): number | null {
  const trains = [...fleet.trains.values()].filter((train) => !train.end || train.end.at > now);
  if (trains.some((train) => isInModel(train.info.path, drawnAt(train, now)))) return null;
  return trains.filter((train) => train.estimatedSince === null).length || null;
}

/** Trains we stopped following inside the model in the last 5 min (RF-26, the last notice). */
export function lostCount(fleet: Fleet, now: number): number {
  const recent = [...fleet.trains.values()].filter((train) => wentMissing(fleet, train, now)).map((train) => train.end!.at);
  return [...fleet.lost, ...recent].filter((at) => at > now - LOST_COUNT_S).length;
}

/** Time since the coordinates last changed, not since the feed was published. */
export const positionAge = (train: Train, now: number): number => now - train.changedAt;

/** A real train whose position has not been renewed for over 3 min, unless it is stopped at a station. */
export const isDoubtful = (train: Train, now: number): boolean =>
  train.estimatedSince === null &&
  ((!train.atStation && positionAge(train, now) > DOUBTFUL_S) ||
    (train.impossibleSince !== null && now - train.impossibleSince > DOUBTFUL_S));

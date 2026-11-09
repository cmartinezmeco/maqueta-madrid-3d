/**
 * Core of the ingestion: turns the three Renfe GTFS-RT feeds into the compact
 * Madrid snapshot that visitors read. Pure function, no I/O.
 *
 * Format used for the viability measurements (spec 001), not the final v1 format.
 */
import G from "gtfs-realtime-bindings";

const { FeedMessage, VehiclePosition } = G.transit_realtime;
type FeedMessageT = G.transit_realtime.FeedMessage;

const MADRID_PREFIX = "10";
const LINE_SUFFIX = /(C\d+[a-z]?)$/;
const DAY_S = 86_400;
const COORD_FACTOR = 1e5; // 5 decimals, about 1 m

export interface Train {
  id: string;
  line: string;
  lat: number;
  lon: number;
  ts: number | null;
  status: string | null;
  stopId: string | null;
  delay?: number;
}

export interface Alert {
  id: string;
  lines: string[];
  text: string;
  start: number | null;
  end: number | null;
}

export interface Snapshot {
  v: 1;
  generatedAt: number;
  source: { positions: number | null; trips: number | null; alerts: number | null };
  trains: Train[];
  alerts: Alert[];
}

export interface Feeds {
  positions?: Uint8Array;
  trips?: Uint8Array;
  alerts?: Uint8Array;
}

export function isMadrid(id: string | null | undefined): boolean {
  return !!id && id.trim().startsWith(MADRID_PREFIX);
}

export function lineOf(id: string): string | null {
  const match = LINE_SUFFIX.exec(id.trim());
  return match ? match[1] : null;
}

/** Fold delays into (-12 h, 12 h]: Renfe sometimes dates stop times one day off. */
export function normalizeDelay(delay: number): number {
  let d = delay % DAY_S;
  if (d > DAY_S / 2) d -= DAY_S;
  if (d <= -DAY_S / 2) d += DAY_S;
  return d;
}

/** protobufjs fills absent fields with defaults (0); only own properties were really sent. */
const has = (message: object | null | undefined, field: string): boolean =>
  !!message && Object.prototype.hasOwnProperty.call(message, field);

const toNumber = (value: unknown): number | null => {
  if (value === null || value === undefined) return null;
  const n = Number(value); // Long or number
  return n === 0 ? null : n;
};

const round = (x: number) => Math.round(x * COORD_FACTOR) / COORD_FACTOR;

const decode = (data?: Uint8Array): FeedMessageT | null => (data ? FeedMessage.decode(data) : null);

function delaysByTrip(trips: FeedMessageT | null): Map<string, number> {
  const delays = new Map<string, number>();
  for (const entity of trips?.entity ?? []) {
    const update = entity.tripUpdate;
    const tripId = update?.trip?.tripId?.trim();
    if (!update || !tripId || !isMadrid(tripId)) continue;
    const firstStop = update.stopTimeUpdate?.[0];
    const raw = has(update, "delay")
      ? update.delay
      : has(firstStop?.arrival, "delay")
        ? firstStop!.arrival!.delay
        : has(firstStop?.departure, "delay")
          ? firstStop!.departure!.delay
          : null;
    if (raw !== null && raw !== undefined) delays.set(tripId, normalizeDelay(raw));
  }
  return delays;
}

function madridTrains(positions: FeedMessageT | null, delays: Map<string, number>): Train[] {
  const trains: Train[] = [];
  for (const entity of positions?.entity ?? []) {
    const vehicle = entity.vehicle;
    const tripId = vehicle?.trip?.tripId?.trim() ?? "";
    if (!vehicle || !isMadrid(tripId) || !vehicle.position) continue;
    const line = lineOf(tripId);
    if (!line) continue;
    const train: Train = {
      id: vehicle.vehicle?.id?.trim() || entity.id.trim(),
      line,
      lat: round(vehicle.position.latitude),
      lon: round(vehicle.position.longitude),
      ts: toNumber(vehicle.timestamp),
      status: has(vehicle, "currentStatus")
        ? VehiclePosition.VehicleStopStatus[vehicle.currentStatus!]
        : null,
      stopId: vehicle.stopId?.trim() || null,
    };
    const delay = delays.get(tripId);
    if (delay !== undefined) train.delay = delay;
    trains.push(train);
  }
  return trains;
}

function madridAlerts(alerts: FeedMessageT | null): Alert[] {
  const out: Alert[] = [];
  for (const entity of alerts?.entity ?? []) {
    const alert = entity.alert;
    if (!alert) continue;
    const ids = (alert.informedEntity ?? [])
      .map((informed) => informed.routeId?.trim() || informed.trip?.tripId?.trim() || "")
      .filter(isMadrid);
    if (ids.length === 0) continue;
    const lines = [...new Set(ids.map(lineOf).filter((l): l is string => l !== null))].sort();
    const translations = alert.descriptionText?.translation ?? alert.headerText?.translation ?? [];
    const text = (translations.find((t) => t.language === "es") ?? translations[0])?.text ?? "";
    const period = alert.activePeriod?.[0];
    out.push({
      id: entity.id.trim(),
      lines,
      text,
      start: toNumber(period?.start),
      end: toNumber(period?.end),
    });
  }
  return out;
}

/** Build the Madrid snapshot. Throws if a feed cannot be decoded. */
export function buildSnapshot(feeds: Feeds, now: number): Snapshot {
  const positions = decode(feeds.positions);
  const trips = decode(feeds.trips);
  const alerts = decode(feeds.alerts);
  return {
    v: 1,
    generatedAt: now,
    source: {
      positions: toNumber(positions?.header?.timestamp),
      trips: toNumber(trips?.header?.timestamp),
      alerts: toNumber(alerts?.header?.timestamp),
    },
    trains: madridTrains(positions, delaysByTrip(trips)),
    alerts: madridAlerts(alerts),
  };
}

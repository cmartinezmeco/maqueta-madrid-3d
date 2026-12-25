/**
 * Provokes each notice of RF-26 with the page in development, to see them one
 * by one: `?simular=sin-red`, for example. It replays half an hour of real
 * trains (09/11/2026), served as if it were happening now. The page reads its
 * time from the server's, so nothing else has to pretend. It is not part of
 * the published site.
 */
import windowText from "../../../test/fixtures/renfe/madrid-20261109T1419Z-30min.json?raw";
import type { Alert } from "../core/alerts.js";
import { correctDelay } from "../core/delays.js";
import type { VehicleStatus } from "../core/madrid.js";
import type { Reading } from "../core/reading.js";
import type { ScheduleDay, ScheduleIndex } from "../core/schedule.js";
import { server, Unreachable, type Source } from "../worker/source.js";

interface Scenario {
  what: string;
  /** Seconds of the visit between which there is no network. */
  offline?: [number, number];
  /** The feed stops `before` seconds before the visit, and comes back at `until`. */
  stuck?: { before: number; until: number };
  /** Madrid's trains are missing from this second of the visit until the other. */
  empty?: [number, number];
  /** Outside service hours: the time it is and when the first train leaves. */
  closed?: { now: number; opens: number };
  /** These trains are missing since that second of the visit. */
  missing?: { from: number; trips: string[] };
  /** The feed of alerts stopped this many seconds before the visit; null if it brings none. */
  alertsStuck?: number | null;
  /** The schedule, or the tracks, do not load until that second of the visit. */
  noSchedule?: number;
  noTracks?: number;
  /** Until that second, Renfe only has the trains that stay out of the M-30. */
  outside?: number;
}

/** Every scenario shows its notice in the first 25 s, and most of them get over it after a minute. */
export const SCENARIOS: Record<string, Scenario> = {
  dia: { what: "una tarde normal" },
  "sin-red": { what: "sin red del segundo 15 al 75", offline: [15, 75] },
  retraso: { what: "el feed cumple 3 min a los 15 s y vuelve a los 75", stuck: { before: 165, until: 75 } },
  perdida: { what: "el feed cumple 10 min a los 15 s y vuelve a los 75", stuck: { before: 585, until: 75 } },
  noche: {
    what: "fuera del horario de servicio", empty: [-Infinity, Infinity],
    closed: { now: Date.UTC(2026, 10, 10, 1, 40) / 1000, opens: Date.UTC(2026, 10, 10, 4, 32) / 1000 },
  },
  "sin-trenes": { what: "ningún tren desde hace casi 3 min; vuelven al minuto", empty: [-165, 55] },
  // They run inside the model for the 10 min they are estimated, and are given up at about 20 s.
  perdidos: {
    what: "tres trenes que Renfe dejó de dar hace 10 min",
    missing: { from: -625, trips: ["1012L27458C4b", "1012L75838C7", "1012L27767C5"] },
  },
  // No notice: to see real and estimated trains side by side.
  estimados: {
    what: "cinco trenes estimados entre los reales",
    missing: { from: -100, trips: ["1012L75838C7", "1012L75518C2", "1012L27465C4b", "1012L27767C5", "1012L27950C5"] },
  },
  "sin-avisos": { what: "Renfe no tiene ningún aviso", alertsStuck: null },
  "avisos-perdidos": { what: "los avisos de Renfe tienen más de 10 min", alertsStuck: 700 },
  "sin-vias": { what: "las vías no se cargan hasta el segundo 60", noTracks: 60 },
  fuera: { what: "solo hay trenes fuera de la M-30, hasta el segundo 60", outside: 60 },
  "sin-horario": { what: "el horario no se carga hasta el segundo 60", noSchedule: 60 },
};

interface WindowFile {
  schedule: ScheduleDay;
  snapshots: {
    ts: number;
    vehicles: [string, number | null, number | null, VehicleStatus, string][];
    delays: [string, number | null, string, string[]][] | null;
  }[];
}

/** Real ones of 09/11/2026: two of lines, and lifts of two stations of the model and of one that is not. */
const ALERTS: Alert[] = [
  ["AVISO_525045", ["C1", "C2", "C3", "C4", "C4a", "C4b", "C5", "C7", "C9", "C10"], [], "Con motivo de la huelga convocada por el sindicato de maquinistas SEMAF, mañana, 10 de noviembre, se verá muy afectado el servicio de cercanías. Recomendamos buscar medios alternativos.\nAdemás, los últimos trenes de hoy podrían verse afectados. Lamentamos las molestias y agradecemos su comprensión."] as const,
  ["AVISO_483553", ["C9"], [], "Por obras de reforma integral en la línea C-9, se encuentra suspendido el servicio de trenes entre las estaciones de Cercedilla-Puerto de Navacerrada-Los Cotos. Se ha establecido un servicio especial de autobuses con reserva de plaza."] as const,
  ["INFO_524808", [], ["18000"], "Ascensor de la estación de Atocha que da acceso a las vías 5 y 6 sentido Alcobendas / Colmenar, se encuentra fuera de servicio."] as const,
  ["INFO_520876", [], ["18002"], "Ascensor de Nuevos Ministerios que da acceso del vestíbulo nuevo, Raimundo, a la vía 6 sentido Alcobendas y Colmenar, se encuentra fuera de servicio por mantenimiento."] as const,
  ["INFO_520666", [], ["35009"], "Ascensor de la estación de Zarzaquemada, con acceso desde la calle María Moliner, se encuentra fuera de servicio."] as const,
].map(([id, lines, stops, text]) => ({ id, lines: [...lines], stops: [...stops], text, periods: [] }));

/** Second of the recording at which the visit starts. */
const START_S = 13 * 60;
/** How long after its time a snapshot reaches the visitor. */
const DELAY_S = 22;

export function simulation(name: string): Source {
  const scenario = SCENARIOS[name];
  if (!scenario) throw new Error(`No hay simulación «${name}». Hay: ${Object.keys(SCENARIOS).join(", ")}`);
  const { schedule, snapshots } = JSON.parse(windowText) as WindowFile;
  const start = snapshots[0].ts + START_S;
  const shift = scenario.closed ? scenario.closed.now - start : 0;
  const openedMs = Date.now();
  const within = (t: number, range?: [number, number]) => !!range && t >= range[0] && t < range[1];

  const near = ([, lat, lon]: WindowFile["snapshots"][0]["vehicles"][0]) => lat !== null && lon !== null && lat > 40.36 && lat < 40.51 && lon > -3.77 && lon < -3.63;
  /** The trains that come near the model at some moment of the recording. */
  const visitors = new Set(snapshots.flatMap(({ vehicles }) => vehicles.filter(near).map(([tripId]) => tripId)));

  /** What the server would answer at second `t` of the visit. */
  const readingAt = (t: number): Reading => {
    const { stuck, empty, missing } = scenario;
    const isStuck = !!stuck && t < stuck.until && t - DELAY_S >= -stuck.before;
    const until = start + (isStuck ? -stuck.before : t - DELAY_S);
    const snapshot = snapshots.filter(({ ts }) => ts <= until).pop() ?? snapshots[0];
    const vehicles = snapshot.vehicles
      .filter(([tripId]) => !within(t, empty) && !(missing && t >= missing.from && missing.trips.includes(tripId)) && !(scenario.outside && t < scenario.outside && visitors.has(tripId)))
      .map(([tripId, lat, lon, status, stopId]) => ({
        tripId, status, stopId, position: lat === null || lon === null ? null : { lat, lon },
      }));
    const trips = snapshot.delays && new Map(
      snapshot.delays.map(([id, delay, relationship, skipped]) => [
        id, { delayS: delay === null ? null : correctDelay(delay), canceled: relationship === "CANCELED", skipped },
      ]),
    );
    // With a stuck feed the clock reads exactly the age the scenario promises.
    const ts = isStuck ? start - stuck.before : snapshot.ts;
    const { alertsStuck = 0 } = scenario;
    const alertsTs = start + shift + (alertsStuck ? -alertsStuck : 60 * Math.floor(t / 60) - DELAY_S);
    return {
      serverTimeMs: (start + shift + t) * 1000, positions: { ts: ts + shift, vehicles }, trips,
      alerts: { ts: alertsTs, alerts: alertsStuck === null ? [] : ALERTS },
    };
  };

  const now = start + shift;
  const running: [number, number, string] = [now - 36_000, now + 36_000, "18000"];
  const index: ScheduleIndex = {
    v: 1, fingerprint: "simulation", generatedAt: now,
    days: [{
      date: schedule.date, services: schedule.services, trips: schedule.trips.length,
      firstDeparture: running[0], firstStop: "18000", lastArrival: running[1],
      periods: scenario.closed ? [[scenario.closed.opens, running[1], "18000"]] : [running],
    }],
  };
  return {
    ...server,
    tracks: async () => {
      if ((Date.now() - openedMs) / 1000 < (scenario.noTracks ?? 0)) throw new Unreachable("simulated");
      return server.tracks();
    },
    scheduleIndex: async () => {
      if ((Date.now() - openedMs) / 1000 < (scenario.noSchedule ?? 0)) throw new Unreachable("simulated");
      return index;
    },
    scheduleDay: async () => schedule,
    snapshot: async () => {
      const t = (Date.now() - openedMs) / 1000;
      if (within(t, scenario.offline)) throw new Unreachable("simulated");
      return readingAt(t);
    },
    past: async () => {
      const readings: Reading[] = [];
      for (let t = DELAY_S - START_S; t < 0; t += 20) readings.push(readingAt(t));
      return readings;
    },
  };
}

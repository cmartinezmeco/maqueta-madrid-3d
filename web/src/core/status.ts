/**
 * What the visitor is told about the data: the time and age of the positions
 * feed (RF-25) and at most one notice (RF-26). All instants are Unix seconds
 * of the server.
 */
import type { ServiceStatus } from "./schedule.js";

/** Older than this, the trains stand still in grey. */
export const LATE_S = 3 * 60;
/** Older than this, they are not drawn. */
export const LOST_S = 10 * 60;
/** Without any Madrid train during service hours, or with all of them out of the model, before saying so. */
export const EMPTY_S = 3 * 60;

export type Notice =
  | { kind: "offline" }
  /** `never`: this visit has not had any data yet, so nobody knows how old they are. */
  | { kind: "feed_lost"; never?: true }
  | { kind: "feed_late" }
  /** There are data, but not the tracks or the schedule that place the trains. */
  | { kind: "no_tracks" }
  | { kind: "no_schedule" }
  | { kind: "no_service"; next: { at: number; stopId: string } | null }
  | { kind: "no_trains" }
  /** All the trains that run are out of the model. */
  | { kind: "all_outside"; count: number }
  | { kind: "trains_lost"; count: number };

/** Without them no train can be placed. */
export type Needed = "tracks" | "schedule";

export interface Facts {
  now: number;
  /** The visitor's device cannot reach the network. */
  offline: boolean;
  /** Time of the last valid positions snapshot; null while there is none. */
  feedTs: number | null;
  /** The server has answered, or failed to, and there are no positions. */
  feedMissing: boolean;
  /** Null until the schedule is loaded. */
  service: ServiceStatus | null;
  /** What the trains need and does not load, once it has been tried enough to say so. */
  missing: Needed | null;
  /** Since when the snapshots come without Madrid trains, and when the ones on screen go. */
  gap: { since: number; endsAt: number } | null;
  /** Trains that run, all of them out of the model, and since when. */
  outside: { since: number; count: number } | null;
  /** Trains we stopped following in the last 5 min. */
  lostTrains: number;
}

/** The notice to show: the first of the list in RF-26 that applies. */
export function noticeFor(facts: Facts): Notice | null {
  const { now, feedTs, service, gap } = facts;
  if (facts.offline) return { kind: "offline" };
  if (feedTs === null) return facts.feedMissing ? { kind: "feed_lost", never: true } : null;
  if (now - feedTs > LOST_S) return { kind: "feed_lost" };
  if (now - feedTs > LATE_S) return { kind: "feed_late" };
  if (facts.missing) return { kind: facts.missing === "tracks" ? "no_tracks" : "no_schedule" };
  if (gap && now >= gap.endsAt) {
    if (service && !service.inService) return { kind: "no_service", next: service.next };
    // Counted within service hours: at 5:32 the first train may take a moment to show up.
    if (service?.inService && now - Math.max(gap.since, service.since) >= EMPTY_S) return { kind: "no_trains" };
  }
  if (facts.outside && now - facts.outside.since >= EMPTY_S) return { kind: "all_outside", count: facts.outside.count };
  return facts.lostTrains > 0 ? { kind: "trains_lost", count: facts.lostTrains } : null;
}

/** `still` is grey and not moving. */
export type TrainsLook = "moving" | "still" | "hidden";

/** How the trains are drawn under a notice (RF-26). */
export function trainsLook(notice: Notice | null, feedAgeS: number | null): TrainsLook {
  if (notice?.kind === "feed_lost") return "hidden";
  if (notice?.kind === "offline") return feedAgeS !== null && feedAgeS <= LOST_S ? "still" : "hidden";
  return notice?.kind === "feed_late" ? "still" : "moving";
}

/** The same by the age of the data alone, when it is too soon to give a notice. */
export function lookForAge(feedAgeS: number | null): TrainsLook {
  if (feedAgeS === null || feedAgeS <= LATE_S) return "moving";
  return feedAgeS <= LOST_S ? "still" : "hidden";
}

const madridTime = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("es-ES", { timeZone: "Europe/Madrid", hourCycle: "h23", minute: "2-digit", ...options });
const WITH_SECONDS = madridTime({ hour: "2-digit", second: "2-digit" });
const TO_THE_MINUTE = madridTime({ hour: "numeric" });

/** Time in Madrid, for example «10:42:20» (RNF-8). */
export const clockText = (ts: number): string => WITH_SECONDS.format(ts * 1000);

/** Time in Madrid without seconds, for example «5:32». */
export const minuteText = (ts: number): string => TO_THE_MINUTE.format(ts * 1000).replace(/^0(?=\d)/, "");

/** «a las 5:32», «a la 1:05». */
const atTime = (ts: number): string => {
  const time = minuteText(ts);
  return `${time.startsWith("1:") ? "a la" : "a las"} ${time}`;
};

/** «hace 40 s», «hace 4 min», «hace 2 h». */
export function ageText(ageS: number): string {
  const seconds = Math.max(0, Math.floor(ageS));
  if (seconds < 60) return `hace ${seconds} s`;
  if (seconds < 3600) return `hace ${Math.floor(seconds / 60)} min`;
  return `hace ${Math.floor(seconds / 3600)} h`;
}

/** Names as people say them: Renfe writes «Madrid-Atocha Cercanías». */
export const stationName = (name: string): string => name.replace(/^Madrid[- ]+/, "").replace(/ Cercanías$/, "");

export interface NoticeText {
  title: string;
  detail?: string;
}

/** `alerts` says whether Renfe has some alert about its lines. */
export function noticeText(notice: Notice, stations: Record<string, { name: string }>, alerts = false): NoticeText {
  switch (notice.kind) {
    case "offline":
      return { title: "Sin conexión", detail: "La maqueta se pondrá al día cuando vuelva la red" };
    case "feed_lost":
      return {
        title: "Conexión perdida con Renfe",
        detail: notice.never ? "Todavía no ha llegado ningún dato" : "No llegan datos nuevos desde hace más de 10 min",
      };
    case "feed_late":
      return { title: "Datos con retraso", detail: "Los trenes esperan a que lleguen datos nuevos" };
    case "no_tracks":
      return { title: "No se han podido cargar las vías", detail: "Sin ellas no se pueden colocar los trenes. Se está volviendo a intentar" };
    case "no_schedule":
      return { title: "No se ha podido cargar el horario", detail: "Sin él no se pueden colocar los trenes. Se está volviendo a intentar" };
    case "no_service": {
      if (!notice.next) return { title: "No hay servicio" };
      const station = stations[notice.next.stopId];
      const from = station ? ` de ${stationName(station.name)}` : "";
      return { title: "No hay servicio", detail: `Según el horario, el primero sale ${atTime(notice.next.at)}${from}` };
    }
    case "no_trains":
      return { title: "No hay trenes en circulación", detail: `Renfe no da ningún tren en marcha desde hace más de 3 min${alerts ? ". Mira si sus avisos lo explican" : ""}` };
    case "all_outside":
      return { title: "Ahora no hay trenes dentro de la maqueta", detail: `Hay ${notice.count} en marcha fuera de la M-30` };
    case "trains_lost":
      return {
        title:
          notice.count === 1
            ? "1 tren se ha dejado de seguir por falta de datos"
            : `${notice.count} trenes se han dejado de seguir por falta de datos`,
      };
  }
}

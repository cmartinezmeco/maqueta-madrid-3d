/**
 * What the card of a train says (RF-20 to RF-24), in the words the visitor
 * reads. `now` is the server's time, and `at` the moment the trains are drawn
 * at, which stays behind when they stand still.
 */
import { ageText, LATE_S, stationName, type Notice, type TrainsLook } from "./status.js";
import { isInModel } from "./placement.js";
import { drawnAt, isDoubtful, lastStop, positionAge, type Fleet, type Train } from "./tracking.js";

export type Stations = Record<string, { name: string; lat: number; lon: number }>;

export interface Card {
  line: string;
  /** Null while the names of the stations are not known. */
  destination: string | null;
  delay: string;
  /** Null at the end of its trip, or without names. */
  next: string | null;
  kind: "real" | "estimated";
  /** How sure the position is: «Dato real · posición de hace 35 s». */
  position: string;
  /** The same in fewer words, for the summary under the cursor (RF-22): «Dato real · hace 35 s». */
  brief: string;
}

/** What is known of its delay, without passing an old one off as current. */
export function delayText({ trip: { delayS }, delayAt }: Pick<Train, "trip" | "delayAt">, now: number): string {
  if (delayS === null) return "sin retraso comunicado";
  const minutes = Math.round(delayS / 60);
  const old = delayAt !== null && now - delayAt > LATE_S;
  const since = old ? `, según el último dato, de ${ageText(now - delayAt)}` : "";
  const verb = old ? "iba" : "va";
  if (minutes === 0) return `${verb} a su hora${since}`;
  return minutes > 0 ? `${verb} con ${minutes} min de retraso${since}` : `${verb} ${-minutes} min adelantado${since}`;
}

function positionText(train: Train, now: number): string {
  const age = ageText(positionAge(train, now));
  if (train.estimatedSince !== null) return `Posición estimada · la última real es de ${age}`;
  return isDoubtful(train, now) ? `Dato real · posición sin renovar desde ${age}` : `Dato real · posición de ${age}`;
}

function briefText(train: Train, now: number): string {
  const age = ageText(positionAge(train, now));
  if (train.estimatedSince !== null) return `Estimado · último dato real, ${age}`;
  return isDoubtful(train, now) ? `Dato real · sin renovar desde ${age}` : `Dato real · ${age}`;
}

/** Drawn within this distance of a station, the train is at it. */
const AT_STATION_M = 5;

/** The next stop it serves from where it is drawn, so that the card agrees with what is seen. */
function nextStop(train: Train, at: number): string | null {
  const { trip, stopM } = train.info.path;
  const m = drawnAt(train, at);
  const last = lastStop(train);
  const i = trip.stops.findIndex(([stopId], i) => i <= last && stopM[i] > m + AT_STATION_M && !train.trip.skipped.includes(stopId));
  return i === -1 ? null : trip.stops[i][0];
}

export function cardOf(train: Train, now: number, at: number, stations: Record<string, { name: string }>): Card {
  const { trip } = train.info.path;
  const name = (stopId: string | null) => (stopId && stations[stopId] ? stationName(stations[stopId].name) : null);
  return {
    line: trip.line,
    destination: name(trip.stops[lastStop(train) || trip.stops.length - 1][0]),
    delay: delayText(train, now),
    next: name(nextStop(train, at)),
    kind: train.estimatedSince === null ? "real" : "estimated",
    position: positionText(train, now),
    brief: briefText(train, now),
  };
}

/** Why the card of a train closes (RF-24), or null while the train is on the model. */
export function closingText(fleet: Fleet, id: string, at: number, { look, notice }: { look: TrainsLook; notice: Notice | null }): string | null {
  const train = fleet.trains.get(id);
  // Just back after a long time, the first answer will tell whether it is still there.
  if (train && look === "hidden" && !notice) return null;
  if (look === "hidden" || (fleet.gap && at >= fleet.gap.endsAt)) return "Ya no llegan datos de este tren";
  if (!train) return "Ya no llegan datos de este tren";
  if (train.end && at >= train.end.at) {
    switch (train.end.reason) {
      case "arrived": return "El tren ha llegado a su destino";
      case "canceled": return "Renfe ha cancelado este tren";
      case "lost": return "Se ha dejado de seguir el tren: Renfe no da su posición desde hace más de 10 min";
      case "off_tracks": return "El tren ha seguido por una vía que no está en la maqueta";
    }
  }
  return isInModel(train.info.path, drawnAt(train, at)) ? null : "El tren ha salido de la maqueta";
}

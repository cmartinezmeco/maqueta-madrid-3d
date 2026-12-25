/**
 * The trains on the page: starts the Web Worker, draws what it tells at the
 * right pace and keeps the status line up to date.
 */
import type maplibregl from "maplibre-gl";
import { FleetReceiver } from "./core/fleetMessage.js";
import { framesPerSecond } from "./core/pace.js";
import { drawFleet, EMPTY_FLEET, type DrawnTrain, type Fleet } from "./core/tracking.js";
import { TrainLayer } from "./map/trainLayer.js";
import { StatusLine } from "./ui/statusLine.js";
import type { FromWorker, StateMessage, ToWorker } from "./worker/messages.js";

/** In development, ?simular=<name> replays a scenario of src/dev/simulation.ts. */
const SIMULATE = import.meta.env.DEV ? new URLSearchParams(location.search).get("simular") : null;

export function startTrains(map: maplibregl.Map): void {
  const line = new StatusLine();
  let receiver: FleetReceiver | null = null;
  let stations: Record<string, { name: string }> = {};
  let state: StateMessage | null = null;
  let fleet: Fleet = EMPTY_FLEET;

  const worker = new Worker(new URL("./worker/trains.worker.ts", import.meta.url), { type: "module" });
  const send = (message: ToWorker) => worker.postMessage(message);
  worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
    if (data.type === "tracks") {
      receiver = new FleetReceiver(data.tracks);
      return;
    }
    if (data.type === "stations") {
      stations = data.stations;
      return tell();
    }
    if (data.fleet && receiver) fleet = receiver.unpack(data.fleet);
    state = data;
    changed = true;
    tell();
  };
  worker.onerror = (event) => console.error("trains worker:", event.message);

  const visible = () => document.visibilityState === "visible";
  send({ type: "start", visible: visible(), simulate: SIMULATE });
  document.addEventListener("visibilitychange", () => send({ type: "visibility", visible: visible() }));

  const serverNow = () => (state?.offsetMs == null ? null : (Date.now() + state.offsetMs) / 1000);
  const tell = () => {
    const now = serverNow();
    line.show(state?.feedTs && now ? { ts: state.feedTs, ageS: now - state.feedTs } : null, state?.notice ?? null, stations);
  };
  setInterval(tell, 1000);

  /** The moment to draw, or null if there is nothing yet. */
  const momentNow = () => {
    const now = serverNow();
    return now === null || !state ? null : Math.min(now, state.stillAt ?? Infinity);
  };
  const trainsAt = (moment: number | null) => (moment === null || state!.look === "hidden" ? [] : drawFleet(fleet, moment));
  let trains: DrawnTrain[] = [];
  new TrainLayer(map, () => {
    trains = trainsAt(momentNow());
    document.documentElement.dataset.trains = String(trains.length); // for the checks
    return { trains, grey: state?.look === "still" };
  });

  // The camera draws the map by itself; here, only what the trains need.
  let changed = false;
  let drawnAt = -Infinity;
  let drawnMoment: number | null = null;
  const frame = (time: number) => {
    requestAnimationFrame(frame);
    const moment = momentNow();
    // Trains that stand still do not need drawing again.
    if (!changed && (moment === drawnMoment || time - drawnAt < 1000 / framesPerSecond(map.getZoom(), map.getCenter().lat) - 2)) return;
    // Neither does a model without trains, all night long.
    const empty = !changed && trains.length === 0 && trainsAt(moment).length === 0;
    [changed, drawnAt, drawnMoment] = [false, time, moment];
    if (empty) return;
    map.triggerRepaint();
    if (import.meta.env.DEV) (window as unknown as { trains: unknown }).trains = trains; // for debugging in local only
  };
  requestAnimationFrame(frame);

  if (SIMULATE) {
    const label = document.createElement("p");
    label.className = "simulation";
    label.textContent = `Simulación: ${SIMULATE}`;
    document.body.append(label);
  }
}

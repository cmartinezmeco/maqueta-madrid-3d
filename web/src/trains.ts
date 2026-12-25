/**
 * The trains on the page: starts the Web Worker, draws what it tells at the
 * right pace, keeps the status line up to date and shows the card of the
 * train that is touched.
 */
import type maplibregl from "maplibre-gl";
import { FleetReceiver } from "./core/fleetMessage.js";
import { cardOf, closingText, type Stations } from "./core/card.js";
import { alertsNow, type AlertsFeed } from "./core/alerts.js";
import { isInside, type LngLat } from "./core/camera.js";
import { onPageClock, type LoadEntry } from "./core/loadReport.js";
import { framesPerSecond } from "./core/pace.js";
import { areTogether, CURSOR_PX, FINGER_PX, trainsUnder, type ScreenPoint } from "./core/pick.js";
import { drawFleet, EMPTY_FLEET, type DrawnTrain, type Fleet } from "./core/tracking.js";
import { TrainLayer } from "./map/trainLayer.js";
import { AlertsPanel } from "./ui/alertsPanel.js";
import { SourcesPanel } from "./ui/sourcesPanel.js";
import { StatusLine } from "./ui/statusLine.js";
import { TrainCard } from "./ui/trainCard.js";
import { TrainChoice } from "./ui/trainChoice.js";
import { TrainSummary } from "./ui/trainSummary.js";
import type { FromWorker, StateMessage, ToWorker } from "./worker/messages.js";

/** In development, ?simular=<name> replays a scenario of src/dev/simulation.ts. */
const SIMULATE = import.meta.env.DEV ? new URLSearchParams(location.search).get("simular") : null;

/** `outline` is the edge of the model. Returns how to ask for what the worker has downloaded. */
export function startTrains(map: maplibregl.Map, outline: LngLat[]): { requests: () => Promise<LoadEntry[]> } {
  // One thing to read at a time, or they would cover the model.
  const line = new StatusLine(() => sources.toggle());
  const sources = new SourcesPanel(line.sourceButtons, () => {
    panel.close();
    choose(null);
  });
  const panel = new AlertsPanel(() => {
    sources.close();
    choose(null);
  });
  let receiver: FleetReceiver | null = null;
  let stations: Stations = {};
  let state: StateMessage | null = null;
  let fleet: Fleet = EMPTY_FLEET;
  /** Undefined until the first answer. */
  let alertsFeed: AlertsFeed | null | undefined;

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
    if (data.type === "alerts") {
      alertsFeed = data.feed;
      return tell();
    }
    if (data.type === "requests") return onRequests(onPageClock(data.entries, data.originMs, performance.timeOrigin));
    if (data.fleet && receiver) fleet = receiver.unpack(data.fleet);
    state = data;
    changed = true;
    tell();
  };
  worker.onerror = (event) => console.error("trains worker:", event.message);

  let onRequests: (entries: LoadEntry[]) => void = () => {};
  const visible = () => document.visibilityState === "visible";
  send({ type: "start", visible: visible(), simulate: SIMULATE });
  document.addEventListener("visibilitychange", () => send({ type: "visibility", visible: visible() }));

  const inModel = (stopId: string) => !!stations[stopId] && isInside([stations[stopId].lon, stations[stopId].lat], outline);
  const serverNow = () => (state?.offsetMs == null ? null : (Date.now() + state.offsetMs) / 1000);
  const tell = () => {
    const now = serverNow();
    const alerts = now === null || alertsFeed === undefined ? null : alertsNow(alertsFeed, now, inModel);
    line.show(state?.feedTs && now ? { ts: state.feedTs, ageS: now - state.feedTs } : null, state?.notice ?? null, stations, !!alerts?.available);
    if (now !== null) panel.show(alerts, now, stations);
    updateCard();
    updateChoice();
    updateSummary();
  };
  setInterval(tell, 1000);

  /** The moment to draw, or null if there is nothing yet. */
  const momentNow = () => {
    const now = serverNow();
    return now === null || !state ? null : Math.min(now, state.stillAt ?? Infinity);
  };
  const trainsAt = (moment: number | null) => (moment === null || state!.look === "hidden" ? [] : drawFleet(fleet, moment));
  let trains: DrawnTrain[] = [];

  /** The train of the card. */
  let chosen: string | null = null;
  /** The trains that were together under the finger. */
  let together: string[] = [];
  const card = new TrainCard(() => {
    const focused = card.hasFocus();
    choose(null);
    if (focused) map.getCanvas().focus({ preventScroll: true });
  });
  const choose = (id: string | null) => {
    chosen = id;
    if (id !== null) {
      panel.close();
      sources.close();
    }
    if (id === null) {
      together = [];
      return card.hide();
    }
    updateCard();
    updateChoice(); // it makes the card taller
    // If the card covers its train, the model makes room.
    const place = placeOf(id);
    card.moveTo(place); // trains that stand still are not drawn again
    const covered = place ? card.coveredBy(place) : 0;
    if (covered > 0) map.panBy([0, covered + 40], { duration: 400 });
  };
  const updateCard = () => {
    const [now, moment] = [serverNow(), momentNow()];
    if (chosen === null || now === null || moment === null) return;
    const reason = closingText(fleet, chosen, moment, state!);
    if (reason !== null) {
      chosen = null;
      card.hide(reason);
    } else card.show(cardOf(fleet.trains.get(chosen)!, now, moment, stations));
  };
  /** Middle of a train on the screen. */
  const placeOf = (id: string) => {
    const cars = layer.onScreen().find((train) => train.id === id)?.cars;
    return cars ? cars[Math.floor(cars.length / 2)] : null;
  };

  const choice = new TrainChoice((id) => {
    choose(id);
    card.focus(); // the button is no longer there
  });
  card.append(choice.box);
  const updateChoice = () => {
    const [now, moment] = [serverNow(), momentNow()];
    if (now === null || moment === null) return;
    // They go their own ways: only the ones still by its side are "here".
    const onScreen = new Map(layer.onScreen().map((train) => [train.id, train]));
    const mine = chosen === null ? undefined : onScreen.get(chosen);
    if (mine) together = together.filter((id) => id === chosen || (onScreen.has(id) && areTogether(mine, onScreen.get(id)!)));
    const others = together.filter((id) => id !== chosen && fleet.trains.has(id)).map((id) => {
      const { line, destination } = cardOf(fleet.trains.get(id)!, now, moment, stations);
      return { id, line, destination };
    });
    choice.show(others, chosen === null ? undefined : fleet.trains.get(chosen)?.info.path.trip.line);
  };
  /** Where the mouse is over the map, while it is not moving the map. */
  let cursor: ScreenPoint | null = null;
  map.on("click", ({ point, originalEvent }) => {
    const finger = originalEvent instanceof PointerEvent ? originalEvent.pointerType !== "mouse" : matchMedia("(pointer: coarse)").matches;
    if (finger) cursor = null; // a touch also moves the mouse of a laptop
    const under = trainsUnder([point.x, point.y], layer.onScreen(), finger ? FINGER_PX : CURSOR_PX);
    together = under.length > 1 ? under : [];
    choose(under[0] ?? null);
  });

  const summary = new TrainSummary();
  const updateSummary = () => {
    const [now, moment] = [serverNow(), momentNow()];
    const id = cursor && now !== null && moment !== null ? trainsUnder(cursor, layer.onScreen(), CURSOR_PX)[0] : undefined;
    map.getCanvas().style.cursor = id ? "pointer" : "";
    const train = id === undefined || id === chosen ? undefined : fleet.trains.get(id); // the chosen one has its card already
    if (train) summary.show(cardOf(train, now!, moment!, stations), cursor!);
    else summary.hide();
  };
  if (matchMedia("(hover: hover) and (pointer: fine)").matches) {
    map.on("mousemove", ({ point, originalEvent }) => {
      cursor = originalEvent.buttons === 0 ? [point.x, point.y] : null;
      updateSummary();
    });
    map.getCanvasContainer().addEventListener("mouseleave", () => {
      cursor = null;
      updateSummary();
    });
  }
  map.on("render", () => {
    if (chosen !== null) card.moveTo(placeOf(chosen));
    if (cursor) updateSummary(); // the trains move under a mouse that is still
  });

  const layer = new TrainLayer(map, () => {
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
    if (import.meta.env.DEV) Object.assign(window, { trains, onScreen: () => layer.onScreen() }); // for debugging in local only
  };
  requestAnimationFrame(frame);

  if (SIMULATE) {
    const label = document.createElement("p");
    label.className = "simulation";
    label.textContent = `Simulación: ${SIMULATE}`;
    document.body.append(label);
  }

  return {
    requests: () => new Promise((done) => {
      onRequests = done;
      send({ type: "requests" });
    }),
  };
}

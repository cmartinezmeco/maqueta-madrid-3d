/** What the page and the Web Worker say to each other. */
import type { Stations } from "../core/card.js";
import type { AlertsFeed } from "../core/alerts.js";
import type { FleetMessage } from "../core/fleetMessage.js";
import type { LoadEntry } from "../core/loadReport.js";
import type { Tracks } from "../core/placement.js";
import type { Notice, TrainsLook } from "../core/status.js";

export type ToWorker =
  /** `simulate` names a scenario of src/dev/simulation.ts; ignored in the published site. */
  | { type: "start"; visible: boolean; simulate: string | null }
  | { type: "visibility"; visible: boolean }
  /** Asks for the requests of the worker, to measure the first load. */
  | { type: "requests" };

export interface StateMessage {
  type: "state";
  /** Null until the first answer. */
  offsetMs: number | null;
  feedTs: number | null;
  notice: Notice | null;
  look: TrainsLook;
  stillAt: number | null;
  /** Only when the trains have changed. */
  fleet?: FleetMessage;
}

export type FromWorker =
  | { type: "tracks"; tracks: Tracks }
  | { type: "stations"; stations: Stations }
  /** Only when they are new. */
  | { type: "alerts"; feed: AlertsFeed | null }
  | { type: "requests"; originMs: number; entries: LoadEntry[] }
  | StateMessage;

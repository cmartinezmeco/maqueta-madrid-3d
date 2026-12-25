/** Where the data come from: our own server, or a simulation in development. */
import type { Stations } from "../core/card.js";
import type { LngLat } from "../core/camera.js";
import type { Tracks } from "../core/placement.js";
import type { Reading } from "../core/reading.js";
import type { ScheduleDay, ScheduleIndex } from "../core/schedule.js";
import { decodePast, decodeReading } from "./decode.js";

export interface Source {
  tracks(): Promise<Tracks>;
  outline(): Promise<LngLat[]>;
  stations(): Promise<Stations>;
  scheduleIndex(): Promise<ScheduleIndex>;
  scheduleDay(date: string): Promise<ScheduleDay>;
  /** Rejects with Unreachable if the server could not be reached. */
  snapshot(): Promise<Reading>;
  /** The readings of the minutes before, oldest first, so that the trains are already moving (RF-40). */
  past(): Promise<Reading[]>;
}

/** The request did not get to the server, or took too long. */
export class Unreachable extends Error {}

const LIMIT_MS = 10_000;
/** The past is only for a better start: the trains do not wait for long for it. */
const PAST_LIMIT_MS = 1_500;

async function get(path: string, limitMs = LIMIT_MS): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(path, { signal: AbortSignal.timeout(limitMs) });
  } catch (error) {
    throw new Unreachable(String(error));
  }
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response;
}

async function body<T>(read: Promise<T>): Promise<T> {
  try {
    return await read;
  } catch (error) {
    if (error instanceof SyntaxError) throw error; // it arrived, but it is not JSON
    throw new Unreachable(String(error)); // cut halfway
  }
}

const bytes = async (response: Response) => new Uint8Array(await body(response.arrayBuffer()));
const json = async <T>(path: string): Promise<T> => body((await get(path)).json() as Promise<T>);

export const server: Source = {
  tracks: () => json<Tracks>("/tracks.json"),
  outline: async () => (await json<{ geometry: { coordinates: LngLat[][] } }>("/outline.json")).geometry.coordinates[0],
  stations: async () => (await json<{ stops: Stations }>("/schedule/stops.json")).stops,
  scheduleIndex: () => json("/schedule/index.json"),
  scheduleDay: (date) => json(`/schedule/${date}.json`),
  snapshot: async () => decodeReading(await bytes(await get("/api/snapshot"))),
  past: async () => decodePast(await bytes(await get("/api/recent", PAST_LIMIT_MS))),
};

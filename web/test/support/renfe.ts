/** Real Renfe samples (test/fixtures/renfe) in the shape the core functions read. */
import G from "gtfs-realtime-bindings";
import { correctDelay, type TripStatus } from "../../src/core/delays.js";
import type { Vehicle, VehicleStatus } from "../../src/core/madrid.js";
import type { ScheduleDay } from "../../src/core/schedule.js";
import normalText from "../../../test/fixtures/renfe/madrid-20261109T1419Z-30min.json?raw";
import strikeText from "../../../test/fixtures/renfe/madrid-20261110T0708Z-3min.json?raw";

const files = import.meta.glob<string>("../../../test/fixtures/renfe/*.pb", {
  query: "?inline",
  import: "default",
  eager: true,
});

export function fixtureBytes(name: string): Uint8Array {
  const file = Object.entries(files).find(([path]) => path.endsWith(`/${name}`));
  if (!file) throw new Error(`no fixture ${name}`);
  const base64 = file[1].slice(file[1].indexOf(",") + 1);
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

export const decodeFixture = (name: string) => G.transit_realtime.FeedMessage.decode(fixtureBytes(name));

interface WindowFile {
  schedule: ScheduleDay;
  snapshots: {
    ts: number;
    vehicles: [string, number | null, number | null, VehicleStatus, string][];
    delays: [string, number | null, string, string[]][] | null;
  }[];
}

function readWindow(text: string) {
  const file = JSON.parse(text) as WindowFile;
  return {
    schedule: file.schedule,
    snapshots: file.snapshots.map((snapshot) => ({
      ts: snapshot.ts,
      vehicles: snapshot.vehicles.map(
        ([tripId, lat, lon, status, stopId]): Vehicle => ({
          tripId,
          position: lat === null || lon === null ? null : { lat, lon },
          status,
          stopId,
        }),
      ),
      trips:
        snapshot.delays &&
        new Map<string, TripStatus>(
          snapshot.delays.map(([id, delayS, relationship, skipped]) => [
            id,
            { delayS: delayS === null ? null : correctDelay(delayS), canceled: relationship === "CANCELED", skipped },
          ]),
        ),
    })),
  };
}

// Both built by tools/fixtures/build_window.py.
/** Half an hour of the afternoon of 09/11/2026, a normal Monday. */
export const REAL_WINDOW = readWindow(normalText);
/** The strike of 10/11/2026, from 08:08 to 08:11: the first trains of the day appear. */
export const STRIKE_WINDOW = readWindow(strikeText);

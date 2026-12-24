/** The published tracks and outline, and a tiny straight network to build cases by hand. */
import outlineText from "../../../workers/web/static/outline.json?raw";
import tracksText from "../../../workers/web/static/tracks.json?raw";
import type { LngLat } from "../../src/core/camera.js";
import type { Route, Tracks } from "../../src/core/placement.js";
import type { ScheduleDay, Trip } from "../../src/core/schedule.js";

export const REAL_TRACKS = JSON.parse(tracksText) as Tracks;
export const REAL_OUTLINE = JSON.parse(outlineText).geometry.coordinates[0] as LngLat[];

/** One thousandth of a degree of latitude, in metres. */
export const STEP_M = 111.32;
const LON = -3.7;
const LAT = 40.4;

/** A point `metres` north of the first station, on the straight network. */
export const north = (metres: number, eastM = 0) => ({
  lon: LON + eastM / (111_320 * Math.cos((LAT * Math.PI) / 180)),
  lat: LAT + metres / 111_320,
});

/** A straight route going north (or south if the positions decrease). The real track is 10 m to the east. */
export function straightRoute(line: string, stations: [stop: string, metres: number][]): Route {
  const first = stations[0][1];
  const at = (eastM: number) => ({
    coords: stations.map(([, metres]) => [north(metres, eastM).lon, north(metres, eastM).lat] as LngLat),
    m: stations.map(([, metres]) => Math.abs(metres - first)),
    stations: stations.map(([stop, metres]) => ({ stop, m: Math.abs(metres - first) })),
  });
  return { line, renfe: at(0), real: { ...at(10), tunnels: [] } };
}

/** A square model that holds the straight network from `south` to `northM`. */
export function squareOutline(south: number, northM: number): LngLat[] {
  const a = north(south, -5000);
  const b = north(northM, 5000);
  return [
    [a.lon, a.lat],
    [b.lon, a.lat],
    [b.lon, b.lat],
    [a.lon, b.lat],
    [a.lon, a.lat],
  ];
}

export function trip(id: string, line: string, stops: [stop: string, arrival: number, departure?: number][]): Trip {
  return {
    id,
    line,
    shape: null,
    to: stops[stops.length - 1][0],
    stops: stops.map(([stop, arrival, departure]) => [stop, arrival, departure ?? arrival]),
  };
}

export const day = (baseUtc: number, trips: Trip[]): ScheduleDay => ({ date: "2026-11-09", baseUtc, services: [], trips });

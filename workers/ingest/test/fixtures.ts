import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (name: string) =>
  new Uint8Array(readFileSync(fileURLToPath(new URL(`../../../test/fixtures/renfe/${name}`, import.meta.url).href)));

/** Real snapshots captured on 9 and 10 November 2026. */
export const POSITIONS = read("vehicle_positions-20261109T081808Z.pb");
export const TRIPS = read("trip_updates-20261109T082642Z.pb");
export const ALERTS = read("alerts-20261109T082627Z.pb");
/** Night snapshot: a header and no entities. */
export const NIGHT_POSITIONS = read("vehicle_positions-20261110T023939Z.pb");
/** Header timestamp of POSITIONS, decoded by hand from its first bytes. */
export const POSITIONS_TS = 1794212283;

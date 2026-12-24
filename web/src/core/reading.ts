/** What one answer of /api/snapshot says, ready for the train logic. */
import type { TripStatus } from "./delays.js";
import type { Vehicle } from "./madrid.js";

export interface Reading {
  /** Server clock when it built the answer. */
  serverTimeMs: number;
  /** Null when the server has no positions stored. */
  positions: { ts: number; vehicles: Vehicle[] } | null;
  /** Null when the trips feed is missing or cannot be read: the last known delays stay. */
  trips: Map<string, TripStatus> | null;
}

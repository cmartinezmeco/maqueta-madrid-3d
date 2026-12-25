/**
 * Decodes the answer of /api/snapshot, with the feeds as Renfe published
 * them. It is slow on a phone (about 45 ms), so it runs in the Web Worker.
 */
import G from "gtfs-realtime-bindings";
import { decodeRecent, decodeSnapshot } from "../../../workers/web/src/snapshotFormat.js";
import { readAlerts, type AlertsFeed } from "../core/alerts.js";
import { tripStatuses } from "../core/delays.js";
import { madridVehicles } from "../core/madrid.js";
import type { Reading } from "../core/reading.js";

const entities = (body: Uint8Array) => G.transit_realtime.FeedMessage.decode(body).entity;

/** Throws if the answer or its positions cannot be read. */
export function decodeReading(data: Uint8Array): Reading {
  const { header, bodies } = decodeSnapshot(data);
  const { positions, trips, alerts } = header.feeds;
  let statuses: Reading["trips"] = null;
  if (trips && bodies.trips) {
    try {
      statuses = tripStatuses(entities(bodies.trips));
    } catch {
      // The trains can still be shown without the news about their delays.
    }
  }
  let alertsFeed: AlertsFeed | null = null;
  if (alerts && bodies.alerts) {
    try {
      alertsFeed = { ts: alerts.sourceTs, alerts: readAlerts(entities(bodies.alerts)) };
    } catch {
      // The panel will say that they are not available.
    }
  }
  return {
    serverTimeMs: header.serverTimeMs,
    positions: positions && bodies.positions ? { ts: positions.sourceTs, vehicles: madridVehicles(entities(bodies.positions)) } : null,
    trips: statuses,
    ...(statuses && { tripsTs: trips!.sourceTs }),
    alerts: alertsFeed,
  };
}

/** Decodes the answer of /api/recent. Each reading counts from when the server had it. */
export function decodePast(data: Uint8Array): Reading[] {
  return decodeRecent(data).map(({ sourceTs, fetchedAtMs, body }) => ({
    serverTimeMs: fetchedAtMs,
    positions: { ts: sourceTs, vehicles: madridVehicles(entities(body)) },
    trips: null,
  }));
}

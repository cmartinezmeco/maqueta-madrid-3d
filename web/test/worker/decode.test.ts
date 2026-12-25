import { describe, expect, it } from "vitest";
import { encodeRecent, encodeSnapshot } from "../../../workers/web/src/snapshotFormat.js";
import { decodePast, decodeReading } from "../../src/worker/decode.js";
import { fixtureBytes } from "../support/renfe.js";

const feed = (body: Uint8Array, sourceTs: number) => ({ body, sourceTs, fetchedAtMs: (sourceTs + 5) * 1000 });
const positions = feed(fixtureBytes("vehicle_positions-20261109T081808Z.pb"), 1_794_212_270);
const trips = feed(fixtureBytes("trip_updates-20261109T082642Z.pb"), 1_794_212_780);

describe("decodeReading", () => {
  it("reads the Madrid trains and their delays from the answer of the server", () => {
    const reading = decodeReading(encodeSnapshot(1_794_212_290_000, { positions, trips, alerts: null }));
    expect(reading.serverTimeMs).toBe(1_794_212_290_000);
    expect(reading.positions!.ts).toBe(1_794_212_270);
    expect(reading.positions!.vehicles.length).toBeGreaterThan(50);
    expect(reading.positions!.vehicles.every(({ tripId }) => tripId.startsWith("10"))).toBe(true);
    expect(reading.trips!.size).toBeGreaterThan(50);
  });

  it("reads an empty feed, as at night, as no trains and not as an error", () => {
    const night = feed(fixtureBytes("vehicle_positions-20261110T023939Z.pb"), 1_794_278_377);
    expect(decodeReading(encodeSnapshot(1_794_278_400_000, { positions: night, trips: null, alerts: null }))).toEqual({
      serverTimeMs: 1_794_278_400_000, positions: { ts: 1_794_278_377, vehicles: [] }, trips: null, alerts: null,
    });
  });

  it("reads the alerts, and gives none if they are broken", () => {
    const alerts = feed(fixtureBytes("alerts-20261109T082627Z.pb"), 1_794_212_780);
    const read = decodeReading(encodeSnapshot(0, { positions, trips, alerts }));
    expect(read.alerts!.ts).toBe(1_794_212_780);
    expect(read.alerts!.alerts.length).toBeGreaterThan(0);
    expect(read.tripsTs).toBe(1_794_212_780);
    expect(decodeReading(encodeSnapshot(0, { positions, trips, alerts: feed(new Uint8Array([255, 255]), 1) })).alerts).toBeNull();
  });

  it("goes on without the delays if the trips feed is broken", () => {
    const broken = feed(new Uint8Array([255, 255, 255]), 1);
    const reading = decodeReading(encodeSnapshot(0, { positions, trips: broken, alerts: null }));
    expect(reading.trips).toBeNull();
    expect(reading.positions).not.toBeNull();
  });

  it("fails with something that is not a snapshot", () => {
    expect(() => decodeReading(new TextEncoder().encode("<!doctype html><title>Error</title>"))).toThrow();
  });
});

it("reads the earlier positions, each at the moment the server had it", () => {
  const night = feed(fixtureBytes("vehicle_positions-20261110T023939Z.pb"), 1_794_278_377);
  const past = decodePast(encodeRecent([positions, night]));
  expect(past.map(({ serverTimeMs, trips }) => [serverTimeMs, trips])).toEqual([[1_794_212_275_000, null], [1_794_278_382_000, null]]);
  expect(past[0].positions!.ts).toBe(1_794_212_270);
  expect(past[0].positions!.vehicles.length).toBeGreaterThan(50);
  expect(past[1].positions!.vehicles).toEqual([]);
  expect(decodePast(encodeRecent([]))).toEqual([]);
});

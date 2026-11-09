import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import G from "gtfs-realtime-bindings";
import { describe, expect, it } from "vitest";
import { buildSnapshot, isMadrid, lineOf, normalizeDelay } from "../src/snapshot.js";

const { FeedMessage } = G.transit_realtime;
const fixture = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../../test/fixtures/renfe/${name}`, import.meta.url)));

const POSITIONS = fixture("vehicle_positions-20261109T081808Z.pb");
const TRIPS = fixture("trip_updates-20261109T082642Z.pb");
const ALERTS = fixture("alerts-20261109T082627Z.pb");
const NOW = 1794212300;

function encode(message: object): Uint8Array {
  return FeedMessage.encode(FeedMessage.fromObject(message)).finish();
}

describe("helpers", () => {
  it("recognises the Madrid area by its prefix, ignoring padding", () => {
    expect(isMadrid("1012L27429C4b")).toBe(true);
    expect(isMadrid("  10T0001C1  ")).toBe(true);
    expect(isMadrid("3012L23521C1")).toBe(false);
    expect(isMadrid("")).toBe(false);
    expect(isMadrid(undefined)).toBe(false);
  });

  it("extracts the line from trip and route ids", () => {
    expect(lineOf("1012L27429C4b")).toBe("C4b");
    expect(lineOf("10T0001C1  ")).toBe("C1");
    expect(lineOf("10T0003C10")).toBe("C10");
    expect(lineOf("XYZ")).toBeNull();
  });

  it("folds delays that carry a whole day of error back into range", () => {
    expect(normalizeDelay(60)).toBe(60);
    expect(normalizeDelay(-86280)).toBe(120); // seen in the real feed: date 24 h off
    expect(normalizeDelay(86430)).toBe(30);
    expect(normalizeDelay(-300)).toBe(-300);
  });
});

describe("buildSnapshot with real feeds", () => {
  const snapshot = buildSnapshot({ positions: POSITIONS, trips: TRIPS, alerts: ALERTS }, NOW);

  it("keeps only Madrid trains with their position", () => {
    expect(snapshot.trains).toHaveLength(77);
    for (const train of snapshot.trains) {
      expect(train.line).toMatch(/^C\d+[a-z]?$/);
      expect(train.lat).toBeGreaterThan(39.5);
      expect(train.lat).toBeLessThan(41.5);
    }
  });

  it("converts 64-bit timestamps and enum values", () => {
    const train = snapshot.trains.find((t) => t.id === "27429");
    expect(train).toEqual({
      id: "27429",
      line: "C4b",
      lat: 40.35268,
      lon: -3.68407,
      ts: 1794212282,
      status: "INCOMING_AT",
      stopId: "60100",
      delay: 240, // from the trip updates fixture, checked against the Python decoder
    });
    expect(snapshot.source.positions).toBe(1794212283);
  });

  it("keeps the Madrid alerts with their lines and Spanish text", () => {
    expect(snapshot.alerts.map((a) => a.id).sort()).toEqual(
      ["AVISO_467462", "AVISO_483553", "AVISO_524822", "AVISO_524867", "AVISO_525045"],
    );
    const strike = snapshot.alerts.find((a) => a.id === "AVISO_524867")!;
    expect(strike.lines).toContain("C1");
    expect(strike.text).toMatch(/huelga/);
  });

  it("stays well below the 200 KB size limit", () => {
    expect(new TextEncoder().encode(JSON.stringify(snapshot)).length).toBeLessThan(200_000);
  });
});

describe("buildSnapshot edge cases", () => {
  it("handles missing feeds", () => {
    const snapshot = buildSnapshot({}, NOW);
    expect(snapshot).toMatchObject({ v: 1, generatedAt: NOW, trains: [], alerts: [] });
    expect(snapshot.source).toEqual({ positions: null, trips: null, alerts: null });
  });

  it("joins delays from trip updates, trims padding and skips trains without position", () => {
    const header = { gtfsRealtimeVersion: "2.0", timestamp: 100 };
    const positions = encode({
      header,
      entity: [
        { id: "a", vehicle: { trip: { tripId: " 1012L00001C1 " }, vehicle: { id: " 1 " }, timestamp: 99,
          position: { latitude: 40.4, longitude: -3.7 }, stopId: " 18000 ", currentStatus: 1 } },
        { id: "b", vehicle: { trip: { tripId: "1012L00002C5" }, vehicle: { id: "2" }, timestamp: 99 } },
        { id: "c", vehicle: { trip: { tripId: "4012L00003C6" }, vehicle: { id: "3" }, timestamp: 99,
          position: { latitude: 39.4, longitude: -0.3 } } },
      ],
    });
    const trips = encode({
      header,
      entity: [{ id: "t", tripUpdate: { trip: { tripId: "1012L00001C1" }, delay: -86280 } }],
    });
    const snapshot = buildSnapshot({ positions, trips }, NOW);
    expect(snapshot.trains).toEqual([
      { id: "1", line: "C1", lat: 40.4, lon: -3.7, ts: 99, status: "STOPPED_AT", stopId: "18000", delay: 120 },
    ]);
  });

  it("uses the stop-level delay when the trip has none", () => {
    const header = { gtfsRealtimeVersion: "2.0", timestamp: 100 };
    const positions = encode({ header, entity: [{ id: "a", vehicle: { trip: { tripId: "1012L00001C1" },
      vehicle: { id: "1" }, position: { latitude: 40.4, longitude: -3.7 } } }] });
    const trips = encode({ header, entity: [{ id: "t", tripUpdate: { trip: { tripId: "1012L00001C1" },
      stopTimeUpdate: [{ stopId: "1", arrival: { delay: 240 } }] } }] });
    expect(buildSnapshot({ positions, trips }, NOW).trains[0].delay).toBe(240);
  });

  it("throws on an undecodable feed so the caller can keep the last good snapshot", () => {
    const garbage = new TextEncoder().encode("<html>Service Unavailable</html>");
    expect(() => buildSnapshot({ positions: garbage }, NOW)).toThrow();
  });
});

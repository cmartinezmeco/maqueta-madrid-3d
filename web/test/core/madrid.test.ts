import { describe, expect, it } from "vitest";
import { isMadrid, madridVehicles } from "../../src/core/madrid.js";
import { decodeFixture } from "../support/renfe.js";

const count = (name: string) => madridVehicles(decodeFixture(name).entity).length;

describe("madridVehicles on real feeds", () => {
  it("keeps only the Madrid trains of a normal morning", () => {
    const message = decodeFixture("vehicle_positions-20261109T081808Z.pb");
    const vehicles = madridVehicles(message.entity);
    expect(vehicles.length).toBeGreaterThan(50);
    expect(vehicles.length).toBeLessThan(message.entity.length / 2);
    expect(vehicles.every((v) => v.tripId.startsWith("10"))).toBe(true);
    const placed = vehicles.filter((v) => v.position);
    expect(placed.every((v) => Math.abs(v.position!.lat - 40.4) < 1 && Math.abs(v.position!.lon + 3.7) < 1)).toBe(true);
    expect(new Set(vehicles.map((v) => v.status)).size).toBe(3);
  });

  it("finds none at night", () => {
    expect(count("vehicle_positions-20261110T023939Z.pb")).toBe(0);
  });

  it("follows the strike of 10/11/2026: none at 08:06, the first at 08:09, few at 09:41", () => {
    expect(count("vehicle_positions-20261110T070654Z.pb")).toBe(0);
    expect(count("vehicle_positions-20261110T070909Z.pb")).toBe(36);
    expect(count("vehicle_positions-20261110T084154Z.pb")).toBe(16);
  });
});

describe("madridVehicles on built entities", () => {
  const position = { latitude: 40.4, longitude: -3.7 };

  it("trims identifiers and accepts the prefix in the trip or in the route", () => {
    const vehicles = madridVehicles([
      { vehicle: { trip: { tripId: " 1012L1C3 " }, position, currentStatus: 1, stopId: " 18000 " } },
      { vehicle: { trip: { tripId: "X1", routeId: "10T0001C1" }, position } },
      { vehicle: { trip: { tripId: "3013M1C1", routeId: "30T1" }, position } },
    ]);
    expect(vehicles).toEqual([
      { tripId: "1012L1C3", position: { lon: -3.7, lat: 40.4 }, status: "STOPPED_AT", stopId: "18000" },
      { tripId: "X1", position: { lon: -3.7, lat: 40.4 }, status: "IN_TRANSIT_TO", stopId: null },
    ]);
  });

  it("leaves out entities without a trip and marks missing coordinates", () => {
    const vehicles = madridVehicles([
      {},
      { vehicle: { position } },
      { vehicle: { trip: { tripId: "1012L1C3" } } },
      { vehicle: { trip: { tripId: "1012L2C3" }, position: { latitude: 0, longitude: 0 } } },
    ]);
    expect(vehicles.map((v) => [v.tripId, v.position])).toEqual([
      ["1012L1C3", null],
      ["1012L2C3", null],
    ]);
  });

  it("does not take a missing identifier for a Madrid one", () => {
    expect([isMadrid(null), isMadrid(undefined), isMadrid(""), isMadrid(" 10T")]).toEqual([false, false, false, true]);
  });
});

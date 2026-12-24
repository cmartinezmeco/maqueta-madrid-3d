import { describe, expect, it } from "vitest";
import { correctDelay, tripStatuses } from "../../src/core/delays.js";
import { decodeFixture } from "../support/renfe.js";

describe("correctDelay", () => {
  it("leaves normal delays as they are", () => {
    expect([0, 180, -60, 5280].map(correctDelay)).toEqual([0, 180, -60, 5280]);
  });

  it("brings a delay that is a day off back to the same day (RF-18)", () => {
    expect(correctDelay(-86_280)).toBe(120);
    expect(correctDelay(86_280)).toBe(-120);
    expect(correctDelay(-86_460)).toBe(-60);
  });

  it("treats a delay that is still impossible as unknown", () => {
    expect(correctDelay(-43_980)).toBeNull();
    expect(correctDelay(-40_920)).toBeNull();
  });
});

describe("tripStatuses", () => {
  it("reads the delays of a real feed, only for Madrid", () => {
    const statuses = tripStatuses(decodeFixture("trip_updates-20261109T082642Z.pb").entity);
    expect(statuses.size).toBeGreaterThan(50);
    expect([...statuses.keys()].every((id) => id.startsWith("10"))).toBe(true);
    const delays = [...statuses.values()].map((s) => s.delayS).filter((d) => d !== null);
    expect(delays.length).toBeGreaterThan(50);
  });

  it("corrects a real delay sent a day off: −85800 s is 10 minutes late", () => {
    const statuses = tripStatuses(decodeFixture("trip_updates-20261109T225139Z.pb").entity);
    expect(statuses.get("1012L19940C1")?.delayS).toBe(600);
  });

  it("tells no delay from a delay of 0, and reads cancellations and skipped stops", () => {
    const statuses = tripStatuses([
      { tripUpdate: { trip: { tripId: "1012L1C3 " }, delay: 0 } },
      { tripUpdate: { trip: { tripId: "1012L2C3", scheduleRelationship: 3 } } },
      {
        tripUpdate: {
          trip: { tripId: "1012L3C3" },
          stopTimeUpdate: [{ stopId: "18000", arrival: { delay: 60 } }, { stopId: "17000 ", scheduleRelationship: 1 }],
        },
      },
      { tripUpdate: { trip: { tripId: "3013M1C1" }, delay: 60 } },
    ]);
    expect(Object.fromEntries(statuses)).toEqual({
      "1012L1C3": { delayS: 0, canceled: false, skipped: [] },
      "1012L2C3": { delayS: null, canceled: true, skipped: [] },
      "1012L3C3": { delayS: 60, canceled: false, skipped: ["17000"] },
    });
  });
});

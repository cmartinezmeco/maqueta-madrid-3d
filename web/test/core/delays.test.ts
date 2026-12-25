import { describe, expect, it } from "vitest";
import { correctDelay, tripStatuses, withDelay } from "../../src/core/delays.js";
import { decodeFixture } from "../support/renfe.js";
import { trip } from "../support/tracks.js";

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

  it("reads when Renfe expects each train at its next stop, the only news about delays since December", () => {
    const statuses = [...tripStatuses(decodeFixture("trip_updates-20261225T114541Z.pb").entity).values()].filter(({ canceled }) => !canceled);
    expect(statuses.length).toBeGreaterThan(50);
    expect(statuses.every(({ delayS, expected }) => delayS === null && !!expected)).toBe(true);
  });

  it("leaves out the stops the train skips when looking for the next one", () => {
    const [status] = tripStatuses([
      {
        tripUpdate: {
          trip: { tripId: "1012L1C3" },
          stopTimeUpdate: [{ stopId: "17000", scheduleRelationship: 1, arrival: { time: 50 } }, { stopId: "18000 ", arrival: { time: 100 } }],
        },
      },
    ]).values();
    expect(status.expected).toEqual({ stopId: "18000", at: 100 });
  });
});

describe("withDelay", () => {
  const DAY = 1_000_000;
  const one = trip("10T", "C1", [["A", 0], ["B", 600], ["C", 1200]]);
  const expecting = (stopId: string, at: number, delayS: number | null = null) =>
    withDelay({ delayS, canceled: false, skipped: [], expected: { stopId, at } }, one, DAY).delayS;

  it("is what Renfe expects at the next stop less what the schedule says", () => {
    expect(expecting("B", DAY + 780)).toBe(180);
    expect(expecting("C", DAY + 1140)).toBe(-60);
    expect(expecting("B", DAY + 600)).toBe(0);
  });

  it("keeps the delay Renfe gives, and corrects or drops the impossible ones", () => {
    expect(expecting("B", DAY + 780, 60)).toBe(60);
    expect(expecting("B", DAY + 780 - 86_400)).toBe(180);
    expect(expecting("B", DAY + 780 + 43_200)).toBeNull();
  });

  it("is unknown at a stop that is not in the trip, or without a time", () => {
    expect(expecting("Z", DAY + 780)).toBeNull();
    expect(withDelay({ delayS: null, canceled: false, skipped: [] }, one, DAY)).toEqual({ delayS: null, canceled: false, skipped: [] });
  });
});

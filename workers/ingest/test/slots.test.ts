import { describe, expect, it } from "vitest";
import { feedsForSlot, slotFromEnv } from "../src/slot.js";

describe("slotFromEnv", () => {
  it("reads the slot and the target second of each ingestion Worker", () => {
    expect(slotFromEnv({ SLOT: "0", TARGET_SECOND: "42" })).toEqual({ slot: 0, targetSecond: 42 });
    expect(slotFromEnv({ SLOT: "1", TARGET_SECOND: "2" })).toEqual({ slot: 1, targetSecond: 2 });
    expect(slotFromEnv({ SLOT: "2", TARGET_SECOND: "22" })).toEqual({ slot: 2, targetSecond: 22 });
  });

  it("refuses a missing or wrong slot instead of guessing", () => {
    for (const value of [undefined, "", "3", "-1", "1.5", "a"]) {
      expect(() => slotFromEnv({ SLOT: value, TARGET_SECOND: "2" })).toThrow("SLOT");
    }
  });

  it("refuses a missing or wrong target second", () => {
    for (const value of [undefined, "", "60", "-1", "2.5", "x"]) {
      expect(() => slotFromEnv({ SLOT: "0", TARGET_SECOND: value })).toThrow("TARGET_SECOND");
    }
  });
});

describe("feedsForSlot", () => {
  it("downloads alerts once a minute, in slot 0, and the other feeds in every slot", () => {
    expect(feedsForSlot(0)).toEqual(["positions", "trips", "alerts"]);
    expect(feedsForSlot(1)).toEqual(["positions", "trips"]);
    expect(feedsForSlot(2)).toEqual(["positions", "trips"]);
  });
});

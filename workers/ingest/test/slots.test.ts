import { describe, expect, it } from "vitest";
import { slotFromEnv } from "../src/slot.js";

describe("slotFromEnv", () => {
  it("reads the slot of each ingestion Worker", () => {
    expect(slotFromEnv({ SLOT: "0" })).toBe(0);
    expect(slotFromEnv({ SLOT: "1" })).toBe(1);
    expect(slotFromEnv({ SLOT: "2" })).toBe(2);
  });

  it("refuses a missing or wrong slot instead of guessing", () => {
    for (const value of [undefined, "", "3", "-1", "1.5", "a"]) {
      expect(() => slotFromEnv({ SLOT: value })).toThrow("SLOT");
    }
  });
});

import { describe, expect, it } from "vitest";
import { fromBase64, toBase64 } from "../src/base64.js";
import { ALERTS, POSITIONS } from "./fixtures.js";

describe("toBase64 / fromBase64", () => {
  it("round-trips the real feeds byte for byte", () => {
    for (const feed of [POSITIONS, ALERTS]) {
      expect(fromBase64(toBase64(feed))).toEqual(feed);
    }
  });

  it("matches the standard encoding", () => {
    expect(toBase64(new TextEncoder().encode("Atocha"))).toBe("QXRvY2hh");
    expect(toBase64(new Uint8Array([0xfb, 0xff]))).toBe("+/8=");
  });

  it("handles every byte value and sizes around the internal chunk", () => {
    for (const size of [0, 1, 2, 3, 0x8000 - 1, 0x8000, 0x8000 + 1, 100_000]) {
      const bytes = new Uint8Array(size).map((_, i) => (i * 37 + 11) % 256);
      expect(fromBase64(toBase64(bytes))).toEqual(bytes);
    }
  });

  it("rejects text that is not base64", () => {
    expect(() => fromBase64("not base64!")).toThrow();
  });
});

import { describe, expect, it } from "vitest";
import { readHeaderTimestamp } from "../src/header.js";
import { ALERTS, NIGHT_POSITIONS, POSITIONS, POSITIONS_TS, TRIPS } from "./fixtures.js";
import { bytes, field, text, varint } from "./protobuf.js";

describe("readHeaderTimestamp", () => {
  it("reads the real snapshots", () => {
    expect(readHeaderTimestamp(POSITIONS)).toBe(POSITIONS_TS);
    for (const feed of [TRIPS, ALERTS, NIGHT_POSITIONS]) {
      expect(readHeaderTimestamp(feed)).toBeGreaterThan(1_790_000_000);
    }
  });

  it("returns null for empty, truncated or headerless input", () => {
    expect(readHeaderTimestamp(new Uint8Array())).toBeNull();
    expect(readHeaderTimestamp(POSITIONS.subarray(0, 6))).toBeNull();
    expect(readHeaderTimestamp(bytes(field(2, 2, field(1, 2, text("id")))))).toBeNull();
    expect(readHeaderTimestamp(bytes(field(1, 2, field(1, 2, text("2.0")))))).toBeNull();
  });

  it("skips unknown fields of every wire type", () => {
    const header = [
      ...field(1, 2, text("2.0")),
      ...field(9, 1, new Array(8).fill(0)),
      ...field(10, 5, new Array(4).fill(0)),
      ...field(2, 0, varint(0)),
      ...field(3, 0, varint(1700000000)),
    ];
    expect(readHeaderTimestamp(bytes(field(7, 0, varint(5)), field(1, 2, header), field(2, 2, text("x"))))).toBe(
      1700000000,
    );
  });

  it("does not throw on garbage", () => {
    expect(readHeaderTimestamp(new Uint8Array(text("<html>Service Unavailable</html>")))).toBeNull();
    expect(readHeaderTimestamp(new Uint8Array(20).fill(0xff))).toBeNull();
  });

  it("handles timestamps beyond 32 bits", () => {
    expect(readHeaderTimestamp(bytes(field(1, 2, field(3, 0, varint(2 ** 40 + 7)))))).toBe(2 ** 40 + 7);
  });
});

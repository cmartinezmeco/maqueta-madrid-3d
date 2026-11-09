import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readHeaderTimestamp } from "../src/header.js";
import { checkFeed } from "../src/passthrough.js";

const POSITIONS = readFileSync(
  fileURLToPath(new URL("../../test/fixtures/renfe/vehicle_positions-20261109T081808Z.pb", import.meta.url)),
);
const TS = 1794212283; // decoded by hand from the first bytes of the capture

const varint = (n: number): number[] => {
  const out: number[] = [];
  do {
    let byte = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) byte |= 0x80;
    out.push(byte);
  } while (n > 0);
  return out;
};
const field = (num: number, wire: number, payload: number[]) =>
  wire === 2 ? [...varint((num << 3) | wire), ...varint(payload.length), ...payload] : [...varint((num << 3) | wire), ...payload];
const bytes = (...parts: number[][]) => new Uint8Array(parts.flat());
const text = (s: string) => [...new TextEncoder().encode(s)];

describe("readHeaderTimestamp", () => {
  it("reads the real snapshot", () => {
    expect(readHeaderTimestamp(POSITIONS)).toBe(TS);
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
    expect(readHeaderTimestamp(bytes(field(7, 0, varint(5)), field(1, 2, header), field(2, 2, text("x"))))).toBe(1700000000);
  });

  it("does not throw on garbage", () => {
    expect(readHeaderTimestamp(new Uint8Array(text("<html>Service Unavailable</html>")))).toBeNull();
    expect(readHeaderTimestamp(new Uint8Array(20).fill(0xff))).toBeNull();
  });

  it("handles timestamps beyond 32 bits", () => {
    expect(readHeaderTimestamp(bytes(field(1, 2, field(3, 0, varint(2 ** 40 + 7)))))).toBe(2 ** 40 + 7);
  });
});

describe("checkFeed", () => {
  it("publishes a new readable feed untouched", () => {
    const result = checkFeed(POSITIONS, TS - 20, TS + 5);
    expect(result).toEqual({ publish: true, reason: "new", sourceTs: TS, size: POSITIONS.length });
  });

  it("publishes the first feed when there is no previous one", () => {
    expect(checkFeed(POSITIONS, null, TS + 5).publish).toBe(true);
  });

  it("skips a feed that has not been republished", () => {
    expect(checkFeed(POSITIONS, TS, TS + 5)).toMatchObject({ publish: false, reason: "unchanged" });
  });

  it("refuses unreadable feeds, timestamps going backwards and timestamps in the future", () => {
    expect(checkFeed(new Uint8Array(), null, TS)).toMatchObject({ publish: false, reason: "unreadable" });
    expect(checkFeed(POSITIONS, TS + 20, TS + 30)).toMatchObject({ publish: false, reason: "backwards" });
    expect(checkFeed(POSITIONS, null, TS - 120)).toMatchObject({ publish: false, reason: "future" });
  });

  it("tolerates small clock differences", () => {
    expect(checkFeed(POSITIONS, null, TS - 30).publish).toBe(true);
  });
});

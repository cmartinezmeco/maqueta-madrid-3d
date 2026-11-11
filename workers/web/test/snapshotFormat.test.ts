import { describe, expect, it } from "vitest";
import { decodeSnapshot, encodeSnapshot } from "../src/snapshotFormat.js";

const bytes = (...values: number[]) => new Uint8Array(values);
const NOW = Date.UTC(2026, 10, 11, 9, 30, 0);

describe("encodeSnapshot / decodeSnapshot", () => {
  it("returns the three feeds untouched, with their times and the server time", () => {
    const feeds = {
      positions: { body: bytes(1, 2, 3), sourceTs: 1_794_384_819, fetchedAtMs: NOW - 5_000 },
      trips: { body: bytes(4, 5), sourceTs: 1_794_384_818, fetchedAtMs: NOW - 5_000 },
      alerts: { body: bytes(6), sourceTs: 1_794_384_700, fetchedAtMs: NOW - 125_000 },
    };
    const decoded = decodeSnapshot(encodeSnapshot(NOW, feeds));
    expect(decoded.header).toEqual({
      v: 1,
      serverTimeMs: NOW,
      feeds: {
        positions: { sourceTs: 1_794_384_819, fetchedAtMs: NOW - 5_000, size: 3 },
        trips: { sourceTs: 1_794_384_818, fetchedAtMs: NOW - 5_000, size: 2 },
        alerts: { sourceTs: 1_794_384_700, fetchedAtMs: NOW - 125_000, size: 1 },
      },
    });
    expect(decoded.bodies.positions).toEqual(bytes(1, 2, 3));
    expect(decoded.bodies.trips).toEqual(bytes(4, 5));
    expect(decoded.bodies.alerts).toEqual(bytes(6));
  });

  it("marks a feed that has never been stored as missing", () => {
    const encoded = encodeSnapshot(NOW, {
      positions: { body: bytes(9, 9), sourceTs: 1, fetchedAtMs: NOW },
      trips: null,
      alerts: null,
    });
    const decoded = decodeSnapshot(encoded);
    expect(decoded.header.feeds.trips).toBeNull();
    expect(decoded.bodies.trips).toBeNull();
    expect(decoded.bodies.positions).toEqual(bytes(9, 9));
  });

  it("keeps an empty feed apart from a missing one", () => {
    const decoded = decodeSnapshot(
      encodeSnapshot(NOW, {
        positions: { body: new Uint8Array(), sourceTs: 1, fetchedAtMs: NOW },
        trips: null,
        alerts: null,
      }),
    );
    expect(decoded.bodies.positions).toEqual(new Uint8Array());
  });

  it("starts with the length of the JSON header, big-endian", () => {
    const encoded = encodeSnapshot(NOW, { positions: null, trips: null, alerts: null });
    const length = new DataView(encoded.buffer, encoded.byteOffset).getUint32(0);
    expect(length).toBe(encoded.length - 4);
    expect(JSON.parse(new TextDecoder().decode(encoded.subarray(4)))).toMatchObject({ v: 1 });
  });

  it("rejects truncated or foreign data", () => {
    const encoded = encodeSnapshot(NOW, {
      positions: { body: bytes(1, 2, 3), sourceTs: 1, fetchedAtMs: NOW },
      trips: null,
      alerts: null,
    });
    expect(() => decodeSnapshot(encoded.subarray(0, encoded.length - 1))).toThrow();
    expect(() => decodeSnapshot(encoded.subarray(0, 3))).toThrow();
    expect(() => decodeSnapshot(new TextEncoder().encode("<html>error</html>"))).toThrow();
  });
});

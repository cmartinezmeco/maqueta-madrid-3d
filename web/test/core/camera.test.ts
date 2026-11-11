import { describe, expect, it } from "vitest";
import { clampToOutline, isInside, LIMITS } from "../../src/core/camera.js";

type LngLat = [number, number];

/** A square standing in for the M-30 outline (closed ring, lon/lat). */
const RING: LngLat[] = [
  [-3.72, 40.40],
  [-3.66, 40.40],
  [-3.66, 40.45],
  [-3.72, 40.45],
  [-3.72, 40.40],
];

describe("isInside", () => {
  it("tells points inside the outline from points outside", () => {
    expect(isInside([-3.69, 40.42], RING)).toBe(true);
    expect(isInside([-3.75, 40.42], RING)).toBe(false);
    expect(isInside([-3.69, 40.46], RING)).toBe(false);
  });
});

describe("clampToOutline", () => {
  it("leaves a centre inside the model where it is", () => {
    expect(clampToOutline([-3.69, 40.42], RING)).toEqual([-3.69, 40.42]);
  });

  it("brings a centre outside back to the nearest point of the edge", () => {
    const [lon, lat] = clampToOutline([-3.75, 40.42], RING);
    expect(lon).toBeCloseTo(-3.72, 6);
    expect(lat).toBeCloseTo(40.42, 6);
  });

  it("handles corners", () => {
    const [lon, lat] = clampToOutline([-3.60, 40.50], RING);
    expect(lon).toBeCloseTo(-3.66, 6);
    expect(lat).toBeCloseTo(40.45, 6);
  });
});

describe("LIMITS", () => {
  it("keep the horizon out of sight and the buildings readable", () => {
    expect(LIMITS.maxPitch).toBeLessThanOrEqual(65);
    expect(LIMITS.maxZoom).toBeLessThanOrEqual(18);
  });
});

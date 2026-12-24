import { describe, expect, it } from "vitest";
import { clampToOutline, fitOutline, isAwayFromOverview, isInside, LIMITS } from "../../src/core/camera.js";
import { REAL_OUTLINE } from "../support/tracks.js";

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

describe("isAwayFromOverview", () => {
  const overview = { center: [-3.69, 40.42] as LngLat, zoom: 11.5, pitch: 38, bearing: -10 };

  it("is false at the overview and for tiny nudges", () => {
    expect(isAwayFromOverview(overview, overview)).toBe(false);
    expect(isAwayFromOverview({ ...overview, zoom: 11.6, bearing: -8 }, overview)).toBe(false);
  });

  it("is true after zooming, panning, turning or tilting the model", () => {
    expect(isAwayFromOverview({ ...overview, zoom: 12.5 }, overview)).toBe(true);
    expect(isAwayFromOverview({ ...overview, center: [-3.70, 40.42] }, overview)).toBe(true); // ~850 m
    expect(isAwayFromOverview({ ...overview, bearing: 40 }, overview)).toBe(true);
    expect(isAwayFromOverview({ ...overview, pitch: 60 }, overview)).toBe(true);
  });

  it("treats bearings across ±180° as close", () => {
    const north = { ...overview, bearing: 179 };
    expect(isAwayFromOverview({ ...north, bearing: -179 }, north)).toBe(false);
  });
});

describe("fitOutline", () => {
  const screen = { width: 384, height: 723 };
  const box = { left: 12, top: 84, right: 372, bottom: 651 };

  it("from above and straight, fills the width of the box and centres the outline in it", () => {
    const { center, zoom } = fitOutline(REAL_OUTLINE, screen, box, { pitch: 0, bearing: 0 });
    const lons = REAL_OUTLINE.map(([lon]) => lon);
    const pxPerDegree = (512 * 2 ** zoom) / 360;
    expect((Math.max(...lons) - Math.min(...lons)) * pxPerDegree).toBeCloseTo(360, 1);
    expect(center[0]).toBeCloseTo((Math.max(...lons) + Math.min(...lons)) / 2, 5);
    expect(isInside(center, REAL_OUTLINE)).toBe(true);
  });

  it("gets closer with a bigger screen, and fits the height on a wide one", () => {
    const view = { pitch: 38, bearing: -10 };
    const phone = fitOutline(REAL_OUTLINE, screen, box, view);
    const desktop = fitOutline(REAL_OUTLINE, { width: 1440, height: 900 }, { left: 12, top: 84, right: 1428, bottom: 828 }, view);
    expect(desktop.zoom).toBeGreaterThan(phone.zoom);
    expect(desktop.zoom).toBeLessThan(phone.zoom + 1);
    expect(phone).toMatchObject(view);
  });
});

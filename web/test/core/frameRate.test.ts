import { describe, expect, it } from "vitest";
import { isInside, LIMITS } from "../../src/core/camera.js";
import { cameraAt, formatFrameRate, frameRate, SESSION_S } from "../../src/core/frameRate.js";
import { REAL_OUTLINE } from "../support/tracks.js";

const OVERVIEW = { center: [-3.7, 40.43] as [number, number], zoom: 11.6, pitch: 38, bearing: -10 };
const every = (ms: number, count: number, from = 0) => Array.from({ length: count }, (_, i) => from + i * ms);

describe("cameraAt", () => {
  it("leaves the overview and comes back to it", () => {
    expect(cameraAt(0, OVERVIEW)).toEqual(OVERVIEW);
    expect(cameraAt(SESSION_S, OVERVIEW)).toEqual(OVERVIEW);
    expect(cameraAt(SESSION_S + 1, OVERVIEW)).toEqual(OVERVIEW);
  });

  it("stays over the model and within the limits of the visitor", () => {
    for (let second = 0; second <= SESSION_S; second += 0.1) {
      const { center, zoom, pitch } = cameraAt(second, OVERVIEW);
      expect(isInside(center, REAL_OUTLINE)).toBe(true);
      expect(zoom).toBeLessThanOrEqual(LIMITS.maxZoom);
      expect(pitch).toBeLessThanOrEqual(LIMITS.maxPitch);
    }
  });

  it("never stands still", () => {
    for (let second = 0; second < SESSION_S; second += 0.5) {
      expect(cameraAt(second, OVERVIEW)).not.toEqual(cameraAt(second + 0.05, OVERVIEW));
    }
  });
});

describe("frameRate", () => {
  it("is even when the frames are", () => {
    expect(frameRate(every(20, 751))).toEqual({ mean: 50, worst: 50, worstAtS: 0, longestMs: 20 });
  });

  it("finds the worst second and the longest pause", () => {
    // 50 fps for 5 s, a second at 10 fps and 5 s more at 50.
    const times = [...every(20, 250), ...every(100, 10, 5000), ...every(20, 251, 6000)];
    const rate = frameRate(times)!;
    expect(rate.worst).toBe(10);
    expect(rate.worstAtS).toBeCloseTo(5, 1);
    expect(rate.longestMs).toBe(100);
  });

  it("counts a stop of more than a second as nothing drawn", () => {
    expect(frameRate([...every(20, 100), ...every(20, 100, 3500)])!.worst).toBe(0);
  });

  it("needs at least a second", () => {
    expect(frameRate([])).toBeNull();
    expect(frameRate(every(20, 10))).toBeNull();
  });
});

it("formatFrameRate writes it the Spanish way", () => {
  const text = formatFrameRate({ mean: 41.23, worst: 28, worstAtS: 6.04, longestMs: 61.7 }, [20, 21], { width: 384, height: 723, pixelRatio: 1.5 });
  expect(text).toBe("Media: 41,2 fps\nPeor segundo: 28 fps (segundo 6,0)\nPausa más larga: 62 ms\nTrenes: 20,5 de media\nPantalla: 384×723 a ×1,50");
});

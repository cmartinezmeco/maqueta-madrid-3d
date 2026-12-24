import { expect, it } from "vitest";
import { framesPerSecond, metresPerPixel } from "../../src/core/pace.js";

const MADRID = 40.42;

it("knows the scale of the map", () => {
  expect(metresPerPixel(16, MADRID)).toBeCloseTo(0.91, 2);
  expect(metresPerPixel(11, MADRID)).toBeCloseTo(29.1, 1);
});

it("draws seldom from far away and smoothly close up", () => {
  expect(framesPerSecond(11.3, MADRID)).toBe(10);
  expect(framesPerSecond(13.5, MADRID)).toBeGreaterThan(10);
  expect(framesPerSecond(16, MADRID)).toBe(30);
});

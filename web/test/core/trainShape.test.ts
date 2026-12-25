import { describe, expect, it } from "vitest";
import { PathBuilder } from "../../src/core/placement.js";
import { onCar, trainCars } from "../../src/core/trainShape.js";
import { REAL_WINDOW } from "../support/renfe.js";
import { north, REAL_OUTLINE, REAL_TRACKS, squareOutline, straightRoute, trip } from "../support/tracks.js";

const line: [string, number][] = [["A", 0], ["B", 3000], ["C", 6000]];
const stops: [string, number][] = [["A", 0], ["B", 180], ["C", 360]];
const pathIn = (south: number) =>
  new PathBuilder({ routes: { c1: straightRoute("C1", line) } }, squareOutline(south, 20_000)).build(trip("10T", "C1", stops));
const metres = ([, lat]: [number, number]) => Math.round((lat - north(0).lat) * 111_320);

describe("trainCars", () => {
  it("shares the train out around its place, first car ahead", () => {
    const cars = trainCars(pathIn(-1000), 1500, 3, 20, 2);
    expect(cars.map(({ at }) => metres(at))).toEqual([1522, 1500, 1478]);
    expect(cars.map(({ first, last }) => [first, last])).toEqual([[true, false], [false, false], [false, true]]);
    expect(cars[1].heading[1]).toBeCloseTo(1);
    expect(cars[1].length).toBeCloseTo(20, 1);
  });

  it("goes in and out of the model car by car", () => {
    const path = pathIn(1000);
    expect([970, 985, 1000, 1030].map((m) => trainCars(path, m, 3, 20, 2).length)).toEqual([0, 1, 2, 3]);
  });

  it("sticks out straight at a terminus instead of piling up", () => {
    expect(trainCars(pathIn(-1000), 0, 3, 20, 2).map(({ at }) => metres(at))).toEqual([22, 0, -22]);
  });

  it("does not zigzag between platforms where the trip changes routes", () => {
    const paths = new PathBuilder(REAL_TRACKS, REAL_OUTLINE);
    let changes = 0;
    for (const one of REAL_WINDOW.schedule.trips) {
      const path = paths.build(one);
      path.legs.slice(1).forEach((leg, i) => {
        if (!leg.route || !path.legs[i].route || leg.route === path.legs[i].route) return;
        for (const m of [leg.start - 40, leg.start, leg.start + 40]) {
          const cars = trainCars(path, m, 5, 26, 1);
          if (cars.length < 5) continue;
          changes++;
          for (let j = 1; j < 5; j++) {
            const [[ax, ay], [bx, by]] = [cars[j - 1].heading, cars[j].heading];
            expect(ax * bx + ay * by).toBeGreaterThan(0.95);
          }
        }
      });
    }
    expect(changes).toBeGreaterThan(0);
  });

  it("bends with the real tracks, without stretching the cars", () => {
    const paths = new PathBuilder(REAL_TRACKS, REAL_OUTLINE);
    let bent = 0;
    for (const one of REAL_WINDOW.schedule.trips.slice(0, 40)) {
      const path = paths.build(one);
      for (const [from, to] of path.inside) {
        for (let m = from; m < to; m += 200) {
          const cars = trainCars(path, m, 3, 30, 3);
          for (const { length } of cars) expect(length).toBeLessThanOrEqual(30.5);
          if (cars.length === 3 && cars[0].heading[0] * cars[2].heading[0] + cars[0].heading[1] * cars[2].heading[1] < 0.99) bent++;
        }
      }
    }
    expect(bent).toBeGreaterThan(20);
  });
});

it("onCar gives points ahead and to the left", () => {
  const [car] = trainCars(pathIn(-1000), 1500, 1, 20, 0);
  const left = onCar(car, 0, 5);
  expect(metres(onCar(car, 10, 0))).toBe(1510);
  expect(left[0]).toBeLessThan(car.at[0]); // going north, left is west
});

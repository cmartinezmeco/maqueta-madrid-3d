import { describe, expect, it } from "vitest";
import { areTogether, CURSOR_PX, FINGER_PX, trainsUnder, type OnScreen } from "../../src/core/pick.js";

const train = (id: string, x: number, y: number): OnScreen => ({ id, cars: [0, 6, 12, 18, 24].map((d) => [x + d, y]) });

describe("areTogether", () => {
  it("while some of their cars are within the reach of a finger", () => {
    expect(areTogether(train("a", 100, 100), train("b", 104, 107))).toBe(true);
    expect(areTogether(train("a", 100, 100), train("b", 160, 100))).toBe(true); // one behind the other
    expect(areTogether(train("a", 100, 100), train("b", 200, 100))).toBe(false);
  });
});

describe("trainsUnder", () => {
  it("finds the train under the finger, also between its cars, and nothing far from all", () => {
    const trains = [train("a", 100, 100), train("b", 300, 100)];
    expect(trainsUnder([115, 104], trains, FINGER_PX)).toEqual(["a"]);
    expect(trainsUnder([200, 200], trains, FINGER_PX)).toEqual([]);
    expect(trainsUnder([115, 120], trains, CURSOR_PX)).toEqual([]);
  });

  it("gives all the ones that are together, nearest first (RF-21)", () => {
    const trains = [train("a", 100, 100), train("b", 104, 107), train("c", 90, 97)];
    expect(trainsUnder([112, 107], trains, FINGER_PX)).toEqual(["b", "a", "c"]);
  });

  it("does not ask when one is clearly the one touched", () => {
    expect(trainsUnder([112, 100], [train("a", 100, 100), train("b", 100, 118)], FINGER_PX)).toEqual(["a"]);
  });

  it("works with a train that only has one car on the model", () => {
    expect(trainsUnder([12, 10], [{ id: "a", cars: [[10, 10]] }], CURSOR_PX)).toEqual(["a"]);
  });
});

import { describe, expect, it } from "vitest";
import { stack, toTheRight } from "../../src/core/overlap.js";

describe("trains over each other", () => {
  it("stay on the model when they are apart", () => {
    expect(stack([[[0, 0]], [[100, 0]], [[0, 100]]], 50)).toEqual([0, 0, 0]);
  });

  it("go one over another where any of their cars meet", () => {
    expect(stack([[[0, 0], [40, 0]], [[80, 0], [120, 0]], [[120, 10], [160, 10]]], 50)).toEqual([0, 1, 2]);
  });

  it("only count the ones they meet", () => {
    expect(stack([[[0, 0]], [[10, 0]], [[500, 0]], [[505, 0]]], 50)).toEqual([0, 1, 0, 1]);
  });

  it("does not depend on where the others are in the list", () => {
    expect(stack([], 50)).toEqual([]);
    expect(stack([[], [[0, 0]]], 50)).toEqual([0, 0]); // a train with no cars on the model
  });
});

it("two trains that meet head on go to opposite sides", () => {
  expect(toTheRight([0, 0], [0, 1], 5)).toEqual([5, 0]); // northbound, to the east
  expect(toTheRight([0, 0], [0, -1], 5)).toEqual([-5, 0]); // southbound, to the west
});

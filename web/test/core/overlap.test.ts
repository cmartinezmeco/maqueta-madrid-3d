import { describe, expect, it } from "vitest";
import { inOrder, stack, toTheRight } from "../../src/core/overlap.js";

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

  it("takes no trains, or a train with no cars on the model", () => {
    expect(stack([], 50)).toEqual([]);
    expect(stack([[], [[0, 0]]], 50)).toEqual([0, 0]);
  });

  it("never swap places, whatever the order they come in", () => {
    const [a, b, c] = ["a", "b", "c"].map((id, i) => ({ id, cars: [[i * 10, 0]] as [number, number][] }));
    for (const list of [[a, b, c], [c, a, b], [b, c, a]]) {
      const ordered = inOrder(list);
      expect(ordered.map(({ id }) => id)).toEqual(["a", "b", "c"]);
      expect(stack(ordered.map(({ cars }) => cars), 50)).toEqual([0, 1, 2]);
    }
  });
});

it("two trains that meet head on go to opposite sides", () => {
  expect(toTheRight([0, 0], [0, 1], 5)).toEqual([5, 0]); // northbound, to the east
  expect(toTheRight([0, 0], [0, -1], 5)).toEqual([-5, 0]); // southbound, to the west
});

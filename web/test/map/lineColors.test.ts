import { expect, it } from "vitest";
import { INK, lineColor, textOn } from "../../src/map/lineColors.js";

it("writes the number of each line in the colour approved for it", () => {
  const inInk = ["C1", "C2", "C3", "C4a", "C5", "C7", "C8", "C8a", "C9", "C10"].filter((line) => textOn(lineColor(line)) === INK);
  expect(inInk).toEqual(["C1", "C5", "C8", "C8a", "C9", "C10"]);
});

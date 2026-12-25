/** The other trains that were under the finger, inside the card of the nearest one (RF-21, design.md). */
import type { Card } from "../core/card.js";
import { lineColor, textOn } from "../map/lineColors.js";
import { element } from "./elements.js";

export type Choice = Pick<Card, "line" | "destination"> & { id: string };

export class TrainChoice {
  readonly box = element("div", "train-choice");
  private readonly list = element("div", "choices");
  private shown = "";

  constructor(private readonly onChoose: (id: string) => void) {
    this.box.append(element("span", "title", "También aquí:"), this.list);
    this.box.hidden = true;
  }

  /** `line` is the one of the card. */
  show(others: Choice[], line: string | undefined): void {
    // Only when they change: a button that is replaced loses the finger that is on it.
    const key = JSON.stringify([others, line]);
    if (key !== this.shown) {
      this.shown = key;
      const lines = [line, ...others.map((other) => other.line)];
      // The number of the line is enough, unless there are two of the same one.
      const repeated = (one: string) => lines.filter((other) => other === one).length > 1;
      this.list.replaceChildren(...others.map((other) => this.button(other, repeated(other.line))));
    }
    this.box.hidden = others.length === 0;
  }

  private button({ id, line, destination }: Choice, withDestination: boolean): HTMLElement {
    const button = element("button", "choice") as HTMLButtonElement;
    button.type = "button";
    const color = lineColor(line);
    button.style.setProperty("--line", color);
    button.style.setProperty("--on-line", textOn(color));
    button.append(element("span", "line", line));
    if (withDestination && destination) button.append(element("span", "to", destination));
    button.setAttribute("aria-label", destination ? `${line}, ${destination}` : line);
    button.addEventListener("click", () => this.onChoose(id));
    return button;
  }
}

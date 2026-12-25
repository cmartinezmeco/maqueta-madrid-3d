/** What the train under the cursor is, before touching it (RF-22). */
import type { Card } from "../core/card.js";
import type { ScreenPoint } from "../core/pick.js";
import { lineColor, textOn } from "../map/lineColors.js";
import { element, setText } from "./elements.js";

/** While it is being decided (design.md): A cream tag, B sepia tag, C fixed over the card of the data. */
export type SummaryLook = "A" | "B" | "C";

export class TrainSummary {
  private readonly box = element("div", "train-summary");
  private readonly line = element("span", "line");
  private readonly destination = element("span", "destination");
  private readonly position = element("p", "position");

  constructor(private readonly look: SummaryLook) {
    this.box.classList.add(`look-${look}`);
    this.box.setAttribute("aria-hidden", "true"); // it follows the cursor; the card is the one that is read aloud
    const head = element("p", "head");
    head.append(this.line, this.destination);
    this.box.append(head, this.position);
    this.box.hidden = true;
    if (look === "C") document.getElementById("cards")!.prepend(this.box);
    else document.body.append(this.box);
  }

  show(card: Card, [x, y]: ScreenPoint): void {
    const color = lineColor(card.line);
    this.box.style.setProperty("--line", color);
    this.box.style.setProperty("--on-line", textOn(color));
    setText(this.line, card.line);
    setText(this.destination, card.destination ?? "Cercanías");
    setText(this.position, card.brief);
    this.box.classList.toggle("estimated", card.kind === "estimated");
    this.box.hidden = false;
    if (this.look === "C") return;
    // Up and to the right of the cursor, but always whole on the screen.
    const { offsetWidth: width, offsetHeight: height } = this.box;
    const left = Math.max(8, x + 14 + width + 8 <= innerWidth ? x + 14 : x - 14 - width);
    const top = y - height - 12 >= 8 ? y - height - 12 : y + 22;
    this.box.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }

  hide(): void {
    this.box.hidden = true;
  }
}

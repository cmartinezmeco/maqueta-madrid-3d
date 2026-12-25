/** Lets the visitor choose when there are several trains under the finger (RF-21). */
import type { Card } from "../core/card.js";
import type { ScreenPoint } from "../core/pick.js";
import { lineColor, textOn } from "../map/lineColors.js";
import { element, setText } from "./elements.js";

/** While it is being decided (design.md): A a list before the card, B a menu by the finger, C the others inside the card of the nearest. */
export type ChoiceLook = "A" | "B" | "C";

export type Choice = Pick<Card, "line" | "destination"> & { id: string };

export class TrainChoice {
  readonly box = element("section", "train-choice");
  private readonly title = element("p", "title");
  private readonly list = element("div", "choices");
  private shown = "";

  constructor(private readonly look: ChoiceLook, private readonly onChoose: (id: string) => void, onClose: () => void) {
    this.box.classList.add(`look-${look}`);
    this.box.setAttribute("aria-label", "Trenes en este punto");
    const close = element("button", "close", "×") as HTMLButtonElement;
    close.type = "button";
    close.setAttribute("aria-label", "Cerrar la lista");
    close.addEventListener("click", onClose);
    this.box.append(this.title, close, this.list);
    this.box.hidden = true;
    addEventListener("keydown", ({ key }) => key === "Escape" && !this.box.hidden && onClose());
    if (look === "A") document.getElementById("cards")!.prepend(this.box);
    if (look === "B") document.body.append(this.box);
  }

  show(choices: Choice[], at: ScreenPoint | null = null): void {
    setText(this.title, this.look === "C" ? "También aquí:" : `Hay ${choices.length} trenes aquí. ¿Cuál quieres ver?`);
    // Only when they change: a button that is replaced loses the finger that is on it.
    const key = JSON.stringify(choices);
    if (key !== this.shown) {
      this.shown = key;
      this.list.replaceChildren(...choices.map((choice) => this.button(choice)));
    }
    this.box.hidden = choices.length === 0;
    if (this.look !== "B" || !at) return;
    // By the finger, but always whole on the screen.
    const { offsetWidth: width, offsetHeight: height } = this.box;
    const left = Math.max(8, Math.min(innerWidth - width - 8, at[0] - width / 2));
    const top = at[1] - height - 28 >= 8 ? at[1] - height - 28 : at[1] + 28;
    this.box.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }

  hide(): void {
    this.box.hidden = true;
  }

  private button({ id, line, destination }: Choice): HTMLElement {
    const button = element("button", "choice") as HTMLButtonElement;
    button.type = "button";
    const color = lineColor(line);
    button.style.setProperty("--line", color);
    button.style.setProperty("--on-line", textOn(color));
    button.append(element("span", "line", line), element("span", "destination", destination ?? "Cercanías"));
    button.setAttribute("aria-label", `${line}, ${destination ?? "Cercanías"}`);
    button.addEventListener("click", () => this.onChoose(id));
    return button;
  }
}

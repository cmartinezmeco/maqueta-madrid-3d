/**
 * The card of the train the visitor has touched (RF-20, RF-23, RF-24), and
 * the pin that marks which one it is.
 */
import type { Card } from "../core/card.js";
import type { ScreenPoint } from "../core/pick.js";
import { lineColor, textOn } from "../map/lineColors.js";
import { element, setText } from "./elements.js";

/** While it is being decided (design.md): A its own card, B a tag tied to the train, C the card of the museum turns into it. */
export type CardLook = "A" | "B" | "C";

/** How long the reason for closing stays in sight. */
const FAREWELL_MS = 5_000;

const sentence = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export class TrainCard {
  private readonly box = element("section", "train-card");
  private readonly line = element("span", "line");
  private readonly destination = element("strong", "destination");
  private readonly delay = element("p", "delay");
  private readonly next = element("p", "next");
  private readonly position = element("p", "position");
  private readonly farewell = element("p", "farewell");
  private readonly pin = element("div", "pin");
  private bye: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly look: CardLook, onClose: () => void) {
    this.box.classList.add(`look-${look}`);
    this.box.setAttribute("aria-label", "Ficha del tren");
    const close = element("button", "close", "×") as HTMLButtonElement;
    close.type = "button";
    close.setAttribute("aria-label", "Cerrar la ficha");
    close.addEventListener("click", onClose);
    const head = element("p", "head");
    head.append(this.line, this.destination);
    this.box.append(head, this.delay, this.next, this.position, close);
    this.farewell.setAttribute("role", "status");
    this.pin.setAttribute("aria-hidden", "true");
    this.box.hidden = this.pin.hidden = true;
    addEventListener("keydown", ({ key }) => key === "Escape" && !this.box.hidden && onClose());
    const cards = document.getElementById("cards")!; // over the one of the data
    document.body.append(this.pin);
    (look === "B" ? document.body : cards).prepend(this.box);
    cards.prepend(this.farewell);
  }

  show(card: Card): void {
    clearTimeout(this.bye);
    setText(this.farewell, "");
    const color = lineColor(card.line);
    for (const one of [this.box, this.pin]) {
      one.style.setProperty("--line", color);
      one.style.setProperty("--on-line", textOn(color));
    }
    setText(this.line, card.line);
    setText(this.destination, card.destination ?? "Cercanías");
    setText(this.delay, sentence(card.delay));
    setText(this.next, card.next ? `Próxima estación: ${card.next}` : card.destination ? "Final de su recorrido" : "");
    setText(this.position, card.position);
    this.box.classList.toggle("estimated", card.kind === "estimated");
    this.box.hidden = false;
    document.documentElement.classList.add(`with-train-${this.look}`);
  }

  /** `reason` says why, when it was not the visitor who closed it. */
  hide(reason = ""): void {
    this.box.hidden = this.pin.hidden = true;
    document.documentElement.classList.remove(`with-train-${this.look}`);
    clearTimeout(this.bye);
    setText(this.farewell, reason);
    if (reason) this.bye = setTimeout(() => setText(this.farewell, ""), FAREWELL_MS);
  }

  /** Follows the train; null while it cannot be seen. */
  moveTo(place: ScreenPoint | null): void {
    this.pin.hidden = !place || this.box.hidden;
    if (!place) return;
    const [x, y] = place.map(Math.round);
    this.pin.style.transform = `translate(${x}px, ${y}px)`;
    if (this.look !== "B") return;
    // Tied to the train, but always whole on the screen.
    const { offsetWidth: width, offsetHeight: height } = this.box;
    const left = Math.max(8, Math.min(innerWidth - width - 8, x - width / 2));
    const above = y - height - 34;
    const top = above >= 8 ? above : y + 22;
    this.box.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }

  /** How far the model has to go up for a place not to be under the cards. */
  coveredBy([x, y]: ScreenPoint): number {
    if (this.look === "B" || this.box.hidden) return 0;
    const { top, right } = this.box.getBoundingClientRect();
    return x < right + 20 ? Math.max(0, y - top + 30) : 0;
  }
}

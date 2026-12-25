/**
 * The card of the train the visitor has touched (RF-20, RF-23, RF-24), and
 * the pin that marks which one it is.
 */
import type { Card } from "../core/card.js";
import type { ScreenPoint } from "../core/pick.js";
import { lineColor, textOn } from "../map/lineColors.js";
import { element, focusOn, hasFocus, setText } from "./elements.js";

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

  constructor(onClose: () => void) {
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
    document.body.append(this.pin);
    document.getElementById("cards")!.prepend(this.farewell, this.box); // over the one of the data
  }

  show(card: Card): void {
    clearTimeout(this.bye);
    this.farewell.textContent = "";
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
    document.documentElement.classList.add("with-train");
  }

  /** `reason` says why, when it was not the visitor who closed it. */
  hide(reason = ""): void {
    this.box.hidden = this.pin.hidden = true;
    document.documentElement.classList.remove("with-train");
    clearTimeout(this.bye);
    this.farewell.textContent = reason;
    if (reason) this.bye = setTimeout(() => (this.farewell.textContent = ""), FAREWELL_MS);
  }

  /** Follows the train; null while it cannot be seen. */
  moveTo(place: ScreenPoint | null): void {
    this.pin.hidden = !place || this.box.hidden;
    if (!place) return;
    const [x, y] = place.map(Math.round);
    this.pin.style.transform = `translate(${x}px, ${y}px)`;
  }

  /** Something else inside the card, at the end. */
  append(part: HTMLElement): void {
    this.box.append(part);
  }

  hasFocus = (): boolean => hasFocus(this.box);
  focus = (): void => focusOn(this.box);

  /** How far the model has to go up for a place not to be under the cards. */
  coveredBy([x, y]: ScreenPoint): number {
    if (this.box.hidden) return 0;
    const { top, right } = this.box.getBoundingClientRect();
    return x < right + 20 ? Math.max(0, y - top + 30) : 0;
  }
}

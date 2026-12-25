/** The alerts of Renfe (RF-31 to RF-33): a signal that there are some, and the panel with them. */
import type { Alert, AlertsShown } from "../core/alerts.js";
import type { Stations } from "../core/card.js";
import { ageText, clockText, stationName } from "../core/status.js";
import { lineColor, textOn } from "../map/lineColors.js";
import { element, setText } from "./elements.js";

/** While it is being decided (design.md): A a row in the card of the data, B a pill at the top, C a tab on the card of the data. */
export type AlertsLook = "A" | "B" | "C";

export class AlertsPanel {
  private readonly signal = element("button", "alerts-signal") as HTMLButtonElement;
  private readonly count = element("span", "count");
  private readonly panel = element("section", "alerts-panel");
  private readonly age = element("p", "age");
  private readonly list = element("div", "list");
  private written = "";

  constructor(private readonly look: AlertsLook, private readonly onOpen: () => void) {
    const icon = element("span", "icon", "!");
    icon.setAttribute("aria-hidden", "true");
    this.signal.type = "button";
    this.signal.append(icon, this.count);
    this.signal.setAttribute("aria-controls", "alerts");
    this.signal.addEventListener("click", () => (this.panel.hidden ? this.open() : this.close()));
    this.panel.id = "alerts";
    this.panel.setAttribute("aria-label", "Avisos de Renfe");
    const close = element("button", "close", "×") as HTMLButtonElement;
    close.type = "button";
    close.setAttribute("aria-label", "Cerrar los avisos");
    close.addEventListener("click", () => this.close());
    const head = element("div", "head");
    head.append(element("h2", "", "Avisos de Renfe"), this.age, close);
    this.list.tabIndex = 0; // so that it can be scrolled with the keyboard
    this.panel.append(head, this.list);
    for (const one of [this.signal, this.panel]) one.classList.add(`look-${look}`);
    this.signal.hidden = true;
    this.close();
    addEventListener("keydown", ({ key }) => key === "Escape" && this.close());

    const cards = document.getElementById("cards")!;
    const status = cards.querySelector(".status")!;
    if (look === "A") status.querySelector(".credits")!.before(this.signal);
    if (look === "B") document.body.append(this.signal, this.panel);
    if (look === "C") status.before(this.signal);
    if (look !== "B") cards.prepend(this.panel);
  }

  /** Null when there is nothing to tell: neither the signal nor the panel (RF-32). */
  show(alerts: AlertsShown | null, now: number, stations: Stations): void {
    this.signal.hidden = !alerts;
    if (!alerts) return this.close();
    const short = this.look === "B"; // it shares the width of a phone with "Vista general"
    if (!alerts.available) {
      setText(this.count, short ? "Avisos" : "Avisos no disponibles");
      setText(this.age, "");
    } else {
      const total = alerts.lines.length + alerts.stations.length;
      setText(this.count, `${total} ${total === 1 ? "aviso" : "avisos"}${short ? "" : " de Renfe"}`);
      setText(this.age, `${clockText(alerts.ts)} · ${ageText(now - alerts.ts)}`);
    }
    // Only when they change, not to lose the place where it was being read.
    const names = ({ stops }: Alert) => [...new Set(stops.map((stop) => stationName(stations[stop].name)))].join(", ");
    const key = JSON.stringify(alerts.available && [alerts.lines, alerts.stations, alerts.stations.map(names)]);
    if (key === this.written) return;
    this.written = key;
    if (!alerts.available) {
      this.list.replaceChildren(element("p", "text", "Los avisos de Renfe no están disponibles ahora mismo."));
      return;
    }
    this.list.replaceChildren(
      ...this.group("En las líneas", alerts.lines, ({ lines }) => lines.map(badge)),
      ...this.group("En las estaciones", alerts.stations, (alert) => [element("strong", "station", names(alert))]),
    );
  }

  close(): void {
    this.panel.hidden = true;
    this.signal.setAttribute("aria-expanded", "false");
  }

  private open(): void {
    this.panel.hidden = false;
    this.signal.setAttribute("aria-expanded", "true");
    this.list.scrollTop = 0;
    this.onOpen();
  }

  private group(title: string, alerts: Alert[], about: (alert: Alert) => HTMLElement[]): HTMLElement[] {
    if (alerts.length === 0) return [];
    return [
      element("h3", "", title),
      ...alerts.map((alert) => {
        const one = element("article", "");
        const head = element("p", "about");
        head.append(...about(alert));
        one.append(head, element("p", "text", alert.text));
        return one;
      }),
    ];
  }
}

function badge(line: string): HTMLElement {
  const one = element("span", "line", line);
  const color = lineColor(line);
  one.style.setProperty("--line", color);
  one.style.setProperty("--on-line", textOn(color));
  return one;
}

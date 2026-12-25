/**
 * The time and age of the data, always in sight (RF-25), the sources (RF-34),
 * and the notice, if there is one (RF-26).
 *
 * Design decision 9 in progress (?opcion=): in A they are written on the
 * table, in B on a card like the ones of a museum, and in C on a sepia plate.
 * The look of the notices is still provisional.
 */
import { ageText, clockText, noticeText, type Notice } from "../core/status.js";
import { OPTION } from "../dev/option.js";

const LOOK = OPTION === "B" || OPTION === "C" ? OPTION : "A";

/** What each look keeps free around the model, in pixels. */
export const MARGIN = { A: { side: 12, top: 66, bottom: 46 }, B: { side: 12, top: 18, bottom: 112 }, C: { side: 12, top: 18, bottom: 74 } }[LOOK];

const CREDITS = `<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a> · Obra derivada de PNOA 2024 CC-BY scne.es`;

export class StatusLine {
  private readonly notice = element("p", "notice");
  private readonly time = element("p", "time");

  constructor() {
    const box = element("div", `status look-${LOOK}`);
    this.notice.setAttribute("role", "status"); // read aloud when it changes; the age is not
    const title = element("p", "title", "Cercanías de Madrid");
    const source = element("p", "source", "Origen de los datos: Renfe Operadora");
    const credits = element("p", "credits");
    credits.id = "credits";
    credits.innerHTML = CREDITS;
    const more = element("button", "more", "Fuentes") as HTMLButtonElement;
    more.type = "button";
    more.setAttribute("aria-controls", credits.id);
    more.setAttribute("aria-expanded", "false");
    more.addEventListener("click", () => {
      const open = box.classList.toggle("open");
      more.setAttribute("aria-expanded", String(open));
    });
    box.append(this.notice, title, this.time, source, more, credits);
    document.body.append(box);
  }

  show(feed: { ts: number; ageS: number } | null, notice: Notice | null, stations: Record<string, { name: string }>): void {
    const text = notice && noticeText(notice, stations);
    set(this.notice, text ? [text.title, text.detail].filter(Boolean).join(". ") : "");
    set(this.time, feed ? `${clockText(feed.ts)} · ${ageText(feed.ageS)}` : "");
  }
}

function element(tag: string, className: string, text = ""): HTMLElement {
  const one = document.createElement(tag);
  one.className = className;
  one.textContent = text;
  return one;
}

function set(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
  element.hidden = text === "";
}

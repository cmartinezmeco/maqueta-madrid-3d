/**
 * The time and age of the data, always in sight (RF-25), the sources (RF-34),
 * and the notice, if there is one (RF-26), on a card like the ones of a museum.
 *
 * Design decision 10 in progress (?opcion=), the notices: in A they take the
 * place of the title of the card, in B they are a sepia band over it, and in C
 * a plate of their own at the top of the screen.
 */
import { ageText, clockText, noticeText, type Notice } from "../core/status.js";
import { OPTION } from "../dev/option.js";

const LOOK = OPTION === "B" || OPTION === "C" ? OPTION : "A";

/** Kept free around the model, in pixels: below it goes the card, unless there is room at its side. */
export const marginFor = (width: number) => ({ side: 12, top: 18, bottom: width < 900 ? 112 : 24 });

const CREDITS = `<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a> · Obra derivada de PNOA 2024 CC-BY scne.es`;

export class StatusLine {
  private readonly box = element("div", "");
  private readonly notice = element("div", "notice");
  private readonly noticeTitle = element("strong", "");
  private readonly noticeDetail = element("span", "");
  private readonly time = element("p", "time");

  constructor() {
    const box = this.box;
    box.className = `status notice-${LOOK}`;
    this.notice.setAttribute("role", "status"); // read aloud when it changes; the age is not
    this.notice.append(this.noticeTitle, this.noticeDetail);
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
    const head = element("div", "head");
    head.append(title, this.time);
    box.append(this.notice, head, source, more, credits);
    document.body.append(box);
  }

  show(feed: { ts: number; ageS: number } | null, notice: Notice | null, stations: Record<string, { name: string }>): void {
    const text = notice && noticeText(notice, stations);
    set(this.noticeTitle, text?.title ?? "");
    set(this.noticeDetail, text?.detail ?? "");
    this.box.classList.toggle("with-notice", !!text);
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

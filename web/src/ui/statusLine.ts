/**
 * The time and age of the data, always in sight (RF-25), the sources (RF-34),
 * and the notice, if there is one (RF-26), on a card like the ones of a museum.
 */
import { element, setText as set } from "./elements.js";
import { ageText, clockText, noticeText, type Notice } from "../core/status.js";

/** Kept free around the model, in pixels: below it goes the card, unless there is room at its side. */
export const marginFor = (width: number) => ({ side: 12, top: 18, bottom: width < 900 ? 112 : 24 });

const CREDITS = `<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a> · Obra derivada de PNOA 2024 CC-BY scne.es`;

export class StatusLine {
  private readonly box = element("div", "");
  private readonly notice = element("div", "notice");
  private readonly noticeTitle = element("strong", "");
  private readonly noticeDetail = element("span", "");
  private readonly time = element("p", "time");
  /** The two that open the sources. */
  readonly sourceButtons: HTMLElement[];

  constructor(onSources: () => void) {
    const box = this.box;
    box.className = "status";
    this.notice.setAttribute("role", "status"); // read aloud when it changes; the age is not
    this.notice.append(this.noticeTitle, this.noticeDetail);
    const title = element("p", "title", "Cercanías de Madrid");
    const source = element("p", "source", "Origen de los datos: Renfe Operadora");
    const credits = element("p", "credits");
    credits.innerHTML = `${CREDITS} · `;
    const button = (className: string, text: string, label: string) => {
      const one = element("button", className, text) as HTMLButtonElement;
      one.type = "button";
      one.setAttribute("aria-label", label);
      one.addEventListener("click", onSources);
      return one;
    };
    const all = button("all", "Más", "Más: fuentes y privacidad");
    credits.append(all);
    const more = button("more", "Fuentes", "Fuentes y privacidad");
    this.sourceButtons = [all, more];
    const head = element("div", "head");
    head.append(title, this.time);
    box.append(this.notice, head, source, more, credits);
    document.getElementById("cards")!.append(box);
  }

  show(feed: { ts: number; ageS: number } | null, notice: Notice | null, stations: Record<string, { name: string }>, alerts: boolean): void {
    const text = notice && noticeText(notice, stations, alerts);
    set(this.noticeTitle, text?.title ?? "");
    set(this.noticeDetail, text?.detail ?? "");
    this.box.classList.toggle("with-notice", !!text);
    set(this.time, feed ? `${clockText(feed.ts)} · ${ageText(feed.ageS)}` : "");
  }
}

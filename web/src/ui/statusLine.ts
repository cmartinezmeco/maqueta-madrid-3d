/**
 * The time and age of the data, always in sight (RF-25), and the notice, if
 * there is one (RF-26).
 *
 * PROVISIONAL look: it is decided in docs/design.md.
 */
import { ageText, clockText, noticeText, type Notice } from "../core/status.js";

export class StatusLine {
  private readonly line = document.createElement("p");
  private readonly notice = document.createElement("p");

  constructor() {
    const box = document.createElement("div");
    box.className = "status";
    this.notice.setAttribute("role", "status"); // read aloud when it changes; the age is not
    box.append(this.notice, this.line);
    document.body.append(box);
  }

  show(feed: { ts: number; ageS: number } | null, notice: Notice | null, stations: Record<string, { name: string }>): void {
    const text = notice && noticeText(notice, stations);
    set(this.notice, text ? [text.title, text.detail].filter(Boolean).join(". ") : "");
    set(this.line, feed ? `Renfe · ${clockText(feed.ts)} · ${ageText(feed.ageS)} · Origen de los datos: Renfe Operadora` : "");
  }
}

function set(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
  element.hidden = text === "";
}

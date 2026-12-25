/** Everything about the sources, their licences and the privacy of the visitor (RF-34, RF-35). */
import { element, focusOn, hasFocus } from "./elements.js";

const link = (href: string, text: string) => `<a href="${href}" target="_blank" rel="noopener">${text}</a>`;

const REPOSITORY = "https://github.com/cmartinezmeco/maqueta-madrid-3d";

/** Fixed text of ours: nothing from outside goes in here. */
const CONTENT = `
  <h3>Trenes, horarios y avisos</h3>
  <p>Origen de los datos: ${link("https://data.renfe.com/", "Renfe Operadora")}, con licencia ${link("https://creativecommons.org/licenses/by/4.0/deed.es", "CC BY 4.0")}. Es un proyecto personal: Renfe no participa en él ni lo respalda. Entre dato y dato, el movimiento de los trenes es un cálculo de esta web.</p>
  <h3>Mapa, vías y edificios</h3>
  <p>${link("https://www.openstreetmap.org/copyright", "© OpenStreetMap contributors")}. El mapa, las vías y los edificios de la maqueta son una base de datos derivada de OpenStreetMap, con licencia ${link("https://opendatacommons.org/licenses/odbl/1-0/", "ODbL 1.0")}. Puedes descargar ${link("/tracks.json", "las vías")} o seguir ${link(`${REPOSITORY}#cómo-se-hicieron-los-datos-de-la-maqueta`, "los pasos para reproducirlos")}.</p>
  <h3>Altura de los edificios</h3>
  <p>${link("https://creativecommons.org/licenses/by/4.0/deed.es", "Obra derivada de PNOA 2024 CC-BY scne.es")}</p>
  <h3>Código</h3>
  <p>El de esta web es abierto, con licencia MIT: ${link(REPOSITORY, "está en GitHub")}. También usa ${link("/licenses.txt", "librerías de otros")}.</p>
  <h3>Privacidad</h3>
  <p>Sin cookies, sin analítica ni rastreo, y sin guardar nada sobre ti. La web está alojada en Cloudflare, que recibe tu dirección IP para poder enviártela y pide a tu navegador que le avise si falla la conexión.</p>`;

export class SourcesPanel {
  private readonly box = element("section", "sheet sources-panel");
  private readonly list = element("div", "list");

  /** `buttons` are the ones that open it; only one of them is in sight. */
  constructor(private readonly buttons: HTMLElement[], private readonly onOpen: () => void) {
    for (const button of buttons) button.setAttribute("aria-controls", "sources");
    this.expanded("false");
    this.box.id = "sources";
    this.box.setAttribute("aria-label", "Fuentes y privacidad");
    const close = element("button", "close", "×") as HTMLButtonElement;
    close.type = "button";
    close.setAttribute("aria-label", "Cerrar las fuentes");
    close.addEventListener("click", () => this.close());
    const head = element("div", "head");
    head.append(element("h2", "", "Fuentes y privacidad"), close);
    this.list.innerHTML = CONTENT;
    this.list.tabIndex = 0; // so that it can be scrolled with the keyboard
    this.box.append(head, this.list);
    this.box.hidden = true;
    addEventListener("keydown", ({ key }) => key === "Escape" && this.close());
    document.getElementById("cards")!.prepend(this.box);
  }

  toggle(): void {
    if (!this.box.hidden) return this.close();
    this.box.hidden = false;
    this.list.scrollTop = 0;
    this.onOpen();
    this.expanded("true");
    focusOn(this.box);
  }

  close(): void {
    const focused = hasFocus(this.box);
    this.box.hidden = true;
    this.expanded("false");
    if (focused) this.buttons.find((button) => button.offsetParent !== null)?.focus({ preventScroll: true });
  }

  private expanded(value: "true" | "false"): void {
    for (const button of this.buttons) button.setAttribute("aria-expanded", value);
  }
}

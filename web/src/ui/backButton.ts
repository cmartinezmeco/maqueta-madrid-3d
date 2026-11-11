/**
 * "Volver a la vista general" (RF-37): takes the camera back to the overview
 * in about 1 s. TEMPORARY design mock-up (step 6.3): ?boton=1|2|3 picks one of
 * three looks; the chosen one stays and the others go away.
 */
import type maplibregl from "maplibre-gl";
import { isAwayFromOverview, type Camera } from "../core/camera.js";

/** The model's table seen in perspective, with a few blocks on it. */
const ICON = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">
  <path d="M12 5 L21 10 L12 15 L3 10 Z"/><path d="M3 10 V13 L12 18 L21 13 V10"/>
  <path d="M9 9.2 V7.4 L11 6.4 L13 7.4 V9.2" stroke-width="1.4"/><path d="M14 11 V9.6 L15.6 8.8 L17.2 9.6 V11" stroke-width="1.4"/>
</svg>`;

const LOOKS: Record<string, { css: string; html: string; alwaysShown: boolean }> = {
  "1": {
    css: "right:16px;bottom:72px;width:48px;height:48px;border-radius:50%;background:#3b2a1c;color:#fbf4e6;box-shadow:0 2px 8px rgba(0,0,0,.25);",
    html: ICON,
    alwaysShown: false,
  },
  "2": {
    css: "left:50%;transform:translateX(-50%);bottom:72px;height:44px;padding:0 18px 0 14px;border-radius:22px;background:#fbf4e6;color:#3b2a1c;box-shadow:0 2px 8px rgba(0,0,0,.2);gap:8px;font:600 15px/1 system-ui,sans-serif;",
    html: `${ICON}<span>Vista general</span>`,
    alwaysShown: false,
  },
  "3": {
    css: "right:16px;top:16px;height:40px;padding:0 14px 0 10px;border-radius:20px;background:#3b2a1c;color:#fbf4e6;gap:6px;font:600 14px/1 system-ui,sans-serif;",
    html: `${ICON}<span>Vista general</span>`,
    alwaysShown: true,
  },
};

export function addBackButton(map: maplibregl.Map, overview: Camera, look: string): void {
  const chosen = LOOKS[look] ?? LOOKS["1"];
  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute("aria-label", "Volver a la vista general");
  button.title = "Volver a la vista general";
  button.innerHTML = chosen.html;
  button.style.cssText =
    "position:fixed;z-index:2;display:flex;align-items:center;justify-content:center;border:0;cursor:pointer;" +
    "transition:opacity .25s;-webkit-tap-highlight-color:transparent;" + chosen.css;
  document.body.append(button);
  button.addEventListener("click", () => map.easeTo({ ...overview, duration: 1000 }));

  const update = () => {
    const centre = map.getCenter();
    const away = isAwayFromOverview(
      { center: [centre.lng, centre.lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() },
      overview,
    );
    button.style.opacity = away ? "1" : chosen.alwaysShown ? "0.45" : "0";
    button.style.pointerEvents = away || chosen.alwaysShown ? "auto" : "none";
    button.tabIndex = away || chosen.alwaysShown ? 0 : -1;
  };
  map.on("move", update);
  update();
}

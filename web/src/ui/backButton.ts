/**
 * "Volver a la vista general" (RF-37): a sepia pill at the top right that
 * appears only once the visitor has moved the model away from the overview,
 * and takes the camera back in about 1 s (design.md).
 */
import type maplibregl from "maplibre-gl";
import { isAwayFromOverview, type Camera } from "../core/camera.js";

/** The model's table seen in perspective, with a few blocks on it. */
const ICON = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">
  <path d="M12 5 L21 10 L12 15 L3 10 Z"/><path d="M3 10 V13 L12 18 L21 13 V10"/>
  <path d="M9 9.2 V7.4 L11 6.4 L13 7.4 V9.2" stroke-width="1.4"/><path d="M14 11 V9.6 L15.6 8.8 L17.2 9.6 V11" stroke-width="1.4"/>
</svg>`;

export function cameraOf(map: maplibregl.Map): Camera {
  const { lng, lat } = map.getCenter();
  return { center: [lng, lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
}

export function addBackButton(map: maplibregl.Map, overview: () => Camera): void {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "back-to-overview";
  button.setAttribute("aria-label", "Volver a la vista general");
  button.title = "Volver a la vista general";
  button.innerHTML = `${ICON}<span>Vista general</span>`;
  document.body.append(button);
  button.addEventListener("click", () => map.easeTo({ ...overview(), duration: 1000 }));

  const update = () => {
    const away = isAwayFromOverview(cameraOf(map), overview());
    button.classList.toggle("shown", away);
    document.documentElement.classList.toggle("away", away);
    button.tabIndex = away ? 0 : -1;
    button.setAttribute("aria-hidden", String(!away));
  };
  map.on("move", update);
  update();
}

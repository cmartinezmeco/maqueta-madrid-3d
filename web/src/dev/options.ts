/**
 * The options of the design decision being taken, to compare them on the
 * phone with ?opcion=A. Only in development: the chosen one goes to its place
 * in the code and the rest are thrown away.
 *
 * Now: where the name of Chamartín goes, cut at the right edge of a phone.
 */
import type maplibregl from "maplibre-gl";
import type { ExpressionSpecification } from "maplibre-gl";

export function applyOption(map: maplibregl.Map, option: string): void {
  const place = (anchor: string, offset: [number, number]) => {
    const chamartin = ["==", ["get", "name"], "Chamartín"];
    const left = ["==", ["get", "side"], "left"];
    map.setLayoutProperty("label-nodes", "text-anchor", ["case", chamartin, anchor, left, "right", "left"] as unknown as ExpressionSpecification);
    map.setLayoutProperty("label-nodes", "text-offset", [
      "case", chamartin, ["literal", offset], left, ["literal", [-0.7, 0]], ["literal", [0.7, 0]],
    ] as unknown as ExpressionSpecification);
  };
  if (option === "A") place("right", [-0.7, 0]);
  if (option === "B") place("bottom", [0, -0.6]);
  if (option === "C") {
    map.setMinZoom(map.getMinZoom() - 0.22);
    map.jumpTo({ zoom: map.getZoom() - 0.22 });
  }
}

/**
 * DESIGN MOCK-UP (step 6.3): three ways of drawing the tracks, chosen with
 * ?vias=A|B|C in local development only. Built in the browser from
 * tracks.json, cut roughly to the model. The option Carlos picks moves into
 * the tiles and the style; this file goes away.
 */
import type { Feature, LineString } from "geojson";
import type maplibregl from "maplibre-gl";
import { isInside, type LngLat } from "../core/camera.js";

const STRANDS: Record<string, { strand: string; color: string }> = {
  C1: { strand: "C1", color: "#75B6E0" },
  C2: { strand: "C2", color: "#00943D" },
  C3: { strand: "C3", color: "#952585" },
  C4: { strand: "C4", color: "#2C2A86" },
  C4a: { strand: "C4", color: "#2C2A86" },
  C4b: { strand: "C4", color: "#2C2A86" },
  C5: { strand: "C5", color: "#FECB00" },
  C7: { strand: "C7", color: "#E5202A" },
  C8a: { strand: "C8", color: "#868584" },
  C8b: { strand: "C8", color: "#868584" },
  C10: { strand: "C10", color: "#BCCF00" },
};
const ORDER = ["C1", "C2", "C3", "C4", "C5", "C7", "C8", "C10"];

interface Segment {
  lines: string[];
  tunnel: boolean;
  coords: LngLat[];
}

function insideRuns(coords: LngLat[], ring: LngLat[]): LngLat[][] {
  const runs: LngLat[][] = [];
  let run: LngLat[] = [];
  for (const point of coords) {
    if (isInside(point, ring)) run.push(point);
    else if (run.length) {
      if (run.length > 1) runs.push(run);
      run = [];
    }
  }
  if (run.length > 1) runs.push(run);
  return runs;
}

export async function addTrackOption(map: maplibregl.Map, option: string, ring: LngLat[], tunnels: string | null = null): Promise<void> {
  const tracks = (await (await fetch("/tracks.json")).json()) as { segments: Segment[] };
  const perSegment: Feature[] = [];
  const perStrand: Feature[] = [];
  for (const segment of tracks.segments) {
    const strands = ORDER.filter((s) => segment.lines.some((line) => STRANDS[line]?.strand === s));
    for (const run of insideRuns(segment.coords, ring)) {
      const geometry: LineString = { type: "LineString", coordinates: run };
      perSegment.push({ type: "Feature", geometry, properties: { label: strands.join(" · "), n: strands.length, tunnel: segment.tunnel } });
      strands.forEach((strand, slot) =>
        perStrand.push({
          type: "Feature",
          geometry,
          properties: { strand, slot, n: strands.length, color: STRANDS[strand === "C8" ? "C8a" : strand === "C4" ? "C4" : strand].color },
        }),
      );
    }
  }
  map.setLayoutProperty("tracks", "visibility", "none");
  map.addSource("opt-segments", { type: "geojson", data: { type: "FeatureCollection", features: perSegment } });
  map.addSource("opt-strands", { type: "geojson", data: { type: "FeatureCollection", features: perStrand } });
  const before = "edge";
  const k = ["-", ["get", "slot"], ["/", ["-", ["get", "n"], 1], 2]];

  if (option === "A") {
    const casing = { "line-color": "#f4ecdf", "line-width": ["interpolate", ["linear"], ["zoom"], 11, 3, 16, 9] };
    const rail = { "line-color": "#4a3a2c", "line-width": ["interpolate", ["linear"], ["zoom"], 11, 1.4, 16, 4] };
    const round = { "line-join": "round", "line-cap": "round" } as const;
    // Surface stretches lie on the ground, under the buildings.
    const surface = tunnels ? ["==", ["get", "tunnel"], false] : ["boolean", true];
    map.addLayer({ id: "opt-a-casing", type: "line", source: "opt-segments", filter: surface, layout: round, paint: casing } as never, before);
    map.addLayer({ id: "opt-a-rail", type: "line", source: "opt-segments", filter: surface, layout: round, paint: rail } as never, before);
    // Tunnels are drawn over the buildings, seen through them (TEMPORARY mock-ups T1–T3).
    const over = "label-dots";
    const tunnel = ["==", ["get", "tunnel"], true];
    if (tunnels === "1") {
      map.addLayer({ id: "opt-t-casing", type: "line", source: "opt-segments", filter: tunnel, layout: { "line-join": "round" }, paint: { ...casing, "line-dasharray": [2, 1.4] } } as never, over);
      map.addLayer({ id: "opt-t-rail", type: "line", source: "opt-segments", filter: tunnel, layout: { "line-join": "round" }, paint: { ...rail, "line-dasharray": [3.2, 2.2] } } as never, over);
    } else if (tunnels === "2") {
      map.addLayer({ id: "opt-t-casing", type: "line", source: "opt-segments", filter: tunnel, layout: round, paint: { ...casing, "line-opacity": 0.45 } } as never, over);
      map.addLayer({ id: "opt-t-rail", type: "line", source: "opt-segments", filter: tunnel, layout: round, paint: { ...rail, "line-opacity": 0.5 } } as never, over);
    } else if (tunnels === "3") {
      map.addLayer({ id: "opt-t-rail", type: "line", source: "opt-segments", filter: tunnel, layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#4a3a2c", "line-opacity": 0.85, "line-width": ["interpolate", ["linear"], ["zoom"], 11, 1.6, 16, 4.5], "line-dasharray": [0, 2] } } as never, over);
    }
    map.addLayer({ id: "opt-a-label", type: "symbol", source: "opt-segments", minzoom: 12.5,
      layout: { "symbol-placement": "line", "symbol-spacing": 260, "text-field": ["get", "label"], "text-font": ["Roboto Bold", "Arial Bold", "sans-serif"],
        "text-size": ["interpolate", ["linear"], ["zoom"], 12.5, 10, 16, 13], "text-keep-upright": true },
      paint: { "text-color": "#4a3a2c", "text-halo-color": "#f4ecdf", "text-halo-width": 2 } }, over);
  } else {
    const w = option === "B" ? [11, 1.4, 16, 4.5] : [11, 1.1, 16, 3.4];
    if (option === "C") {
      map.addLayer({ id: "opt-c-bed", type: "line", source: "opt-segments", layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": "#a99a84", "line-width": ["interpolate", ["linear"], ["zoom"], 11, ["+", ["*", ["get", "n"], 1.3], 1.5], 16, ["+", ["*", ["get", "n"], 4], 5]] } }, before);
    }
    map.addLayer({ id: "opt-strands", type: "line", source: "opt-strands", layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": ["get", "color"],
        "line-width": ["interpolate", ["linear"], ["zoom"], w[0], w[1], w[2], w[3]],
        "line-offset": ["interpolate", ["linear"], ["zoom"], 11, ["*", k, option === "B" ? 1.5 : 1.3], 16, ["*", k, option === "B" ? 4.8 : 4]],
      } as unknown as maplibregl.LineLayerSpecification["paint"] }, before);
  }
}

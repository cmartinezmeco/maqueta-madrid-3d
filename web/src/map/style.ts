/**
 * Style of the model: "maqueta de estudio" with Madrid tones (docs/design.md).
 * Every colour here was approved there; what that document still leaves
 * open (buttons, the label style on the phone) is drawn plainly and marked
 * PROVISIONAL until it is decided with Carlos.
 *
 * No `glyphs`: labels use the device's own fonts (plan D10), so the map
 * loads nothing from third parties (RF-9).
 */
import type { ExpressionSpecification, FilterSpecification, LineLayerSpecification, StyleSpecification } from "maplibre-gl";

export const COLORS = {
  table: "#cbc4b8",
  ground: "#e4d6c1",
  water: "#a8bfc7",
  park: "#7a8a58",
  wood: "#66764a",
  road: "#f3ebdd",
  roadMinor: "#ebe0cd",
  edge: "#7a4a2e",
  stone: "#f7f2e8",
  tones: ["#efd9b6", "#e7c49b", "#ddb084", "#e9cba6", "#d39d72", "#f2e2c6"],
  labelText: "#fbf4e6",
  labelHalo: "#3b2a1c",
  parkLabelText: "#f3ead6",
  parkLabelHalo: "#55633d",
  rail: "#4a3a2c",
  railCasing: "#f4ecdf",
};

/** Device fonts, most likely first: Android, Apple, Windows, then the generic family. */
const FONT = ["Roboto", "Helvetica Neue", "Segoe UI", "Arial", "sans-serif"];
const FONT_BOLD = FONT.map((name) => (name === "sans-serif" ? name : `${name} Bold`));

const PARK_ANCHORS = ["Retiro", "Madrid Río"];

const ROUND = { "line-cap": "round", "line-join": "round" } as const;
const SURFACE: FilterSpecification = ["==", ["get", "tunnel"], 0];
const TUNNEL: FilterSpecification = ["==", ["get", "tunnel"], 1];
const TRACK_CASING = { "line-color": COLORS.railCasing, "line-width": ["interpolate", ["linear"], ["zoom"], 11, 3, 16, 9] } as LineLayerSpecification["paint"];
const TRACK_RAIL = { "line-color": COLORS.rail, "line-width": ["interpolate", ["linear"], ["zoom"], 11, 1.4, 16, 4] } as LineLayerSpecification["paint"];

const tone: ExpressionSpecification = [
  "match",
  ["get", "t"],
  ...COLORS.tones.flatMap((color, i) => [i, color]),
  COLORS.tones[0],
] as unknown as ExpressionSpecification;

/** `bounds` keeps the browser from asking for tiles outside the model. */
/** Thickness of a loose roof drawn as a slab: a drawing convention, not a measurement. */
const SLAB_M = 1;

/** TEMPORARY design mock-up (step 6.3): label style, "1" placa invertida, "2" tinta sobre papel, "3" placa sepia. */
export type NamesOption = "1" | "2" | "3";
/** Name of the plate image drawn by `addPlateImage` for option 3. */
export const PLATE = "label-plate";

export function modelStyle(origin: string, bounds: [number, number, number, number], names: NamesOption = "1"): StyleSpecification {
  const ink =
    names === "2"
      ? { "text-color": COLORS.labelHalo, "text-halo-color": COLORS.labelText, "text-halo-width": 2, "text-halo-blur": 0.6 }
      : names === "3"
        ? { "text-color": COLORS.labelText }
        : { "text-color": COLORS.labelText, "text-halo-color": COLORS.labelHalo, "text-halo-width": 2.4, "text-halo-blur": 0.2 };
  const plate =
    names === "3"
      ? { "icon-image": PLATE, "icon-text-fit": "both", "icon-text-fit-padding": [2, 5, 2, 5], "icon-pitch-alignment": "viewport", "icon-rotation-alignment": "viewport" }
      : {};
  const upright = { "text-pitch-alignment": "viewport", "text-rotation-alignment": "viewport" } as const;
  return {
    version: 8,
    sources: {
      model: {
        type: "vector",
        tiles: [`${origin}/tiles/{z}/{x}/{y}.pbf`],
        minzoom: 11,
        bounds,
        maxzoom: 16,
        attribution:
          '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · Alturas: obra derivada de PNOA 2024 CC-BY scne.es',
      },
    },
    light: { anchor: "map", color: "#fff3e0", intensity: 0.62, position: [1.3, 215, 28] },
    layers: [
      { id: "table", type: "background", paint: { "background-color": COLORS.table } },
      // A soft shadow and a marked edge around the model (design: "borde marcado y sombra suave").
      {
        id: "table-shadow", type: "line", source: "model", "source-layer": "table",
        paint: { "line-color": "#000000", "line-opacity": 0.18, "line-blur": 10, "line-width": 18, "line-translate": [4, 6] },
      },
      { id: "ground", type: "fill", source: "model", "source-layer": "table", paint: { "fill-color": COLORS.ground } },
      {
        id: "green", type: "fill", source: "model", "source-layer": "green",
        paint: { "fill-color": ["match", ["get", "class"], "wood", COLORS.wood, COLORS.park] },
      },
      { id: "water", type: "fill", source: "model", "source-layer": "water", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": COLORS.water } },
      {
        id: "river", type: "line", source: "model", "source-layer": "water", filter: ["==", ["geometry-type"], "LineString"],
        paint: { "line-color": COLORS.water, "line-width": ["interpolate", ["linear"], ["zoom"], 12, 1.5, 16, 6] },
      },
      {
        id: "roads-minor", type: "line", source: "model", "source-layer": "roads", filter: ["==", ["get", "class"], "minor"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": COLORS.roadMinor, "line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 12, 0.4, 16, 5] },
      },
      {
        id: "roads-major", type: "line", source: "model", "source-layer": "roads", filter: ["==", ["get", "class"], "major"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": COLORS.road, "line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 12, 1, 16, 10] },
      },
      // Tracks on the surface: a neutral model track, light casing and dark rail (design.md, option A).
      { id: "tracks-casing", type: "line", source: "model", "source-layer": "tracks", filter: SURFACE, layout: ROUND, paint: TRACK_CASING },
      { id: "tracks", type: "line", source: "model", "source-layer": "tracks", filter: SURFACE, layout: ROUND, paint: TRACK_RAIL },
      {
        id: "edge", type: "line", source: "model", "source-layer": "table",
        paint: { "line-color": COLORS.edge, "line-width": ["interpolate", ["linear"], ["zoom"], 12, 3, 16, 8] },
      },
      {
        id: "buildings", type: "fill-extrusion", source: "model", "source-layer": "buildings",
        filter: ["!=", ["get", "roof"], 1],
        paint: {
          "fill-extrusion-color": ["case", ["==", ["get", "lm"], 1], COLORS.stone, tone],
          "fill-extrusion-height": ["get", "h"],
          "fill-extrusion-base": ["get", "b"],
          "fill-extrusion-opacity": 1,
        },
      },
      // Loose roofs (canopies, platform roofs, petrol stations): a see-through slab at the
      // measured height of the roof, with the space under it free (design.md, option R3).
      {
        id: "roofs", type: "fill-extrusion", source: "model", "source-layer": "buildings", filter: ["==", ["get", "roof"], 1],
        paint: {
          "fill-extrusion-color": tone,
          "fill-extrusion-height": ["get", "h"],
          "fill-extrusion-base": ["max", ["get", "b"], ["-", ["get", "h"], SLAB_M]],
          "fill-extrusion-opacity": 0.55,
        },
      },
      // Tunnels "ghost": the same track, see-through, drawn over the buildings so they never
      // cut it (design.md, option T2). Line names go over the buildings too.
      {
        id: "tunnels-casing", type: "line", source: "model", "source-layer": "tracks", filter: TUNNEL, layout: ROUND,
        paint: { ...TRACK_CASING, "line-opacity": 0.45 },
      },
      {
        id: "tunnels", type: "line", source: "model", "source-layer": "tracks", filter: TUNNEL, layout: ROUND,
        paint: { ...TRACK_RAIL, "line-opacity": 0.5 },
      },
      {
        id: "track-names", type: "symbol", source: "model", "source-layer": "tracks", minzoom: 12.5,
        layout: {
          "symbol-placement": "line", "symbol-spacing": 260, "text-field": ["get", "label"], "text-font": FONT_BOLD,
          "text-size": ["interpolate", ["linear"], ["zoom"], 12.5, 10, 16, 13], "text-keep-upright": true,
        },
        paint: { "text-color": COLORS.rail, "text-halo-color": COLORS.railCasing, "text-halo-width": 2 },
      },
      // Labels, "placa invertida" (provisional in design.md, to confirm on the phone).
      {
        id: "label-dots", type: "circle", source: "model", "source-layer": "labels",
        filter: ["any", ["==", ["get", "kind"], "node"], ["all", ["==", ["get", "kind"], "station"], [">=", ["zoom"], 14.5]]],
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 12, 2.5, 16, 4.5],
          "circle-color": COLORS.labelHalo, "circle-stroke-color": COLORS.labelText, "circle-stroke-width": 1.5,
          "circle-pitch-alignment": "map",
        },
      },
      {
        id: "label-parks", type: "symbol", source: "model", "source-layer": "labels",
        filter: ["all", ["==", ["get", "kind"], "anchor"], ["in", ["get", "name"], ["literal", PARK_ANCHORS]]],
        layout: { ...upright, "text-field": ["get", "name"], "text-font": FONT, "text-size": ["interpolate", ["linear"], ["zoom"], 12, 12, 16, 20], "text-letter-spacing": 0.08 },
        paint: { "text-color": COLORS.parkLabelText, "text-halo-color": COLORS.parkLabelHalo, "text-halo-width": 1.2, "text-halo-blur": 0.8 },
      },
      {
        id: "label-places", type: "symbol", source: "model", "source-layer": "labels", filter: ["==", ["get", "kind"], "place"],
        layout: {
          ...upright, "text-field": ["get", "name"], "text-font": FONT_BOLD, "text-size": ["interpolate", ["linear"], ["zoom"], 12, 11, 16, 17],
          "text-letter-spacing": 0.05, "text-variable-anchor": ["center", "top", "bottom", "left", "right"], "text-radial-offset": 0.5,
          ...plate,
        },
        paint: ink,
      },
      {
        id: "label-stations", type: "symbol", source: "model", "source-layer": "labels", minzoom: 14.5, filter: ["==", ["get", "kind"], "station"],
        layout: {
          ...upright, "text-field": ["upcase", ["get", "name"]], "text-font": FONT,
          "text-size": ["interpolate", ["linear"], ["zoom"], 14.5, 12, 16, 15], "text-letter-spacing": 0.1,
          "text-anchor": "left", "text-offset": [0.7, 0],
          ...plate,
        },
        paint: ink,
      },
      // Last, so they are placed first and the other names make room for them.
      {
        id: "label-nodes", type: "symbol", source: "model", "source-layer": "labels",
        filter: ["any", ["==", ["get", "kind"], "node"], ["all", ["==", ["get", "kind"], "anchor"], ["!", ["in", ["get", "name"], ["literal", PARK_ANCHORS]]]]],
        layout: {
          ...upright, "text-field": ["upcase", ["get", "name"]], "text-font": FONT_BOLD,
          "text-size": ["interpolate", ["linear"], ["zoom"], 12, 12, 16, 19], "text-letter-spacing": 0.12,
          // Text on the right of the dot, or on its left near the east edge (Chamartín).
          "text-anchor": ["match", ["get", "side"], "left", "right", "left"],
          "text-offset": ["match", ["get", "side"], "left", ["literal", [-0.7, 0]], ["literal", [0.7, 0]]],
          "text-allow-overlap": true,
          ...(names === "3" ? { ...plate, "icon-allow-overlap": true } : {}),
        },
        paint: ink,
      },
    ],
  } as StyleSpecification;
}

/** A rounded sepia plate that stretches around the text (option 3), drawn here, no external image. */
export function addPlateImage(map: { addImage: (...args: never[]) => void }): void {
  const ratio = 2;
  const size = 24 * ratio;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = COLORS.labelHalo;
  ctx.beginPath();
  ctx.roundRect(0, 0, size, size, 6 * ratio);
  ctx.fill();
  const data = ctx.getImageData(0, 0, size, size);
  const inner: [number, number] = [8 * ratio, 16 * ratio];
  (map.addImage as (...args: unknown[]) => void)(PLATE, { width: size, height: size, data: data.data }, {
    pixelRatio: ratio, stretchX: [inner], stretchY: [inner], content: [inner[0], inner[0], inner[1], inner[1]],
  });
}

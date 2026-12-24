/**
 * The trains on the model, drawn by deck.gl inside the map's own WebGL
 * context so that the buildings hide them.
 *
 * PROVISIONAL: plain blocks. The look of the trains is decided step by step
 * in docs/design.md.
 */
import type { Color, Layer } from "@deck.gl/core";
import { SolidPolygonLayer } from "@deck.gl/layers";
import { MapboxOverlay } from "@deck.gl/mapbox";
import type maplibregl from "maplibre-gl";
import type { LngLat } from "../core/camera.js";
import { metresPerPixel } from "../core/pace.js";
import type { DrawnTrain } from "../core/tracking.js";

const REAL: Color = [178, 58, 42];
const ESTIMATED: Color = [226, 160, 120];
const GREY: Color = [140, 136, 130];

/** A real train of 100 m would be 4 px long in the overview. */
const LENGTH_M = 100;
const MIN_LENGTH_PX = 14;

/** The block of a train seen from above, turned along the track. */
function footprint(train: DrawnTrain, lengthM: number): LngLat[] {
  const angle = (train.bearing * Math.PI) / 180;
  const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
  const kx = 111_320 * Math.cos((train.lat * Math.PI) / 180);
  const [l, w] = [lengthM / 2, lengthM / 7];
  return ([[-w, -l], [w, -l], [w, l], [-w, l]] as const).map(([x, y]) => [
    train.lon + (x * cos + y * sin) / kx,
    train.lat + (y * cos - x * sin) / 111_320,
  ]);
}

export class TrainLayer {
  private readonly overlay = new MapboxOverlay({ interleaved: true, layers: [] });

  constructor(private readonly map: maplibregl.Map) {
    map.addControl(this.overlay);
  }

  draw(trains: DrawnTrain[], grey: boolean): void {
    const { lat } = this.map.getCenter();
    const lengthM = Math.max(LENGTH_M, MIN_LENGTH_PX * metresPerPixel(this.map.getZoom(), lat));
    const layer = (id: string, data: DrawnTrain[], beforeId: string, over: boolean): Layer =>
      new SolidPolygonLayer<DrawnTrain>({
        id,
        data,
        // Before this layer of the map (an option of the overlay, missing from the layer's types).
        ...({ beforeId } as object),
        extruded: true,
        getPolygon: (train) => footprint(train, lengthM),
        getElevation: lengthM / 6,
        getFillColor: (train) => {
          const [r, g, b] = grey ? GREY : train.estimated ? ESTIMATED : REAL;
          return [r, g, b, train.opacity * 255];
        },
        parameters: over ? { depthCompare: "always" } : {},
      });
    this.overlay.setProps({
      layers: [
        layer("trains", trains.filter(({ tunnel }) => !tunnel), "roofs", false),
        // Like the tunnels, over the buildings.
        layer("trains-tunnel", trains.filter(({ tunnel }) => tunnel), "track-names", true),
      ],
    });
  }
}

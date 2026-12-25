/**
 * The thickness of the model: a wall that goes down from its outline to the
 * table. It is drawn before the ground, which hides the far side.
 *
 * Design decision 11 in progress (?opcion=): A has only the flat edge, B is a
 * thin board, and C a thick plinth with a layer of plaster over the wood.
 */
import maplibregl from "maplibre-gl";
import type { LngLat } from "../core/camera.js";
import { metresPerPixel } from "../core/pace.js";
import { OPTION } from "../dev/option.js";
import { buildProgram, matrixInMetres } from "./webgl.js";

interface Slab {
  /** Seen from the side, in pixels: the same at every zoom, like the edge it replaces. */
  thicknessPx: number;
  /** Share of it that is plaster, from the top. */
  plaster: number;
}
const OPTIONS: Record<string, Slab> = {
  B: { thicknessPx: 15, plaster: 0 },
  C: { thicknessPx: 32, plaster: 0.34 },
};

const VERTEX = `#version 300 es
layout(location=0) in vec3 position; layout(location=1) in vec2 normal;
uniform mat4 matrix; uniform float thickness;
out float depth; out float light;
void main() {
  gl_Position = matrix * vec4(position.xy, -position.z * thickness, 1.0);
  depth = position.z;
  // The sun of the buildings, from the south-west.
  light = 0.86 + 0.22 * dot(normal, vec2(-0.57, -0.82));
}`;
const FRAGMENT = `#version 300 es
precision highp float;
uniform float plaster; in float depth; in float light; out vec4 color;
void main() {
  vec3 base = depth < plaster ? vec3(0.87, 0.78, 0.65) : vec3(0.50, 0.31, 0.19);
  color = vec4(base * light, 1.0);
}`;

export function addSlab(map: maplibregl.Map, ring: LngLat[]): void {
  const slab = OPTIONS[OPTION ?? ""];
  if (!slab) return;
  const origin = maplibregl.MercatorCoordinate.fromLngLat(ring[0]);
  const metre = origin.meterInMercatorCoordinateUnits();
  const points = ring.map((point) => {
    const { x, y } = maplibregl.MercatorCoordinate.fromLngLat(point);
    return [(x - origin.x) / metre, (origin.y - y) / metre];
  });
  // Two triangles per side of the outline: x, y, 0 above or 1 below, and where it faces.
  const corners = new Float32Array(
    points.slice(1).flatMap(([bx, by], i) => {
      const [ax, ay] = points[i];
      const length = Math.hypot(bx - ax, by - ay) || 1;
      const face = [(by - ay) / length, (ax - bx) / length];
      return [[ax, ay, 0], [bx, by, 0], [bx, by, 1], [ax, ay, 0], [bx, by, 1], [ax, ay, 1]].flatMap((corner) => [...corner, ...face]);
    }),
  );
  let program: WebGLProgram;
  let wall: WebGLVertexArrayObject;
  map.addLayer(
    {
      id: "slab",
      type: "custom",
      renderingMode: "3d",
      onAdd(_map, context) {
        const gl = context as WebGL2RenderingContext;
        program = buildProgram(gl, "slab", VERTEX, FRAGMENT);
        wall = gl.createVertexArray();
        gl.bindVertexArray(wall);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, corners, gl.STATIC_DRAW);
        for (const [location, size, offset] of [[0, 3, 0], [1, 2, 12]]) {
          gl.enableVertexAttribArray(location);
          gl.vertexAttribPointer(location, size, gl.FLOAT, false, 20, offset);
        }
        gl.bindVertexArray(null);
      },
      render(context, { defaultProjectionData }) {
        const gl = context as WebGL2RenderingContext;
        gl.useProgram(program);
        gl.uniformMatrix4fv(gl.getUniformLocation(program, "matrix"), false, matrixInMetres(defaultProjectionData.mainMatrix, origin, metre));
        gl.uniform1f(gl.getUniformLocation(program, "thickness"), slab.thicknessPx * metresPerPixel(map.getZoom(), map.getCenter().lat));
        gl.uniform1f(gl.getUniformLocation(program, "plaster"), slab.plaster);
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
        gl.depthMask(true);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.bindVertexArray(wall);
        gl.drawArrays(gl.TRIANGLES, 0, corners.length / 5);
        gl.bindVertexArray(null);
        gl.clear(gl.DEPTH_BUFFER_BIT); // the model goes over it
      },
    },
    "ground",
  );
  map.setPaintProperty("edge", "line-width", ["interpolate", ["linear"], ["zoom"], 12, 1.2, 16, 3]);
  map.setPaintProperty("table-shadow", "line-translate-anchor", "viewport");
  map.setPaintProperty("table-shadow", "line-translate", [7, slab.thicknessPx * 0.62 + 5]);
}

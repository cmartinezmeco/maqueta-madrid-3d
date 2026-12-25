/**
 * The trains on the model, drawn with WebGL in the map's own context so that
 * the buildings hide them. Each car is one instance of its mesh: a frame only
 * sends where the cars are.
 *
 * They are ink drawings: cream paper, with lines taken from the edges of the
 * mesh and a darker outline, which keeps its width on the screen.
 *
 * Their noses, a stripe and an edge all around have the colour of the line.
 *
 * Design decision 6 in progress (?opcion=), the trains inside tunnels: A looks
 * the same as outside, B is see-through like the tunnels, and C is hollow.
 */
import maplibregl from "maplibre-gl";
import { metresPerPixel } from "../core/pace.js";
import { CIVIA, type Mesh } from "../core/trainMesh.js";
import { trainCars, type Car } from "../core/trainShape.js";
import type { DrawnTrain } from "../core/tracking.js";

type Rgb = [number, number, number];
const hex = (color: string): Rgb => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255) as Rgb;

/** Colour of each part (trainMesh.ts): body, paint (of each train), glass, roof, under, door, stripe. */
const PARTS = ["#fffdf7", "#000000", "#cfc4b0", "#fffdf7", "#e6dccb", "#fffdf7", "#fffdf7"].map(hex);
const INK = hex("#2e2016");
/** The colours Renfe gives to the lines. */
const LINES: Record<string, Rgb> = Object.fromEntries(
  Object.entries({
    C1: "#75b6e0", C2: "#00943d", C3: "#952585", C4: "#2c2a86", C5: "#fecb00", C7: "#e5202a", C8: "#868584", C10: "#bccf00",
  }).map(([line, color]) => [line, hex(color)]),
);

const lineColor = (line: string): Rgb => LINES[line.replace(/[ab]$/, "")] ?? INK;

/** Widths on the screen, in pixels: the edge of colour around the car, and up to where the ink around it goes. */
const EDGE_PX = 1.4;
const INK_PX = 2.1;

/** How solid the car and its edge are inside a tunnel, from 0 to 1. */
interface Look {
  car: number;
  edge: number;
}
const OUTSIDE: Look = { car: 1, edge: 1 };
const OPTIONS: Record<string, Look> = {
  A: OUTSIDE,
  B: { car: 0.6, edge: 0.6 },
  C: { car: 0.25, edge: 1 },
};

/** Always a little larger than life, and from far away at least this size on the screen. */
const LARGER = 1.35;
const MIN_LENGTH_PX = 30;
const MIN_WIDTH_PX = 7;
/** Between cars, so that they can be told apart. */
const MIN_GAP_PX = 1.3;

const STRIDE = 7;
/** East, north, heading east, heading north, three scales, paint, opacity, state. */
const INSTANCE = 12;
const STATE = { real: 0, estimated: 1, grey: 2 };

const PASS = { faces: 0, lines: 1, edge: 2, outline: 3 };

const VERTEX = `#version 300 es
const int FACES = ${PASS.faces}; const int LINES = ${PASS.lines}; const int EDGE = ${PASS.edge}; const int OUTLINE = ${PASS.outline};
layout(location=0) in vec3 position; layout(location=1) in vec3 normal; layout(location=2) in float part;
layout(location=3) in vec4 place; layout(location=4) in vec3 scale; layout(location=5) in vec4 paint; layout(location=6) in float state;
uniform mat4 matrix; uniform vec3 parts[7]; uniform float far; uniform bool end; uniform float solid; uniform int pass; uniform float outline; uniform vec3 ink;
out vec4 color; out vec4 painted; out float ahead; flat out int paintable;
vec4 finish(vec3 base, float state, float opacity) {
  if (state == 1.0) base = mix(base, vec3(0.96, 0.92, 0.84), 0.55);
  if (state == 2.0) base = mix(vec3(dot(base, vec3(0.3, 0.6, 0.1))), vec3(0.55, 0.53, 0.5), 0.6);
  return vec4(min(base, 1.0) * opacity, opacity);
}
vec2 turn(vec2 v) { return vec2(v.x * place.z - v.y * place.w, v.x * place.w + v.y * place.z); }
void main() {
  vec3 p = position * scale;
  // The outline is the same car a little larger, seen from inside.
  if (pass >= EDGE) p += vec3(sign(p.xy), step(1.0, position.z)) * outline;
  gl_Position = matrix * vec4(place.xy + turn(p.xy), p.z, 1.0);
  int which = int(part + 0.5);
  vec3 base = which == 1 ? paint.rgb : parts[which];
  vec3 n = normalize(normal / scale);
  // The sun of the buildings: from the south-west, high.
  float light = 0.8 + 0.24 * max(0.0, dot(vec3(turn(n.xy), n.z), vec3(-0.27, -0.385, 0.883)));
  // From far away the lines would be a blot: only the outline is left.
  if (pass == LINES) { base = mix(ink, base * light, far); light = 1.0; }
  if (pass == OUTLINE) { base = ink; light = 1.0; }
  if (pass == EDGE) { base = paint.rgb; light = 1.0; }
  color = finish(base * light, state, paint.a * solid);
  painted = finish(paint.rgb * light, state, paint.a * solid);
  ahead = position.x;
  // The colour of the line may cover it, unless it is a window.
  paintable = pass == FACES && which != 2 ? 1 : 0;
}`;
const FRAGMENT = `#version 300 es
precision highp float;
uniform bool end; uniform float far;
in vec4 color; in vec4 painted; in float ahead; flat in int paintable;
out vec4 result;
void main() {
  // From far away the noses are too small to be seen: the colour takes half of the end cars.
  result = end && paintable == 1 && ahead > mix(100.0, 0.0, far) ? painted : color;
}`;

interface Drawable {
  vao: WebGLVertexArrayObject;
  instances: WebGLBuffer;
  count: number;
  mode: number;
}

export interface Scene {
  trains: DrawnTrain[];
  grey: boolean;
}

export class TrainLayer {
  private readonly inTunnel: Look;
  private program: WebGLProgram | null = null;
  private readonly drawables = new Map<Mesh, { faces: Drawable; edges: Drawable }>();
  private readonly origin: maplibregl.MercatorCoordinate;
  private readonly metre: number;
  private cars: { tunnel: boolean; end: boolean; data: number[] }[] = [];

  /** `scene` is asked on every drawing of the map, so the trains always go with the camera. */
  constructor(private readonly map: maplibregl.Map, option: string | null, private readonly scene: () => Scene) {
    this.inTunnel = OPTIONS[option ?? ""] ?? OPTIONS.A;
    this.origin = maplibregl.MercatorCoordinate.fromLngLat(map.getCenter());
    this.metre = this.origin.meterInMercatorCoordinateUnits();
    map.addLayer(this.layer("trains", false), "roofs");
    // Like the tunnels, over the buildings.
    map.addLayer(this.layer("trains-tunnel", true), "track-names");
  }

  private layer(id: string, tunnel: boolean): maplibregl.CustomLayerInterface {
    return {
      id,
      type: "custom",
      renderingMode: "3d",
      render: (gl, { defaultProjectionData }) => {
        const context = gl as WebGL2RenderingContext;
        if (!this.program) this.prepare(context);
        if (!tunnel) this.place(); // drawn first
        this.draw(context, defaultProjectionData.mainMatrix, tunnel);
      },
    };
  }

  /** Works out the cars of this frame. */
  private place(): void {
    const { trains, grey } = this.scene();
    const px = metresPerPixel(this.map.getZoom(), this.map.getCenter().lat);
    const [realLength, realWidth, realHeight] = CIVIA.size;
    const whole = CIVIA.cars * realLength + (CIVIA.cars - 1) * CIVIA.gap;
    const longer = Math.max(LARGER, (MIN_LENGTH_PX * px) / whole);
    const wider = Math.max(LARGER, (MIN_WIDTH_PX * px) / realWidth);
    const height = Math.max(LARGER, (realWidth * wider * 0.85) / realHeight);
    this.cars = trains.flatMap((train) => {
      const state = grey ? STATE.grey : train.estimated ? STATE.estimated : STATE.real;
      const paint = lineColor(train.line);
      return trainCars(train.path, train.m, CIVIA.cars, realLength * longer, Math.max(CIVIA.gap * longer, MIN_GAP_PX * px)).map((car: Car) => {
        const { x, y } = maplibregl.MercatorCoordinate.fromLngLat(car.at);
        const back = car.last && !car.first ? -1 : 1; // the last car has its nose behind
        return {
          tunnel: car.tunnel,
          end: car.first || car.last,
          data: [
            (x - this.origin.x) / this.metre, (this.origin.y - y) / this.metre, car.heading[0] * back, car.heading[1] * back,
            car.length / realLength, wider, height, ...paint, train.opacity, state,
          ],
        };
      });
    });
    this.far = Math.max(0, Math.min(1, (wider - 2.2) / 2));
    this.px = px;
  }
  private far = 0;
  private px = 0;

  private draw(gl: WebGL2RenderingContext, main: ArrayLike<number>, tunnel: boolean): void {
    if (!this.cars.some((car) => car.tunnel === tunnel)) return;
    gl.useProgram(this.program);
    const uniform = (name: string) => gl.getUniformLocation(this.program!, name);
    // Metres from the origin to the screen. In doubles: the map's units are the whole Earth.
    const { x, y } = this.origin;
    const m = this.metre;
    const matrix = new Float32Array(16);
    for (let row = 0; row < 4; row++) {
      matrix[row] = main[row] * m;
      matrix[4 + row] = -main[4 + row] * m;
      matrix[8 + row] = main[8 + row] * m;
      matrix[12 + row] = main[row] * x + main[4 + row] * y + main[12 + row];
    }
    gl.uniformMatrix4fv(uniform("matrix"), false, matrix);
    gl.uniform3fv(uniform("parts"), PARTS.flat());
    gl.uniform3fv(uniform("ink"), INK);
    gl.uniform1f(uniform("far"), this.far);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    gl.frontFace(gl.CCW);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1, 1);
    if (tunnel) {
      // Over the buildings, but still behind the cars of the same train that are already outside.
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.colorMask(false, false, false, false);
      this.drawCars(gl, uniform, false);
      gl.colorMask(true, true, true, true);
    }
    this.drawCars(gl, uniform, tunnel);
    gl.bindVertexArray(null);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.cullFace(gl.BACK);
    gl.disable(gl.CULL_FACE);
  }

  private drawCars(gl: WebGL2RenderingContext, uniform: (name: string) => WebGLUniformLocation | null, tunnel: boolean): void {
    const groups = [true, false].map((end) => ({
      end,
      data: new Float32Array(this.cars.filter((car) => car.tunnel === tunnel && car.end === end).flatMap((car) => car.data)),
      ...this.drawables.get(end ? CIVIA.end : CIVIA.middle)!,
    }));
    const look = tunnel ? this.inTunnel : OUTSIDE;
    // From the inside out, so that what is behind a see-through car does not show in it.
    for (const { pass, outline, solid } of [
      { pass: PASS.faces, outline: 0, solid: look.car },
      { pass: PASS.lines, outline: 0, solid: look.car },
      { pass: PASS.edge, outline: EDGE_PX, solid: look.edge },
      { pass: PASS.outline, outline: INK_PX, solid: look.edge },
    ]) {
      gl.uniform1i(uniform("pass"), pass);
      gl.uniform1f(uniform("solid"), solid);
      gl.uniform1f(uniform("outline"), outline * this.px);
      gl.cullFace(outline > 0 ? gl.FRONT : gl.BACK);
      for (const { end, data, faces, edges } of groups) {
        const one = pass === PASS.lines ? edges : faces;
        gl.uniform1i(uniform("end"), Number(end));
        gl.bindVertexArray(one.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, one.instances);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
        gl.drawArraysInstanced(one.mode, 0, one.count, data.length / INSTANCE);
      }
    }
  }

  private prepare(gl: WebGL2RenderingContext): void {
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) console.error("trains shader:", gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) console.error("trains program:", gl.getProgramInfoLog(program));
    this.program = program;
    const { end, middle } = CIVIA;
    for (const mesh of [end, middle]) {
      this.drawables.set(mesh, { faces: this.upload(gl, mesh.faces, gl.TRIANGLES), edges: this.upload(gl, mesh.edges, gl.LINES) });
    }
  }

  private upload(gl: WebGL2RenderingContext, corners: Float32Array, mode: number): Drawable {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const attribute = (location: number, size: number, stride: number, offset: number, divisor: number) => {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride * 4, offset * 4);
      gl.vertexAttribDivisor(location, divisor);
    };
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, corners, gl.STATIC_DRAW);
    attribute(0, 3, STRIDE, 0, 0);
    attribute(1, 3, STRIDE, 3, 0);
    attribute(2, 1, STRIDE, 6, 0);
    const instances = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, instances);
    attribute(3, 4, INSTANCE, 0, 1);
    attribute(4, 3, INSTANCE, 4, 1);
    attribute(5, 4, INSTANCE, 7, 1);
    attribute(6, 1, INSTANCE, 11, 1);
    gl.bindVertexArray(null);
    return { vao, instances, count: corners.length / STRIDE, mode };
  }
}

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
 * They look the same inside tunnels, where they go over the buildings.
 *
 * From far away each one keeps to the right of its track, so that the ones that
 * pass each other are both seen; that side is a convention, not data.
 *
 * Design decision 8 in progress (?opcion=), the estimated trains: in A they are
 * see-through, in B their edge is broken, and in C they are hollow.
 */
import maplibregl from "maplibre-gl";
import { metresPerPixel } from "../core/pace.js";
import { CIVIA, type Mesh } from "../core/trainMesh.js";
import { trainCars, type Car } from "../core/trainShape.js";
import type { DrawnTrain } from "../core/tracking.js";
import { stack, toTheRight } from "../core/overlap.js";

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

/** How the shader draws the estimated trains. */
const OPTIONS: Record<string, number> = { A: 1, B: 2, C: 3 };

/** Always a little larger than life, and from far away at least this size on the screen. */
const LARGER = 1.35;
const MIN_LENGTH_PX = 30;
const MIN_WIDTH_PX = 7;
/** Between cars, so that they can be told apart. */
const MIN_GAP_PX = 1.3;

const STRIDE = 7;
/** East, north, heading east, heading north, three scales, paint, opacity, state, level over other trains. */
const INSTANCE = 13;
const STATE = { real: 0, estimated: 1, grey: 2 };

const PASS = { faces: 0, lines: 1, edge: 2, outline: 3 };

const VERTEX = `#version 300 es
const int FACES = ${PASS.faces}; const int LINES = ${PASS.lines}; const int EDGE = ${PASS.edge}; const int OUTLINE = ${PASS.outline};
layout(location=0) in vec3 position; layout(location=1) in vec3 normal; layout(location=2) in float part;
layout(location=3) in vec4 place; layout(location=4) in vec3 scale; layout(location=5) in vec4 paint; layout(location=6) in vec2 status;
uniform mat4 matrix; uniform vec3 parts[7]; uniform float far; uniform bool end; uniform vec3 up; uniform int guess; uniform int pass; uniform float outline; uniform highp vec3 ink;
out vec4 color; out vec4 painted; out float ahead; flat out int paintable; flat out int broken;
vec4 finish(vec3 base, float state, float opacity) {
  // An estimated train: all of it see-through, or only its inside.
  if (state == 1.0 && guess == 1) opacity *= 0.5;
  if (state == 1.0 && guess == 3 && pass < EDGE) opacity *= 0.15;
  if (state == 2.0) base = mix(vec3(dot(base, vec3(0.3, 0.6, 0.1))), vec3(0.55, 0.53, 0.5), 0.6);
  return vec4(min(base, 1.0) * opacity, opacity);
}
vec2 turn(vec2 v) { return vec2(v.x * place.z - v.y * place.w, v.x * place.w + v.y * place.z); }
void main() {
  float state = status.x;
  vec3 p = position * scale;
  // The outline is the same car a little larger, seen from inside.
  if (pass >= EDGE) p += vec3(sign(p.xy), step(1.0, position.z)) * outline;
  vec3 world = vec3(place.xy + turn(p.xy), p.z);
  gl_Position = matrix * vec4(world, 1.0);
  // A train over another: the same place on the screen, but as if it were nearer.
  vec4 nearer = matrix * vec4(world + up * status.y, 1.0);
  gl_Position.z = nearer.z / nearer.w * gl_Position.w;
  int which = int(part + 0.5);
  vec3 base = which == 1 ? paint.rgb : parts[which];
  vec3 n = normalize(normal / scale);
  // The sun of the buildings: from the south-west, high.
  float light = 0.8 + 0.24 * max(0.0, dot(vec3(turn(n.xy), n.z), vec3(-0.27, -0.385, 0.883)));
  // From far away the lines would be a blot: only the outline is left.
  if (pass == LINES) { base = mix(ink, base * light, far); light = 1.0; }
  if (pass == OUTLINE) { base = ink; light = 1.0; }
  if (pass == EDGE) { base = paint.rgb; light = 1.0; }
  color = finish(base * light, state, paint.a);
  painted = finish(paint.rgb * light, state, paint.a);
  ahead = position.x;
  broken = pass == EDGE && state == 1.0 && guess == 2 ? 1 : 0;
  // The colour of the line may cover it, unless it is a window.
  paintable = pass == FACES && which != 2 ? 1 : 0;
}`;
const FRAGMENT = `#version 300 es
precision highp float;
uniform bool end; uniform float far; uniform vec3 ink;
in vec4 color; in vec4 painted; in float ahead; flat in int paintable; flat in int broken;
out vec4 result;
void main() {
  // From far away the noses are too small to be seen: the colour takes half of the end cars.
  result = end && paintable == 1 && ahead > mix(100.0, 0.0, far) ? painted : color;
  if (broken == 1 && abs(ahead) > 5.0) result = vec4(ink * color.a, color.a);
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
  private readonly option: number;
  private program: WebGLProgram | null = null;
  private readonly drawables = new Map<Mesh, { faces: Drawable; edges: Drawable }>();
  private readonly origin: maplibregl.MercatorCoordinate;
  private readonly metre: number;
  private cars: { tunnel: boolean; end: boolean; seeThrough: boolean; data: number[] }[] = [];

  /** `scene` is asked on every drawing of the map, so the trains always go with the camera. */
  constructor(private readonly map: maplibregl.Map, option: string | null, private readonly scene: () => Scene) {
    this.option = OPTIONS[option ?? ""] ?? OPTIONS.A;
    this.origin = maplibregl.MercatorCoordinate.fromLngLat(map.getCenter());
    this.metre = this.origin.meterInMercatorCoordinateUnits();
    map.addLayer(this.layer("trains", (gl, matrix) => {
      this.place();
      this.draw(gl, matrix, () => this.drawCars(gl, false));
    }), "roofs");
    // Again over the tunnels and the names of the lines, but still behind the buildings.
    map.addLayer(this.layer("trains-top", (gl, matrix) => {
      this.draw(gl, matrix, () => {
        this.drawCars(gl, false, true);
        // The ones in tunnels go over the buildings, but behind the cars that are already outside.
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.colorMask(false, false, false, false);
        this.drawCars(gl, false);
        gl.colorMask(true, true, true, true);
        this.drawCars(gl, true);
      });
    }), "label-parks");
  }

  private layer(id: string, draw: (gl: WebGL2RenderingContext, matrix: ArrayLike<number>) => void): maplibregl.CustomLayerInterface {
    return {
      id,
      type: "custom",
      renderingMode: "3d",
      render: (context, { defaultProjectionData }) => {
        const gl = context as WebGL2RenderingContext;
        if (!this.program) this.prepare(gl);
        draw(gl, defaultProjectionData.mainMatrix);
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
    const width = realWidth * wider;
    const carLength = realLength * longer;
    // Enough to pass each other from far away; nothing close up, where the tracks are already apart.
    const aside = 0.62 * realWidth * (wider - LARGER);
    const placed = [...trains]
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map((train) => ({
        train,
        cars: trainCars(train.path, train.m, CIVIA.cars, carLength, Math.max(CIVIA.gap * longer, MIN_GAP_PX * px)).map((car: Car) => {
          const { x, y } = maplibregl.MercatorCoordinate.fromLngLat(car.at);
          return { car, at: toTheRight([(x - this.origin.x) / this.metre, (this.origin.y - y) / this.metre], car.heading, aside) };
        }),
      }));
    const levels = stack(placed.map(({ cars }) => cars.map(({ at }) => at)), Math.max(carLength, width));
    this.cars = placed.flatMap(({ train, cars }, i) => {
      const state = grey ? STATE.grey : train.estimated ? STATE.estimated : STATE.real;
      const paint = lineColor(train.line);
      return cars.map(({ car, at }) => {
        const back = car.last && !car.first ? -1 : 1; // the last car has its nose behind
        return {
          tunnel: car.tunnel,
          end: car.first || car.last,
          seeThrough: train.opacity < 1 || state === STATE.estimated,
          data: [
            ...at, car.heading[0] * back, car.heading[1] * back,
            car.length / realLength, wider, height, ...paint, train.opacity, state, levels[i] * width * (car.tunnel ? 1.6 : 0.6),
          ],
        };
      });
    });
    this.far = Math.max(0, Math.min(1, (wider - 2.2) / 2));
    this.px = px;
  }
  private far = 0;
  private px = 0;

  private uniform(gl: WebGL2RenderingContext, name: string): WebGLUniformLocation | null {
    return gl.getUniformLocation(this.program!, name);
  }

  private draw(gl: WebGL2RenderingContext, main: ArrayLike<number>, drawCars: () => void): void {
    if (this.cars.length === 0) return;
    gl.useProgram(this.program);
    const uniform = (name: string) => this.uniform(gl, name);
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
    gl.uniform1i(uniform("guess"), this.option);
    const [bearing, pitch] = [this.map.getBearing(), this.map.getPitch()].map((degrees) => (degrees * Math.PI) / 180);
    gl.uniform3f(uniform("up"), -Math.sin(bearing) * Math.sin(pitch), -Math.cos(bearing) * Math.sin(pitch), Math.cos(pitch));
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    gl.frontFace(gl.CCW);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1, 1);
    drawCars();
    gl.bindVertexArray(null);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.cullFace(gl.BACK);
    gl.disable(gl.CULL_FACE);
  }

  /** `again`: over what is already drawn, so without the see-through ones, which would add up. */
  private drawCars(gl: WebGL2RenderingContext, tunnel: boolean, again = false): void {
    const uniform = (name: string) => this.uniform(gl, name);
    const cars = this.cars.filter((car) => car.tunnel === tunnel && !(again && car.seeThrough));
    const groups = [true, false].map((end) => ({
      end,
      data: new Float32Array(cars.filter((car) => car.end === end).flatMap((car) => car.data)),
      ...this.drawables.get(end ? CIVIA.end : CIVIA.middle)!,
    }));
    // From the inside out, so that nothing shows through a train that is fading.
    for (const { pass, outline } of [
      { pass: PASS.faces, outline: 0 },
      { pass: PASS.lines, outline: 0 },
      { pass: PASS.edge, outline: EDGE_PX },
      { pass: PASS.outline, outline: INK_PX },
    ]) {
      gl.uniform1i(uniform("pass"), pass);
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
    attribute(6, 2, INSTANCE, 11, 1);
    gl.bindVertexArray(null);
    return { vao, instances, count: corners.length / STRIDE, mode };
  }
}

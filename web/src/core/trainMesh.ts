/**
 * The shape of the trains, in metres: our own models, after the look and the
 * sizes of the ones that run in Madrid, without any logo. A car is a skin
 * stretched over a row of cross sections, plus some boxes on its roof.
 *
 * x goes forward, y to the left and z up; the car is centred on x.
 */

/** What each face is, so that the colours can change with the state of the train. */
export const PART = { body: 0, paint: 1, glass: 2, roof: 3, under: 4, door: 5, stripe: 6 } as const;
type Part = (typeof PART)[keyof typeof PART];
type Point = [number, number, number];

export interface Mesh {
  /** x, y, z, normal x, y, z, part: 7 numbers per corner, 3 corners per triangle. */
  faces: Float32Array;
  /** The edges worth a line: x, y, z, normal and part, 2 ends per edge. */
  edges: Float32Array;
}

export interface TrainModel {
  cars: number;
  /** Length of a car, width and height, in metres. */
  size: [number, number, number];
  gap: number;
  /** The car at each end, its nose ahead, and the ones between them. */
  end: Mesh;
  middle: Mesh;
}

/** Half of a cross section, from the bottom to the middle of the roof: [left, up]. */
type Section = [number, number][];
/** What there is between each two points of the section. */
const ROWS: Part[] = [PART.under, PART.body, PART.stripe, PART.body, PART.glass, PART.body, PART.paint, PART.roof, PART.roof, PART.roof];

const CIVIA: Section = [
  [1.3, 0.25], [1.42, 1.0], [1.47, 1.2], [1.47, 1.48], [1.47, 1.8], [1.47, 2.85], [1.43, 3.02], [1.38, 3.22], [1.12, 3.68], [0.65, 3.88], [0, 3.92],
];
const BOXY: Section = [
  [1.35, 0.25], [1.45, 1.0], [1.45, 1.2], [1.45, 1.48], [1.45, 1.8], [1.45, 2.85], [1.45, 3.05], [1.42, 3.28], [1.28, 3.62], [0.85, 3.82], [0, 3.86],
];

/** A place along the car, with how much of the full section is left there. */
interface Slice {
  x: number;
  /** Share of the width, and height of the roof. */
  wide?: number;
  top?: number;
}

const angleCosine = 0.82; // edges sharper than about 35° get a line

class Builder {
  private readonly triangles: number[] = [];
  private readonly sides = new Map<string, { a: Point; b: Point; normal: Point; part: Part; line: boolean }>();

  /** A flat face, its corners counterclockwise from outside. */
  quad(corners: [Point, Point, Point, Point], part: Part): void {
    const [a, b, c, d] = corners;
    const normal = unit(cross(minus(c, a), minus(d, b)));
    if (!normal) return;
    for (const corner of [a, b, c, a, c, d]) this.triangles.push(...corner, ...normal, part);
    [[a, b], [b, c], [c, d], [d, a]].forEach(([from, to]) => this.side(from, to, normal, part));
  }

  private side(a: Point, b: Point, normal: Point, part: Part): void {
    const key = [a, b].map((point) => point.map((value) => value.toFixed(3)).join()).sort().join("|");
    const other = this.sides.get(key);
    if (!other) this.sides.set(key, { a, b, normal, part, line: true });
    // Two faces that go on smoothly, of the same thing: no line between them.
    else other.line = other.part !== part || dot(other.normal, normal) < angleCosine;
  }

  box([x0, x1]: [number, number], half: number, [z0, z1]: [number, number], part: Part): void {
    const at = (x: number, y: number, z: number): Point => [x, y, z];
    this.quad([at(x0, -half, z1), at(x1, -half, z1), at(x1, half, z1), at(x0, half, z1)], part);
    this.quad([at(x1, -half, z0), at(x1, half, z0), at(x1, half, z1), at(x1, -half, z1)], part);
    this.quad([at(x0, half, z0), at(x0, -half, z0), at(x0, -half, z1), at(x0, half, z1)], part);
    this.quad([at(x0, -half, z0), at(x1, -half, z0), at(x1, -half, z1), at(x0, -half, z1)], part);
    this.quad([at(x1, half, z0), at(x0, half, z0), at(x0, half, z1), at(x1, half, z1)], part);
  }

  /** The skin over the slices, back to front, closed at both ends. */
  skin(section: Section, slices: Slice[], partAt: (row: number, x: number) => Part, caps: { back: Part; front: Part }): void {
    const [, floor] = section[0];
    const [, roof] = section[section.length - 1];
    const place = ({ x, wide = 1, top = roof }: Slice, k: number, side: 1 | -1): Point => {
      const [y, z] = section[k];
      return [x, y * wide * side, floor + ((z - floor) * (top - floor)) / (roof - floor)];
    };
    for (let i = 0; i + 1 < slices.length; i++) {
      const [back, front] = [slices[i], slices[i + 1]];
      for (let k = 0; k + 1 < section.length; k++) {
        const part = partAt(k, (back.x + front.x) / 2);
        this.quad([place(front, k, 1), place(back, k, 1), place(back, k + 1, 1), place(front, k + 1, 1)], part);
        this.quad([place(back, k, -1), place(front, k, -1), place(front, k + 1, -1), place(back, k + 1, -1)], part);
      }
    }
    for (const [slice, part, ahead] of [[slices[0], caps.back, false], [slices[slices.length - 1], caps.front, true]] as const) {
      for (let k = 0; k + 1 < section.length; k++) {
        const [l0, l1, r0, r1] = [place(slice, k, 1), place(slice, k + 1, 1), place(slice, k, -1), place(slice, k + 1, -1)];
        this.quad(ahead ? [r0, l0, l1, r1] : [l0, r0, r1, l1], part);
      }
    }
  }

  build(): Mesh {
    const lines = [...this.sides.values()].filter(({ line, a, b }) => line && dot(minus(a, b), minus(a, b)) > 1e-6);
    return {
      faces: new Float32Array(this.triangles),
      edges: new Float32Array(lines.flatMap(({ a, b, normal, part }) => [...a, ...normal, part, ...b, ...normal, part])),
    };
  }
}

const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Point, b: Point): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Point, b: Point): Point => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Point): Point | null => {
  const length = Math.hypot(...a);
  return length < 1e-9 ? null : [a[0] / length, a[1] / length, a[2] / length];
};

const DOOR = 1.5;
const PILLAR = 0.35;

/** Slices between two ends, cut where the doors and their pillars start and finish. */
function sides(from: number, to: number, doors: number[]): Slice[] {
  const cuts = doors.flatMap((x) => [x - DOOR / 2 - PILLAR, x - DOOR / 2, x + DOOR / 2, x + DOOR / 2 + PILLAR]);
  return [from, ...cuts, to].map((x) => ({ x }));
}
/** The plain side of a car: windows between the doors. */
const plain = (doors: number[]) => (row: number, x: number): Part => {
  const away = Math.min(...doors.map((door) => Math.abs(x - door)));
  if (row >= 1 && row <= 4 && away < DOOR / 2) return row === 4 ? PART.glass : PART.door;
  if (row === 4 && away < DOOR / 2 + PILLAR) return PART.body;
  return ROWS[row];
};

/** Like the Civia: long sloping nose, red all around the windscreen, five cars. */
function civia(): TrainModel {
  const half = 9.6;
  const middleDoors = [-4.6, 4.6];
  const middle = new Builder();
  middle.skin(CIVIA, sides(-half, half, middleDoors), plain(middleDoors), { back: PART.under, front: PART.under });
  middle.box([-8, -1], 0.85, [3.8, 4.2], PART.under);
  middle.box([1, 8], 0.85, [3.8, 4.2], PART.under);

  const doors = [-5.2, 1.6];
  const end = new Builder();
  const nose: Slice[] = [
    { x: 5.4 }, { x: 6.2, top: 3.86 }, { x: 7.4, wide: 0.97, top: 3.35 }, { x: 8.4, wide: 0.9, top: 2.6 }, { x: 9.1, wide: 0.78, top: 1.9 }, { x: half, wide: 0.6, top: 1.35 },
  ];
  const side = plain(doors);
  end.skin(
    CIVIA,
    [...sides(-half, 4.4, doors), ...nose],
    (row, x) => {
      if (x < 4.4) return side(row, x);
      if (row === 0) return PART.under;
      if (x < 5.4) return row === 4 ? PART.glass : row >= 7 ? PART.roof : row === 6 ? PART.paint : PART.body;
      if (row >= 7 && x > 6.2 && x < 8.4) return PART.glass; // windscreen
      if (x < 6.2 && row >= 7) return PART.roof;
      return row === 1 && x > 8.4 ? PART.body : PART.paint;
    },
    { back: PART.under, front: PART.under },
  );
  end.box([-8.4, -1], 0.85, [3.8, 4.2], PART.under);
  end.box([0, 4.6], 0.85, [3.8, 4.15], PART.under);
  return { cars: 5, size: [2 * half, 2.94, 4.2], gap: 0.5, end: end.build(), middle: middle.build() };
}

/** Like the class 446: square, a short raked front with a white panel under the windscreen, three cars. */
function class446(): TrainModel {
  const half = 12.5;
  const middleDoors = [-7.6, 0, 7.6];
  const middle = new Builder();
  middle.skin(BOXY, sides(-half, half, middleDoors), plain(middleDoors), { back: PART.under, front: PART.under });
  middle.box([-5, 5], 1.0, [3.7, 4.05], PART.under);

  const doors = [-8.2, -0.8, 6.4];
  const end = new Builder();
  const side = plain(doors);
  end.skin(
    BOXY,
    [...sides(-half, 9.4, doors), { x: 11 }, { x: 11.35, top: 3.7 }, { x: 11.9, wide: 0.97, top: 2.55 }, { x: half, wide: 0.93, top: 1.45 }],
    (row, x) => {
      if (x < 9.4) return side(row, x);
      if (row === 0) return PART.under;
      if (x < 11) return row === 4 ? PART.glass : row >= 5 ? PART.paint : row === 2 ? PART.stripe : PART.body;
      if (x < 11.35) return row >= 4 ? PART.paint : PART.body;
      if (x < 11.9) return row >= 7 ? PART.glass : row >= 4 ? PART.paint : PART.body;
      return PART.body;
    },
    { back: PART.under, front: PART.under },
  );
  end.box([-10, 8], 0.95, [3.7, 4.1], PART.under);
  return { cars: 3, size: [2 * half, 2.9, 4.19], gap: 0.6, end: end.build(), middle: middle.build() };
}

export const MODELS = { civia: civia(), class446: class446() };

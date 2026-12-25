import { describe, expect, it } from "vitest";
import { MODELS, type Mesh } from "../../src/core/trainMesh.js";

const STRIDE = 7;
const corners = ({ faces }: Mesh) => Array.from({ length: faces.length / STRIDE }, (_, i) => [...faces.subarray(i * STRIDE, (i + 1) * STRIDE)]);
const meshes = Object.entries(MODELS).flatMap(([name, model]) => [
  { name: `${name}, end`, model, mesh: model.end },
  { name: `${name}, middle`, model, mesh: model.middle },
]);

describe.each(meshes)("$name", ({ model, mesh }) => {
  const [length, width] = model.size;

  it("has the size of the real car", () => {
    const [xs, ys, zs] = [0, 1, 2].map((axis) => corners(mesh).map((corner) => corner[axis]));
    expect(Math.max(...xs)).toBeCloseTo(length / 2);
    expect(Math.min(...xs)).toBeCloseTo(-length / 2);
    expect(Math.abs(Math.max(...ys) * 2 - width)).toBeLessThan(0.02);
    expect(Math.max(...zs)).toBeLessThan(4.3);
  });

  it("is the same on both sides, with every face turned outwards", () => {
    let volume = 0;
    let sideways = 0;
    const all = corners(mesh);
    for (let i = 0; i < all.length; i += 3) {
      const [[ax, ay, az], [bx, by, bz], [cx, cy, cz]] = all.slice(i, i + 3);
      volume += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
      const [ux, uy, uz, vx, vy, vz] = [bx - ax, by - ay, bz - az, cx - ax, cy - ay, cz - az];
      sideways += uz * vx - ux * vz;
      // The normal agrees with the order of the corners.
      const [, , , nx, ny, nz] = all[i];
      expect((uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz).toBeGreaterThanOrEqual(-1e-3);
    }
    expect(volume).toBeGreaterThan(length * width * 2);
    expect(sideways).toBeCloseTo(0, 2);
  });

  it("is light enough for a phone", () => {
    expect(mesh.faces.length / STRIDE / 3).toBeLessThan(800);
    expect(mesh.edges.length).toBeGreaterThan(0);
  });
});

it("the trains are as long as the real ones", () => {
  const total = ({ cars, size, gap }: (typeof MODELS)["civia"]) => cars * size[0] + (cars - 1) * gap;
  expect(total(MODELS.civia)).toBeCloseTo(98.05, 0);
  expect(total(MODELS.class446)).toBeCloseTo(76, 0);
});

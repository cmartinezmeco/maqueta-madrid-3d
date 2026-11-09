/** Test trains: fake vehicles that run along real shapes, always labelled as test data. */
import { pointAt, type LonLat, type Path } from "./geometry.js";

export interface TestTrain {
  path: number;
  offset: number; // meters
  speed: number; // meters per second (negative: opposite direction)
}

/** Small deterministic PRNG (mulberry32) so every session shows the same trains. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeTestTrains(paths: Path[], count: number, seed: number): TestTrain[] {
  const rnd = random(seed);
  return Array.from({ length: count }, (_, i) => {
    const path = i % paths.length;
    const speed = (10 + rnd() * 15) * (rnd() < 0.5 ? -1 : 1); // 36 to 90 km/h
    return { path, offset: rnd() * paths[path].length, speed };
  });
}

export function trainPosition(paths: Path[], train: TestTrain, seconds: number): LonLat {
  return pointAt(paths[train.path], train.offset + train.speed * seconds);
}

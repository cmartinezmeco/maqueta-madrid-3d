/**
 * CPU cost of one ingestion cycle over the real capture (spec 001, RF-24 and RF-25).
 *
 * For every capture cycle: decode the three feeds, keep Madrid, build the snapshot
 * and serialise it to JSON. Files are loaded into memory first, so disk I/O is not
 * measured (the ingestion receives the bodies over the network, which is not CPU).
 *
 * Three measurements, because no single one is right on its own:
 * - warm CPU per cycle: main-thread CPU of REPEATS runs of the same cycle, divided
 *   by REPEATS (the thread CPU clock only advances in steps of a few ms here);
 * - wall time of a single run: an upper bound of its main-thread CPU, and it
 *   includes garbage collection pauses;
 * - cold first call: a fresh process per sample, timing only its first cycle,
 *   which is what a freshly started ingestion worker would pay.
 *
 * Usage: npm run bench [-- --root ../data/capture --min-cycles 500 --cold-samples 15]
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { buildSnapshot, type Feeds } from "../src/snapshot.js";
import { buildCycles, percentile, type LogRecord } from "./cycles.js";

const REPEATS = 20;

const args = process.argv.slice(2);
const arg = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const root = resolve(arg("root", "../data/capture"));
const minCycles = Number(arg("min-cycles", "500"));
const coldSamples = Number(arg("cold-samples", "15"));
const coldIndex = args.includes("--cold") ? Number(arg("cold", "0")) : null;

function loadInputs() {
  const records: LogRecord[] = readFileSync(join(root, "log.jsonl"), "utf8")
    .split("\n")
    .flatMap((line) => {
      try {
        return line ? [JSON.parse(line) as LogRecord] : [];
      } catch {
        return []; // half-written last line
      }
    });
  const files = new Map<string, Uint8Array>();
  const load = (path: string) => {
    let data = files.get(path);
    if (!data) {
      data = readFileSync(join(root, path));
      files.set(path, data);
    }
    return data;
  };
  return buildCycles(records).map((c) => ({
    bytes: c.bytes,
    feeds: { positions: load(c.positions), trips: load(c.trips), alerts: load(c.alerts) } as Feeds,
  }));
}

const threadMs = (start: NodeJS.CpuUsage) => {
  const used = process.threadCpuUsage(start);
  return (used.user + used.system) / 1000;
};

function cycle(feeds: Feeds): string {
  return JSON.stringify(buildSnapshot(feeds, Math.floor(Date.now() / 1000)));
}

const inputs = loadInputs();

if (coldIndex !== null) {
  // Child process: time only the very first cycle and report it.
  const cpu0 = process.threadCpuUsage();
  const wall0 = performance.now();
  cycle(inputs[coldIndex].feeds);
  const wallMs = performance.now() - wall0;
  console.log(JSON.stringify({ cpuMs: threadMs(cpu0), wallMs }));
  process.exit(0);
}

if (inputs.length < minCycles) {
  console.warn(`WARNING: only ${inputs.length} cycles in the capture (spec asks for at least ${minCycles}).`);
}

// The 1 % largest inputs, reported apart so they are never averaged away.
const bySize = inputs.map((input, i) => [input.bytes, i] as const).sort((a, b) => b[0] - a[0]);
const largest = bySize.slice(0, Math.max(1, Math.ceil(inputs.length / 100))).map(([, i]) => i);

// Cold: fresh processes, cycling over the largest inputs (worst case).
const tsx = fileURLToPath(new URL("../node_modules/.bin/tsx", import.meta.url));
const script = fileURLToPath(import.meta.url);
const cold = { cpuMs: [] as number[], wallMs: [] as number[] };
for (let s = 0; s < coldSamples; s++) {
  const index = largest[s % largest.length];
  const child = spawnSync(tsx, [script, "--root", root, "--cold", String(index)], { encoding: "utf8" });
  if (child.status !== 0) throw new Error(`cold sample failed: ${child.stderr}`);
  const sample = JSON.parse(child.stdout.trim().split("\n").pop()!);
  cold.cpuMs.push(sample.cpuMs);
  cold.wallMs.push(sample.wallMs);
}

// Warm up the JIT before the steady-state measurements.
for (const input of inputs.slice(0, 30)) cycle(input.feeds);

const warmCpuMs: number[] = [];
const singleWallMs: number[] = [];
const jsonBytes: number[] = [];
const gzipBytes: number[] = [];
for (const input of inputs) {
  const wall0 = performance.now();
  const json = cycle(input.feeds);
  singleWallMs.push(performance.now() - wall0);

  const cpu0 = process.threadCpuUsage();
  for (let r = 0; r < REPEATS; r++) cycle(input.feeds);
  warmCpuMs.push(threadMs(cpu0) / REPEATS);

  const encoded = Buffer.from(json);
  jsonBytes.push(encoded.length);
  gzipBytes.push(gzipSync(encoded).length);
}

const stats = (values: number[]) => ({
  median: percentile(values, 50),
  p95: percentile(values, 95),
  max: Math.max(...values),
});
const result = {
  measuredAt: new Date().toISOString(),
  machine: { cpu: cpus()[0]?.model ?? "unknown", node: process.version },
  cycles: inputs.length,
  largestOnePercent: largest.length,
  warmCpuMs: stats(warmCpuMs),
  warmCpuMsLargest: Math.max(...largest.map((i) => warmCpuMs[i])),
  singleWallMs: stats(singleWallMs),
  cold: { samples: coldSamples, cpuMs: stats(cold.cpuMs), wallMs: stats(cold.wallMs) },
  snapshotBytes: { json: stats(jsonBytes), gzip: stats(gzipBytes) },
};

const out = resolve("../data/bench");
mkdirSync(out, { recursive: true });
const file = join(out, `cpu-${result.measuredAt.replace(/[:.]/g, "")}.json`);
writeFileSync(file, JSON.stringify(result, null, 2));

const f = (x: number) => x.toFixed(2);
const line = (name: string, s: { median: number; p95: number; max: number }) =>
  console.log(`${name.padEnd(22)} median ${f(s.median)} · p95 ${f(s.p95)} · max ${f(s.max)} ms`);
console.log(`Machine: ${result.machine.cpu} · Node ${result.machine.node}`);
console.log(`Cycles: ${result.cycles} (largest 1 %: ${largest.length})`);
line("Warm CPU per cycle", result.warmCpuMs);
console.log(`${"".padEnd(22)} largest 1 %: ${f(result.warmCpuMsLargest)} ms`);
line("Single-run wall time", result.singleWallMs);
line(`Cold CPU (${coldSamples} runs)`, result.cold.cpuMs);
line("Cold wall", result.cold.wallMs);
console.log(
  `Snapshot: JSON median ${result.snapshotBytes.json.median} B, max ${result.snapshotBytes.json.max} B · ` +
    `gzip median ${result.snapshotBytes.gzip.median} B`,
);
console.log(`Saved to ${file}`);

// Prepares local data for the test scene (not committed):
// - public/data/shapes.json: Renfe shapes of the Madrid lines (one direction each)
// - public/data/feeds/: the last captured cycles of the three GTFS-RT feeds, for the decoding worker
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../..");
const out = resolve(here, "../public/data");
const CYCLES = 30;

// Shapes: trim Renfe's padding, keep Madrid ("10_") and one direction per line.
const lines = readFileSync(join(repo, "data/gtfs/static/shapes.txt"), "utf8").split(/\r?\n/);
const header = lines[0].split(",").map((h) => h.trim());
const col = (name) => header.indexOf(name);
const shapes = new Map();
for (const line of lines.slice(1)) {
  if (!line.trim()) continue;
  const cells = line.split(",").map((c) => c.trim());
  const id = cells[col("shape_id")];
  if (!id.startsWith("10_") || id.endsWith("_INV")) continue;
  if (!shapes.has(id)) shapes.set(id, []);
  shapes.get(id).push([Number(cells[col("shape_pt_sequence")]), Number(cells[col("shape_pt_lon")]), Number(cells[col("shape_pt_lat")])]);
}
const round = (x) => Math.round(x * 1e5) / 1e5;
const shapeList = [...shapes].map(([id, pts]) => ({
  id,
  coords: pts.sort((a, b) => a[0] - b[0]).map(([, lon, lat]) => [round(lon), round(lat)]),
}));
mkdirSync(join(out, "feeds"), { recursive: true });
writeFileSync(join(out, "shapes.json"), JSON.stringify(shapeList));

// Feeds: rebuild capture cycles from the log (latest stored file of every feed).
const key = { vehicle_positions: "positions", trip_updates: "trips", alerts: "alerts" };
const latest = {};
const cycles = [];
for (const raw of readFileSync(join(repo, "data/capture/log.jsonl"), "utf8").split("\n")) {
  let r;
  try { r = JSON.parse(raw); } catch { continue; }
  const k = key[r.feed];
  if (!k) continue;
  if (r.result === "ok" && r.changed && r.path) latest[k] = r.path;
  if (k === "alerts" && latest.positions && latest.trips && latest.alerts) cycles.push({ ...latest });
}
const chosen = cycles.slice(-CYCLES).map((c, i) => {
  const files = {};
  for (const [kind, path] of Object.entries(c)) {
    const name = `${String(i).padStart(3, "0")}-${kind}.pb`;
    copyFileSync(join(repo, "data/capture", path), join(out, "feeds", name));
    files[kind] = `data/feeds/${name}`;
  }
  return files;
});
writeFileSync(join(out, "feeds/index.json"), JSON.stringify(chosen));
console.log(`shapes: ${shapeList.length} (${shapeList.map((s) => s.id).join(", ")}) · feed cycles: ${chosen.length}`);

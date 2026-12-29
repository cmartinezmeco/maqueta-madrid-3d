/**
 * Writes dist/licenses.txt with the notices of the libraries that travel
 * inside the published code: their licences ask for it. MapLibre comes with
 * its own dependencies already inside, so they are listed too.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("..", import.meta.url));
const modules = join(web, "node_modules");
const manifest = (name) => JSON.parse(readFileSync(join(modules, name, "package.json"), "utf8"));

/** Published without a licence file or field; the one of its repository. */
const DECLARED = {
  "gtfs-realtime-bindings": "Apache-2.0 (https://github.com/MobilityData/gtfs-realtime-bindings). Full text under «long».",
};
const inMapLibre = Object.keys(manifest("maplibre-gl").dependencies).filter((name) => !name.startsWith("@types/"));

/** Some libraries only write their licence at the end of their README. */
function licenceInReadme(name) {
  const file = readdirSync(join(modules, name)).find((entry) => /^readme/i.test(entry));
  const text = file && readFileSync(join(modules, name, file), "utf8");
  return text?.match(/^#+ licen[cs]e.*\n([\s\S]*Permission is hereby granted[\s\S]*)/im)?.[1].trim();
}

const parts = ["maplibre-gl", "gtfs-realtime-bindings", "protobufjs", "long", ...inMapLibre].map((name) => {
  const { version } = manifest(name);
  const file = readdirSync(join(modules, name)).find((entry) => /^licen[cs]e/i.test(entry));
  const text = DECLARED[name] ?? (file ? readFileSync(join(modules, name, file), "utf8").trim() : licenceInReadme(name));
  if (!text) throw new Error(`${name} does not include its licence`);
  return `${name} ${version}\n\n${text}`;
});
writeFileSync(join(web, "dist/licenses.txt"), `Libraries in this site and their licences\n\n${parts.join(`\n\n${"-".repeat(72)}\n\n`)}\n`);
console.log(`Licences of ${parts.length} libraries`);

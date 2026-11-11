import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** wrangler.jsonc allows comments; strip whole-line ones before parsing. */
const config = JSON.parse(
  readFileSync(fileURLToPath(new URL("../wrangler.jsonc", import.meta.url).href), "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n"),
);

const workers = [
  { name: config.name, vars: config.vars, triggers: config.triggers, d1: config.d1_databases },
  ...Object.values(config.env as Record<string, any>).map((env) => ({
    name: env.name,
    vars: env.vars,
    triggers: env.triggers ?? config.triggers,
    d1: env.d1_databases,
  })),
];

describe("the three ingestion Workers", () => {
  it("cover slots 0, 1 and 2 once each, with distinct names", () => {
    expect(workers.map((w) => w.vars?.SLOT).sort()).toEqual(["0", "1", "2"]);
    expect(new Set(workers.map((w) => w.name)).size).toBe(3);
  });

  it("download 20 s apart, a few seconds after Renfe publishes (:57, :17, :37)", () => {
    const seconds = workers.map((w) => Number(w.vars?.TARGET_SECOND)).sort((a, b) => a - b);
    expect(seconds).toEqual([2, 22, 42]);
  });

  it("all run every minute and use the same database", () => {
    for (const worker of workers) {
      expect(worker.triggers.crons).toEqual(["* * * * *"]);
      expect(worker.d1).toHaveLength(1);
      expect(worker.d1[0]).toMatchObject({ binding: "DB", database_id: config.d1_databases[0].database_id });
    }
  });
});

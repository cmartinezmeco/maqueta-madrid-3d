/** The SQL against a real SQLite, with the project's own migrations. */
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { DROP_OLD_RECENT, KEEP_RECENT, SELECT_RECENT, UPSERT_SNAPSHOT } from "../src/statements.js";

const MIGRATIONS = fileURLToPath(new URL("../../migrations/", import.meta.url).href);
const T = 1_798_197_000;
let db: DatabaseSync;

beforeEach(() => {
  db = new DatabaseSync(":memory:");
  for (const file of readdirSync(MIGRATIONS).sort()) db.exec(readFileSync(MIGRATIONS + file, "utf8"));
});

/** What a round does when it brings new positions, in the order of `d1Store.save`. */
function round(second: number, body = `at ${second}`) {
  db.prepare(KEEP_RECENT).run();
  db.prepare(UPSERT_SNAPSHOT).run("positions", body, T + second, (T + second + 5) * 1000);
  db.prepare(DROP_OLD_RECENT).run(T + second);
}
const recent = () => db.prepare(SELECT_RECENT).all().map((row) => Number(row.source_ts) - T);
const stored = () => Number(db.prepare("SELECT COUNT(*) AS n FROM recent_positions").get()!.n);

describe("recent positions", () => {
  it("are none after the first round, and then the ones before the current", () => {
    expect(recent()).toEqual([]);
    round(0);
    expect(recent()).toEqual([]);
    round(20);
    round(40);
    expect(recent()).toEqual([0, 20]);
    expect(db.prepare(SELECT_RECENT).all()[1]).toEqual({ source_ts: T + 20, body_b64: "at 20", fetched_at_ms: (T + 25) * 1000 });
  });

  it("go back two minutes and never grow beyond that", () => {
    for (let s = 0; s <= 600; s += 20) round(s);
    expect(recent()).toEqual([480, 500, 520, 540, 560, 580]);
    expect(stored()).toBe(6);
  });

  it("are the same if a round is saved twice", () => {
    round(0);
    round(20);
    round(20);
    expect(recent()).toEqual([0]);
  });

  it("do not lose the current positions to a slow round that ends late", () => {
    round(0);
    round(40);
    round(20, "late");
    expect(db.prepare("SELECT body_b64 FROM feed_snapshot").get()).toEqual({ body_b64: "at 40" });
    expect(recent()).toEqual([0]);
  });

  it("are not used after a cut of Renfe", () => {
    round(0);
    round(20);
    round(900);
    expect(recent()).toEqual([]);
  });
});

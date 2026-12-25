import { describe, expect, it } from "vitest";
import { cardOf, closingText, delayText } from "../../src/core/card.js";
import type { TripStatus } from "../../src/core/delays.js";
import type { Vehicle } from "../../src/core/madrid.js";
import { PathBuilder } from "../../src/core/placement.js";
import type { Notice } from "../../src/core/status.js";
import { applySnapshot, EMPTY_FLEET, TripBook, type Fleet, type Snapshot } from "../../src/core/tracking.js";
import { day, north, squareOutline, straightRoute, trip } from "../support/tracks.js";

const BASE = 1_794_178_800;
const T = BASE + 14 * 3600;
const at = (minutes: number) => 14 * 3600 + minutes * 60;
const LINE: [string, number][] = [["A", 0], ["B", 3000], ["C", 6000], ["D", 9000], ["E", 12_000]];
const paths = new PathBuilder({ routes: { c1: straightRoute("C1", LINE) } }, squareOutline(1000, 10_000));
const stops: [string, number][] = [["A", at(0)], ["B", at(10)], ["C", at(20)], ["D", at(30)], ["E", at(40)]];
const book = new TripBook([day(BASE, [trip("10T", "C1", stops), trip("10X", "C1", stops)])], paths);
const names = { C: { name: "Madrid-Atocha Cercanías" }, B: { name: "Recoletos" }, D: { name: "Sol" }, E: { name: "Parla" } };

const vehicle = (m: number, tripId = "10T", extra: Partial<Vehicle> = {}): Vehicle =>
  ({ tripId, position: north(m), status: "IN_TRANSIT_TO", stopId: LINE.filter(([, s]) => s <= m).pop()![0], ...extra });
const trips = (delayS: number | null, extra: Partial<TripStatus> = {}): Snapshot["trips"] => new Map([["10T", { delayS, canceled: false, skipped: [], ...extra }]]);
const send = (fleet: Fleet, s: number, vehicles: Vehicle[], status: Snapshot["trips"] = null, tripsTs?: number) =>
  applySnapshot(fleet, { ts: T + s, vehicles, trips: status, tripsTs }, { now: T + s, book, inService: true });
const card = (fleet: Fleet, s: number) => cardOf(fleet.trains.get("10T")!, T + s, T + s, names);

describe("the card of a train (RF-20)", () => {
  it("tells everything about a real one", () => {
    expect(card(send(EMPTY_FLEET, 0, [vehicle(3500)], trips(240)), 35)).toEqual({
      line: "C1", destination: "Parla", delay: "va con 4 min de retraso", next: "Atocha", kind: "real", position: "Dato real · posición de hace 35 s", brief: "Dato real · hace 35 s",
    });
  });

  it("goes on to the next station once the train is at one, and skips the ones it will not serve", () => {
    const stopped = vehicle(6000, "10T", { status: "STOPPED_AT" });
    expect(card(send(EMPTY_FLEET, 0, [stopped]), 5).next).toBe("Sol");
    expect(card(send(EMPTY_FLEET, 0, [stopped], trips(0, { skipped: ["D"] })), 5).next).toBe("Parla");
    // Renfe cuts it short: it ends at C.
    const short = card(send(EMPTY_FLEET, 0, [vehicle(3500)], trips(0, { skipped: ["D", "E"] })), 5);
    expect(short).toMatchObject({ destination: "Atocha", next: "Atocha" });
    expect(card(send(EMPTY_FLEET, 0, [stopped], trips(0, { skipped: ["D", "E"] })), 5).next).toBeNull();
  });

  it("agrees with where the train is drawn, not with where Renfe already has it", () => {
    const fleet = send(send(EMPTY_FLEET, 0, [vehicle(5900)]), 40, [vehicle(6400)]);
    expect(card(fleet, 41).next).toBe("Atocha");
    expect(card(fleet, 80).next).toBe("Sol");
  });

  it("says when the position is doubtful, but not of one stopped at a station", () => {
    const go = (extra: Partial<Vehicle>) => {
      let fleet = EMPTY_FLEET;
      for (let s = 0; s <= 240; s += 20) fleet = send(fleet, s, [vehicle(6000, "10T", extra)]);
      return card(fleet, 245).position;
    };
    expect(go({})).toBe("Dato real · posición sin renovar desde hace 4 min");
    expect(go({ status: "STOPPED_AT" })).toBe("Dato real · posición de hace 4 min");
  });

  it("says that an estimated one is an estimation, with the age of its last real position (RF-23)", () => {
    let fleet = send(EMPTY_FLEET, 0, [vehicle(3500), vehicle(4000, "10X")]);
    for (let s = 20; s <= 60; s += 20) fleet = send(fleet, s, [vehicle(4000, "10X")]);
    expect(card(fleet, 90)).toMatchObject({ kind: "estimated", position: "Posición estimada · la última real es de hace 1 min", brief: "Estimado · último dato real, hace 1 min" });
    expect(card(send(fleet, 100, [vehicle(4500), vehicle(4000, "10X")]), 105)).toMatchObject({ kind: "real", position: "Dato real · posición de hace 5 s" });
  });

  it("does without the names of the stations until they come", () => {
    const fleet = send(EMPTY_FLEET, 0, [vehicle(3500)]);
    expect(cardOf(fleet.trains.get("10T")!, T, T, {})).toMatchObject({ line: "C1", destination: null, next: null });
  });
});

describe("the delay", () => {
  const text = (delayS: number | null, age = 0) =>
    delayText({ trip: { delayS, canceled: false, skipped: [] }, delayAt: delayS === null ? null : T - age }, T);

  it("is told in minutes", () => {
    expect([60, 300, 20, 0, -120, null].map((s) => text(s))).toEqual([
      "va con 1 min de retraso", "va con 5 min de retraso", "va a su hora", "va a su hora", "va 2 min adelantado", "sin retraso comunicado",
    ]);
  });

  it("is not told as current when the trips feed is old", () => {
    expect(text(300, 180)).toBe("va con 5 min de retraso");
    expect(text(300, 400)).toBe("iba con 5 min de retraso, según el último dato, de hace 6 min");
    expect(text(0, 400)).toBe("iba a su hora, según el último dato, de hace 6 min");
    const fleet = send(EMPTY_FLEET, 0, [vehicle(3500)], trips(300), T - 400);
    expect(card(fleet, 0).delay).toBe("iba con 5 min de retraso, según el último dato, de hace 6 min");
  });
});

describe("why the card closes (RF-24)", () => {
  const start = send(EMPTY_FLEET, 0, [vehicle(3500), vehicle(4000, "10X")]);
  const close = (fleet: Fleet, s: number, look: "moving" | "hidden" = "moving", notice: Notice | null = look === "hidden" ? { kind: "feed_lost" } : null) =>
    closingText(fleet, "10T", T + s, { look, notice });
  const without = (fleet: Fleet, from: number, to: number, status: Snapshot["trips"] = null) => {
    for (let s = from; s <= to; s += 20) fleet = send(fleet, s, [vehicle(4000, "10X")], status);
    return fleet;
  };

  it("does not while the train is on the model, real or estimated", () => {
    expect(close(start, 0)).toBeNull();
    expect(close(without(start, 20, 200), 210)).toBeNull();
  });

  it("not even in the middle of a fade that changes its place", () => {
    const back = send(send(EMPTY_FLEET, 0, [vehicle(5000)]), 20, [vehicle(3500)]);
    for (let s = 199; s <= 202; s += 0.1) expect(close(back, s)).toBeNull();
  });

  it("when it leaves the model", () => {
    const leaving = send(send(EMPTY_FLEET, 0, [vehicle(9500)]), 20, [vehicle(10_500)]);
    expect(close(leaving, 21)).toBeNull();
    expect(close(leaving, 60)).toBe("El tren ha salido de la maqueta");
  });

  it("not yet on coming back after a long time, until something is known (RF-38)", () => {
    expect(close(start, 660, "hidden", null)).toBeNull();
    expect(close(start, 660, "hidden")).toBe("Ya no llegan datos de este tren");
  });

  it("when Renfe cancels it, without saying that it has arrived", () => {
    expect(close(without(start, 20, 60, trips(null, { canceled: true })), 62)).toBe("Renfe ha cancelado este tren");
    expect(close(without(start, 20, 60, trips(null, { skipped: ["A", "B", "C", "D", "E"] })), 62)).toBe("Renfe ha cancelado este tren");
  });

  it("when it arrives, or we stop following it", () => {
    const short = trips(0, { skipped: ["C", "D", "E"] });
    expect(close(without(send(EMPTY_FLEET, 540, [vehicle(2800)], short), 560, 600, short), 601)).toBe("El tren ha llegado a su destino");
    // Too late to get to the edge in 10 min.
    const late = without(send(EMPTY_FLEET, 0, [vehicle(3500), vehicle(4000, "10X")], trips(1200)), 20, 660);
    expect(close(late, 661)).toMatch(/^Se ha dejado de seguir el tren/);
  });

  it("when the data stop coming", () => {
    expect(close(start, 0, "hidden")).toBe("Ya no llegan datos de este tren");
    expect(close(send(start, 20, []), 201)).toBe("Ya no llegan datos de este tren");
    expect(close(EMPTY_FLEET, 0)).toBe("Ya no llegan datos de este tren");
  });
});

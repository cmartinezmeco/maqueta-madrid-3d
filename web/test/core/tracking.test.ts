import { describe, expect, it } from "vitest";
import type { TripStatus } from "../../src/core/delays.js";
import { madridVehicles, type Vehicle } from "../../src/core/madrid.js";
import { positionAt, type Motion } from "../../src/core/motion.js";
import { isInModel, PathBuilder } from "../../src/core/placement.js";
import {
  applySnapshot,
  drawFleet,
  drawTrain,
  EMPTY_FLEET,
  expectedArrivalOf,
  isDoubtful,
  lostCount,
  positionAge,
  TripBook,
  type Context,
  type Fleet,
  type Snapshot,
} from "../../src/core/tracking.js";
import { decodeFixture, REAL_WINDOW, STRIKE_WINDOW } from "../support/renfe.js";
import { day, north, REAL_OUTLINE, REAL_TRACKS, squareOutline, straightRoute, trip } from "../support/tracks.js";

/** Service day of 09/11/2026, and a moment at 14:00 of it. */
const BASE = 1_794_178_800;
const T = BASE + 14 * 3600;
const at = (minutes: number) => 14 * 3600 + minutes * 60;

/** 12 km straight line, a stop every 3 km and 3 min; the model starts 1 km after A. */
const LINE: [string, number][] = [["A", 0], ["B", 3000], ["C", 6000], ["D", 9000], ["E", 12_000]];
const paths = new PathBuilder(
  { routes: { c1: straightRoute("C1", LINE), c1back: straightRoute("C1", [...LINE].reverse()) } },
  squareOutline(1000, 20_000),
);
const stops: [string, number][] = [["A", at(0)], ["B", at(3)], ["C", at(6)], ["D", at(9)], ["E", at(12)]];
const slow: [string, number][] = [["A", at(0)], ["B", at(10)], ["C", at(20)], ["D", at(30)], ["E", at(40)]];
const book = new TripBook(
  [day(BASE, [trip("10T", "C1", stops), trip("10S", "C1", slow), trip("10X", "C1", stops), trip("10Z", "C1", [["Y", at(0)], ["B", at(3)], ["C", at(6)], ["W", at(9)]])])],
  paths,
);

/** A train in transit at `metres`, after the station it has already left. */
const train = (metres: number, tripId = "10T"): Vehicle => ({
  tripId,
  position: north(metres),
  status: "IN_TRANSIT_TO",
  stopId: LINE.filter(([, m]) => m <= metres).pop()![0],
});
/** Another train, always there, so that the snapshots are never empty. */
const other = train(4000, "10X");

const status = (delayS: number | null, extra: Partial<TripStatus> = {}): TripStatus => ({ delayS, canceled: false, skipped: [], ...extra });

function send(fleet: Fleet, seconds: number, vehicles: Vehicle[], options: Partial<Context> & { trips?: Snapshot["trips"] } = {}): Fleet {
  const { trips = null, ...context } = options;
  return applySnapshot(fleet, { ts: T + seconds, vehicles, trips }, { now: T + seconds, book, inService: true, ...context });
}
/** Snapshots every 20 s from `from` to `to`, both included. */
function repeat(fleet: Fleet, from: number, to: number, vehicles: Vehicle[], options: Parameters<typeof send>[3] = {}): Fleet {
  for (let s = from; s <= to; s += 20) fleet = send(fleet, s, vehicles, options);
  return fleet;
}
const draw = (fleet: Fleet, seconds: number, id = "10T") => drawFleet(fleet, T + seconds).find((one) => one.id === id) ?? null;
/** Metres north of A of the drawn train. */
const metres = (fleet: Fleet, seconds: number, id = "10T") => {
  const drawn = draw(fleet, seconds, id);
  return drawn && Math.round((drawn.lat - 40.4) * 111_320);
};

describe("real trains", () => {
  it("appear with a fade and move to each new position", () => {
    let fleet = send(EMPTY_FLEET, 0, [train(3000)]);
    expect([0.25, 0.5, 1, 5].map((s) => draw(fleet, s)?.opacity)).toEqual([0.25, 0.5, 1, 1]);
    fleet = send(fleet, 20, [train(3400)]);
    expect([metres(fleet, 20), metres(fleet, 30), metres(fleet, 40)]).toEqual([3000, 3200, 3400]);
    expect(draw(fleet, 30)).toMatchObject({ line: "C1", estimated: false, opacity: 1 });
  });

  it("ignore a snapshot that is repeated or older", () => {
    const fleet = send(EMPTY_FLEET, 20, [train(3000)]);
    expect(send(fleet, 20, [train(5000)])).toBe(fleet);
    expect(send(fleet, 0, [train(5000)])).toBe(fleet);
  });

  it("never go back in the direction of the trip, whichever it is", () => {
    const back = new TripBook([day(BASE, [trip("10T", "C1", [...LINE].reverse().map(([stop], i) => [stop, at(3 * i)]))])], paths);
    const south = (m: number, stopId: string): Vehicle => ({ ...train(m), stopId });
    let fleet = send(EMPTY_FLEET, 0, [south(8000, "D")], { book: back });
    fleet = send(fleet, 20, [south(7600, "D")], { book: back });
    expect(metres(fleet, 40)).toBe(7600);
    fleet = send(fleet, 60, [south(8400, "D")], { book: back });
    expect(metres(fleet, 100)).toBe(7600);
  });

  it("wait up to 3 min when Renfe falls back to the last station, and then change place with a fade", () => {
    const atB: Vehicle = { ...train(3000), stopId: "B" };
    let fleet = send(EMPTY_FLEET, 0, [train(4000)]);
    fleet = repeat(fleet, 20, 180, [atB]);
    expect(metres(fleet, 199)).toBe(4000);
    fleet = send(fleet, 200, [atB]);
    expect(draw(fleet, 200.25)!.opacity).toBeCloseTo(0.5);
    expect(metres(fleet, 202)).toBe(3000);
    expect(draw(fleet, 202)!.opacity).toBe(1);
    // A new position in the middle of the fade does not cut it short.
    expect(draw(send(fleet, 200.6, [train(3300)]), 200.6)!.opacity).toBeCloseTo(0.2);
  });

  it("ignore an impossible position, even if it is the first one", () => {
    const impossible: Vehicle = { ...train(3400), position: north(11_000) };
    expect(send(EMPTY_FLEET, 0, [impossible]).trains.size).toBe(0);
    let fleet = send(EMPTY_FLEET, 0, [train(3400)]);
    fleet = send(fleet, 20, [impossible]);
    expect(metres(fleet, 40)).toBe(3400);
    expect(positionAge(fleet.trains.get("10T")!, T + 40)).toBe(40);
  });

  it("are not drawn without a trip in the schedule or where no track covers them (RF-19)", () => {
    expect(send(EMPTY_FLEET, 0, [train(3000, "10UNKNOWN")]).trains.size).toBe(0);
    // 10Z goes on from C, inside the model, to a station that no route has.
    let fleet = send(EMPTY_FLEET, 0, [train(5000, "10Z")]);
    expect(metres(fleet, 5, "10Z")).toBe(5000);
    fleet = send(fleet, 20, [train(6500, "10Z")]);
    expect(draw(fleet, 20.5, "10Z")!.opacity).toBeCloseTo(0.5);
    expect(draw(fleet, 21, "10Z")).toBeNull();
    expect(lostCount(fleet, T + 30)).toBe(0);
  });
});

describe("trains that have not left yet (RF-19)", () => {
  // The model reaches the first station, and the trip leaves it 10 min from now.
  const wide = new PathBuilder({ routes: { c1: straightRoute("C1", LINE) } }, squareOutline(-1000, 20_000));
  const later = (["A", "B", "C", "D", "E"] as const).map((stop, i): [string, number] => [stop, at(10 + 3 * i)]);
  const early = new TripBook([day(BASE, [trip("10T", "C1", later), trip("10X", "C1", stops)])], wide);
  const waiting: Vehicle = { tripId: "10T", position: north(0), status: "STOPPED_AT", stopId: "A" };
  const go = (fleet: Fleet, seconds: number, vehicles: Vehicle[], options: Parameters<typeof send>[3] = {}) =>
    send(fleet, seconds, vehicles, { book: early, ...options });

  it("are not drawn until Renfe says they have left, however late it is", () => {
    const late = go(EMPTY_FLEET, 1800, [waiting, other], { trips: new Map([["10T", status(1200)]]) });
    expect(late.trains.has("10T")).toBe(false);
    const left = go(late, 1820, [{ ...waiting, status: "IN_TRANSIT_TO" }, other]);
    expect(draw(left, 1820.5)!.opacity).toBeCloseTo(0.5); // at the platform, about to pull away
    expect(metres(go(left, 1840, [train(500), other]), 1870)).toBe(500);
  });

  it("are never estimated if Renfe takes them off without having left", () => {
    let fleet = repeat(EMPTY_FLEET, 0, 1200, [waiting, other], { book: early });
    fleet = repeat(fleet, 1220, 1400, [other], { book: early });
    expect(fleet.trains.has("10T")).toBe(false);
    expect(lostCount(fleet, T + 1400)).toBe(0);
  });

  it("are drawn as soon as they move, even if they leave early", () => {
    expect(metres(go(EMPTY_FLEET, 0, [train(500)]), 2)).toBe(500);
  });

  it("stay if Renfe puts them back at the station once they have left", () => {
    const left = go(EMPTY_FLEET, 600, [train(500), other]);
    expect(draw(go(left, 620, [waiting, other]), 622)).not.toBeNull();
  });

  it("do not go back to it once they are past their second station: they end where they were going", () => {
    let fleet = go(EMPTY_FLEET, 600, [train(500), other]);
    fleet = go(fleet, 700, [train(11_900), other]);
    for (let s = 720; s <= 1400; s += 20) fleet = go(fleet, s, [waiting, other]); // expected there at 1320
    expect(fleet.trains.has("10T")).toBe(false);
    expect(lostCount(fleet, T + 1400)).toBe(0);
  });

  it("do not count as trains: with only those, the model is empty", () => {
    expect(go(EMPTY_FLEET, 0, [waiting]).gap).toEqual({ since: T, endsAt: T + 180 });
    expect(go(EMPTY_FLEET, 0, [waiting], { inService: false }).gap).toEqual({ since: T, endsAt: T });
    expect(go(EMPTY_FLEET, 0, [waiting, other]).gap).toBeNull();
  });
});

describe("frozen coordinates", () => {
  it("are doubtful after 3 min of impossible positions, but not at the first one", () => {
    const impossible: Vehicle = { ...train(3400), position: north(11_000) };
    let fleet = repeat(EMPTY_FLEET, 0, 400, [{ ...train(3000), status: "STOPPED_AT" }]);
    fleet = send(fleet, 420, [impossible]);
    expect(isDoubtful(fleet.trains.get("10T")!, T + 430)).toBe(false);
    fleet = repeat(fleet, 440, 620, [impossible]);
    expect(isDoubtful(fleet.trains.get("10T")!, T + 621)).toBe(true);
    expect(isDoubtful(send(fleet, 640, [train(3500)]).trains.get("10T")!, T + 641)).toBe(false);
  });

  it("are doubtful after 3 min, unless the train is stopped at a station", () => {
    let fleet = repeat(EMPTY_FLEET, 0, 180, [train(4000)]);
    expect(isDoubtful(fleet.trains.get("10T")!, T + 180)).toBe(false);
    fleet = send(fleet, 200, [train(4000)]);
    expect(isDoubtful(fleet.trains.get("10T")!, T + 200)).toBe(true);
    const stopped = repeat(EMPTY_FLEET, 0, 400, [{ ...train(3000), status: "STOPPED_AT" }]);
    expect(isDoubtful(stopped.trains.get("10T")!, T + 400)).toBe(false);
  });

  it("are caught up in 60 s at most when they are renewed", () => {
    let fleet = repeat(EMPTY_FLEET, 0, 300, [train(4000)]);
    fleet = send(fleet, 320, [train(8500)]);
    expect(metres(fleet, 350)).toBe(6250);
    expect(metres(fleet, 380)).toBe(8500);
    expect(isDoubtful(fleet.trains.get("10T")!, T + 380)).toBe(false);
  });
});

describe("a train that disappears (RF-13 to RF-15)", () => {
  /** At 3300 m at 14:03:20, on time, and then only the other train. */
  const seen = send(EMPTY_FLEET, 200, [train(3333), other], { trips: new Map([["10T", status(0)]]) });

  it("stays real for two snapshots and becomes estimated at the third", () => {
    const two = repeat(seen, 220, 240, [other]);
    expect(draw(two, 250)).toMatchObject({ estimated: false });
    expect(metres(two, 250)).toBe(3333);
    const three = send(two, 260, [other]);
    expect(draw(three, 260)).toMatchObject({ estimated: true, opacity: 1 });
    expect(metres(three, 260)).toBe(3333);
    expect(metres(three, 320)).toBe(5333); // 14:05:20, where the timetable has it
  });

  it("uses its last known delay, and a new one if it arrives", () => {
    const late = send(EMPTY_FLEET, 200, [train(3333), other], { trips: new Map([["10T", status(60)]]) });
    let fleet = repeat(late, 220, 260, [other]);
    expect(metres(fleet, 320)).toBe(4333);
    fleet = send(fleet, 320, [other], { trips: new Map([["10T", status(120)]]) });
    expect(metres(fleet, 380)).toBe(4333); // it waits: with 2 min late it should not be further
    expect(expectedArrivalOf(fleet.trains.get("10T")!)).toBe(T + 14 * 60);
  });

  it("works out the delay from the time Renfe expects it at its next stop, if it gives no delay (RF-20)", () => {
    const expected = (minutes: number) => new Map([["10T", status(null, { expected: { stopId: "C", at: T + minutes * 60 } })]]);
    const fleet = send(EMPTY_FLEET, 0, [train(3500)], { trips: expected(10) });
    expect(fleet.trains.get("10T")!.trip).toEqual(status(240));
    expect(send(fleet, 20, [train(3600)], { trips: expected(9) }).trains.get("10T")!.trip.delayS).toBe(180);
  });

  it("goes back to real without a jump when it returns ahead or behind", () => {
    const gone = repeat(seen, 220, 320, [other]);
    const ahead = send(gone, 340, [train(6500), other]);
    const drawn = metres(gone, 340)!;
    expect(draw(ahead, 340)).toMatchObject({ estimated: false, opacity: 1 });
    expect(metres(ahead, 340)).toBe(drawn);
    expect(metres(ahead, 400)).toBe(6500);
    const behind = send(gone, 340, [train(4500), other]);
    expect(metres(behind, 400)).toBe(drawn);
    expect(metres(send(behind, 400, [train(6500), other]), 460)).toBe(6500);
  });

  it("arrives at its expected time and fades away without being counted", () => {
    const fleet = repeat(seen, 220, 700, [other]);
    expect(metres(fleet, 719)).toBeGreaterThan(11_900);
    expect(draw(fleet, 720.5)!.opacity).toBeCloseTo(0.5);
    expect(draw(fleet, 721)).toBeNull();
    const after = repeat(fleet, 720, 760, [other]);
    expect(after.trains.has("10T")).toBe(false);
    expect(lostCount(after, T + 760)).toBe(0);
  });

  it("fades away as arrived if its expected arrival had already passed", () => {
    const late = send(EMPTY_FLEET, 800, [train(11_900), other], { trips: new Map([["10T", status(0)]]) });
    const fleet = repeat(late, 820, 860, [other]);
    expect(draw(fleet, 860.5)!.opacity).toBeCloseTo(0.5);
    expect(draw(fleet, 861)).toBeNull();
    expect(lostCount(fleet, T + 870)).toBe(0);
  });

  it("is no longer followed after 10 min estimated, and is counted for 5 min", () => {
    const slowTrain = send(EMPTY_FLEET, 660, [train(3300, "10S"), other]);
    const fleet = repeat(slowTrain, 680, 1300, [other]); // estimated since 720
    expect(draw(fleet, 1319, "10S")).toMatchObject({ estimated: true, opacity: 1 });
    expect(draw(fleet, 1320.5, "10S")!.opacity).toBeCloseTo(0.5);
    expect(draw(fleet, 1321, "10S")).toBeNull();
    expect([lostCount(fleet, T + 1319), lostCount(fleet, T + 1321)]).toEqual([0, 1]);
    const later = repeat(fleet, 1320, 1600, [other]);
    expect(later.trains.has("10S")).toBe(false);
    expect([lostCount(later, T + 1619), lostCount(later, T + 1621)]).toEqual([1, 0]);
    // If it comes back it is a train that appears.
    const back = send(later, 1620, [train(8000, "10S"), other]);
    expect(draw(back, 1620.5, "10S")).toMatchObject({ estimated: false, opacity: 0.5 });
    expect(metres(back, 1620.5, "10S")).toBe(8000);
  });

  it("is still followed while it is in the feed, even without a usable position", () => {
    let fleet = repeat(send(EMPTY_FLEET, 660, [train(3300, "10S"), other]), 680, 740, [other]);
    fleet = repeat(fleet, 760, 1500, [{ ...train(3300, "10S"), position: null }, other]);
    expect(draw(fleet, 1500, "10S")).toMatchObject({ estimated: true, opacity: 1 });
    expect(lostCount(fleet, T + 1500)).toBe(0);
  });

  it("stays in the count if it comes back at that moment, or if Madrid disappears", () => {
    const fleet = repeat(send(EMPTY_FLEET, 660, [train(3300, "10S"), other]), 680, 1300, [other]);
    const back = send(fleet, 1320, [train(8000, "10S"), other]);
    expect(lostCount(back, T + 1330)).toBe(1);
    const gap = repeat(send(fleet, 1301, []), 1320, 1500, []);
    expect(lostCount(gap, T + 1500)).toBe(1);
  });

  it("is not counted if it was off the table when we stopped following it", () => {
    const parked = send(EMPTY_FLEET, 0, [{ ...train(0, "10S"), status: "STOPPED_AT" }, other], { trips: new Map([["10S", status(3000)]]) });
    const fleet = repeat(parked, 20, 700, [other]);
    expect(fleet.trains.has("10S")).toBe(false);
    expect(lostCount(fleet, T + 700)).toBe(0);
  });

  it("is not moved on if Renfe has cancelled it, or beyond the last stop it serves", () => {
    const canceled = repeat(seen, 220, 260, [other], { trips: new Map([["10T", status(null, { canceled: true })]]) });
    expect(draw(canceled, 261)).toBeNull();
    const cut = repeat(seen, 220, 340, [other], { trips: new Map([["10T", status(null, { skipped: ["D", "E"] })]]) });
    expect(metres(cut, 360)).toBe(6000);
    expect(draw(cut, 361)).toBeNull();
  });
});

describe("snapshots without any Madrid train (RF-27)", () => {
  const seen = send(send(EMPTY_FLEET, 0, [train(3000), other]), 20, [train(3400), other]);

  it("keep the trains moving and count nobody as missing", () => {
    const gap = repeat(seen, 40, 180, []);
    expect(metres(gap, 45)).toBe(3400);
    expect(draw(gap, 180)).toMatchObject({ estimated: false, opacity: 1 });
    const back = send(gap, 200, [train(3400), other]);
    expect(back.gap).toBeNull();
    expect(draw(back, 200)).toMatchObject({ estimated: false, opacity: 1 });
    expect(back.trains.get("10T")!.missed).toBe(0);
  });

  it("make them fade after 3 min, without counting them, and they appear again later", () => {
    const gap = repeat(seen, 40, 220, []);
    expect(draw(gap, 220.5)!.opacity).toBeCloseTo(0.5);
    expect(drawFleet(gap, T + 221)).toEqual([]);
    expect(lostCount(gap, T + 230)).toBe(0);
    const back = send(gap, 240, [train(5000), other]);
    expect(draw(back, 240.5)).toMatchObject({ opacity: 0.5, estimated: false });
    expect(metres(back, 240.5)).toBe(5000);
  });

  it("empty the model at once outside service hours, and trains then are shown as usual (RF-29)", () => {
    const night = send(seen, 40, [], { inService: false });
    expect(drawFleet(night, T + 41)).toEqual([]);
    expect(draw(send(night, 60, [train(3000)], { inService: false }), 62)).toMatchObject({ opacity: 1 });
  });
});

describe("coming back (RF-28, RF-38)", () => {
  const seen = send(EMPTY_FLEET, 200, [train(3333), other], { trips: new Map([["10T", status(0)]]) });

  it("puts the trains in their place at once, with a fade", () => {
    for (const resume of ["cut", "background"] as const) {
      const fleet = send(seen, 440, [train(7000), other], { resume });
      expect(metres(fleet, 440.5)).toBe(7000);
      expect(draw(fleet, 440.5)!.opacity).toBeCloseTo(0.5);
      expect(draw(fleet, 440.5, "10X")!.opacity).toBe(1); // it had not moved
    }
  });

  it("does the same by itself after more than 3 min without data", () => {
    expect(metres(send(seen, 400, [train(6500), other]), 401)).toBe(6500);
    const shorter = send(seen, 300, [train(4500), other]);
    expect(metres(shorter, 301)).toBeLessThan(3400);
  });

  it("finds the trains that disappeared while in the background already estimated", () => {
    const fleet = send(seen, 440, [other], { resume: "background" });
    expect(draw(fleet, 441)).toMatchObject({ estimated: true });
    expect(metres(fleet, 440.5)).toBeCloseTo(7342, -1);
    const arrived = send(seen, 780, [other], { resume: "background" });
    expect(draw(arrived, 780)).toBeNull();
  });

  it("also puts at once a train that is missing, or cannot be placed, in the first snapshot", () => {
    const impossible: Vehicle = { ...train(3400), position: north(11_000) };
    for (const resume of ["cut", "background"] as const) {
      for (const first of [[], [impossible, other], ...(resume === "cut" ? [[other]] : [])]) {
        let fleet = send(seen, 500, first, { resume });
        fleet = send(fleet, 520, [train(8900), other]);
        expect(metres(fleet, 520.5)).toBe(8900);
        expect(draw(fleet, 520.5)!.opacity).toBeCloseTo(0.5);
      }
    }
  });

  it("puts a train that stays missing after a cut straight in its estimated place", () => {
    const fleet = repeat(send(seen, 500, [other], { resume: "cut" }), 520, 540, [other]);
    expect(draw(fleet, 540.5)).toMatchObject({ estimated: true });
    expect(metres(fleet, 540.5)).toBeCloseTo(9008, -1);
    expect(draw(fleet, 540.5)!.opacity).toBeCloseTo(0.5);
  });

  it("starts again after more than 10 min", () => {
    const fleet = send(seen, 820, [other], { resume: "background" });
    expect([...fleet.trains.keys()]).toEqual(["10X"]);
    expect(lostCount(fleet, T + 820)).toBe(0);
  });
});

describe("the edge of the model (RF-17)", () => {
  it("fades trains in after it and out before it", () => {
    let fleet = send(EMPTY_FLEET, 0, [train(500)]);
    expect(draw(fleet, 5)).toBeNull();
    fleet = send(fleet, 20, [train(1500)]); // at 120 km/h it crosses at 35 s
    expect(draw(fleet, 34.9)).toBeNull();
    expect(draw(fleet, 35.5)!.opacity).toBeCloseTo(0.5, 0);
    expect(draw(fleet, 36.1)!.opacity).toBe(1);

    const back = new TripBook([day(BASE, [trip("10T", "C1", [...LINE].reverse().map(([stop], i) => [stop, at(3 * i)]))])], paths);
    const south = (m: number): Vehicle => ({ ...train(m), stopId: "B" });
    let leaving = send(EMPTY_FLEET, 0, [south(1500)], { book: back });
    leaving = send(leaving, 20, [south(500)], { book: back });
    expect(draw(leaving, 33.9)!.opacity).toBe(1);
    expect(draw(leaving, 34.5)!.opacity).toBeCloseTo(0.5, 0);
    expect(draw(leaving, 35.1)).toBeNull();
  });

  it("does not flicker with a train standing at it", () => {
    const fleet = repeat(EMPTY_FLEET, 0, 200, [train(1003)]);
    for (let s = 1; s < 200; s += 0.5) expect(draw(fleet, s)!.opacity).toBe(1);
  });
});

describe("service days", () => {
  it("follow a trip past midnight and on the night the clocks change", () => {
    // 24/10/2026 starts at 22:00 UTC of the 23rd; at 03:00 of the 25th the clocks go back an hour.
    const base = Date.UTC(2026, 9, 23, 22) / 1000;
    const night: [string, number][] = [["A", 23.9 * 3600], ["B", 25 * 3600], ["C", 26 * 3600], ["D", 27.5 * 3600]];
    const nightBook = new TripBook([day(base, [trip("10N", "C1", night)])], paths);
    const now = Date.UTC(2026, 9, 24, 23, 30) / 1000; // 01:30 in Madrid, still the 24th's service
    let fleet = applySnapshot(EMPTY_FLEET, { ts: now, vehicles: [train(4500, "10N")], trips: null }, { now, book: nightBook, inService: true });
    const [one] = [...fleet.trains.values()];
    expect(expectedArrivalOf(one)).toBe(Date.UTC(2026, 9, 25, 1, 30) / 1000); // 02:30 for the second time
    for (let s = 20; s <= 60; s += 20) {
      fleet = applySnapshot(fleet, { ts: now + s, vehicles: [train(4000, "10OTHER")], trips: null }, { now: now + s, book: nightBook, inService: true });
    }
    // Halfway between B (01:00) and C (02:00), as the timetable says.
    const drawn = drawTrain(fleet, fleet.trains.get("10N")!, now + 120)!;
    expect((drawn.lat - 40.4) * 111_320).toBeCloseTo(4600, -1);
  });
});

describe("half an hour of real data (09/11/2026, 15:19 to 15:49)", () => {
  const real = new TripBook([REAL_WINDOW.schedule], new PathBuilder(REAL_TRACKS, REAL_OUTLINE));
  const fleets: { ts: number; fleet: Fleet }[] = [];
  let current = EMPTY_FLEET;
  for (const snapshot of REAL_WINDOW.snapshots) {
    current = applySnapshot(current, snapshot, { now: snapshot.ts, book: real, inService: true });
    fleets.push({ ts: snapshot.ts, fleet: current });
  }
  const ids = new Set(fleets.flatMap(({ fleet }) => [...fleet.trains.keys()]));

  it("draws a sensible number of trains at every moment, also in the gaps of Madrid", () => {
    expect(REAL_WINDOW.snapshots.filter((s) => s.vehicles.length === 0).length).toBeGreaterThan(0);
    for (const { ts, fleet } of fleets.slice(1)) {
      const drawn = drawFleet(fleet, ts + 5);
      expect(drawn.length).toBeGreaterThan(8); // up to 11 more are waiting at their first station
      expect(drawn.length).toBeLessThan(50);
    }
  });

  it("follows trains that disappear and come back", () => {
    const returned = [...ids].filter((id) => {
      const states = fleets.map(({ fleet }) => fleet.trains.get(id)?.estimatedSince ?? null);
      const lost = states.findIndex((since) => since !== null);
      return lost > 0 && fleets.slice(lost).some(({ fleet }) => fleet.trains.get(id)?.estimatedSince === null);
    });
    expect(returned.length).toBeGreaterThanOrEqual(5);
  });

  it("never moves a train back, except the few that change place while they cannot be seen", () => {
    const last = new Map<string, number>();
    let changes = 0;
    fleets.forEach(({ ts, fleet }, i) => {
      const end = fleets[i + 1]?.ts ?? ts + 20;
      for (let t = ts; t < end; t += 0.25) {
        for (const train of fleet.trains.values()) {
          const m = positionAt(train.motion, t);
          if (m < (last.get(train.id) ?? 0) - 0.1 && isInModel(train.info.path, m)) {
            changes++;
            expect(drawTrain(fleet, train, t)?.opacity ?? 0).toBeLessThanOrEqual(0.5);
          }
          last.set(train.id, m);
        }
      }
    });
    expect(changes).toBeLessThan(5);
  });

  it("hardly ever has to go over 216 km/h to keep up with Renfe", () => {
    const glides = new Set<Motion & { kind: "glide" }>();
    for (const { ts, fleet } of fleets) {
      for (const { motion, info } of fleet.trains.values()) {
        if (motion.kind === "glide" && motion.to > motion.from && isInModel(info.path, positionAt(motion, ts))) glides.add(motion);
      }
    }
    const fast = [...glides].filter(({ from, to, start, end }) => (to - from) / (end - start) > 60);
    expect(glides.size).toBeGreaterThan(200);
    expect(fast.length / glides.size).toBeLessThan(0.05);
  });
});

describe("the strike of 10/11/2026", () => {
  const strikeBook = new TripBook([STRIKE_WINDOW.schedule], new PathBuilder(REAL_TRACKS, REAL_OUTLINE));
  const apply = (fleet: Fleet, snapshot: Snapshot) =>
    applySnapshot(fleet, snapshot, { now: snapshot.ts, book: strikeBook, inService: true });

  it("has no trains although it is service time, and does not draw the 31 that are announced but have not left", () => {
    const message = decodeFixture("vehicle_positions-20261110T070654Z.pb");
    const ts = Number(message.header.timestamp);
    const waiting = apply(EMPTY_FLEET, { ts, vehicles: madridVehicles(message.entity), trips: null });
    expect(waiting.gap).toEqual({ since: ts, endsAt: ts + 180 });
    expect(drawFleet(waiting, ts + 10)).toEqual([]);

    let fleet = waiting;
    let now = ts;
    for (const snapshot of STRIKE_WINDOW.snapshots) {
      if (snapshot.vehicles.length > 0) expect(snapshot.ts).toBeGreaterThan(Date.UTC(2026, 10, 10, 7, 8) / 1000);
      fleet = apply(fleet, snapshot);
      now = snapshot.ts;
    }
    expect(fleet.gap).toBeNull();
    expect(STRIKE_WINDOW.snapshots.at(-1)!.vehicles.length).toBe(35);
    expect(fleet.trains.size).toBeLessThan(5);
    expect(drawFleet(fleet, now + 5)).toEqual([]); // the few that run are still outside the model
    expect(lostCount(fleet, now)).toBe(0);
  });
});

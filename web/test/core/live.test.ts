import { describe, expect, it } from "vitest";
import { needsPast, NEW_VISIT, onFailure, onHide, onOffline, onReading, onTick, statusOf, type Live, type Timetables } from "../../src/core/live.js";
import { PathBuilder } from "../../src/core/placement.js";
import type { Reading } from "../../src/core/reading.js";
import { drawFleet, TripBook } from "../../src/core/tracking.js";
import { day, north, squareOutline, straightRoute, trip } from "../support/tracks.js";

const BASE = 1_794_178_800;
const T = BASE + 14 * 3600;
const at = (minutes: number) => 14 * 3600 + minutes * 60;
const LINE: [string, number][] = [["A", 0], ["B", 3000], ["C", 6000], ["D", 9000], ["E", 12_000]];
const paths = new PathBuilder({ routes: { c1: straightRoute("C1", LINE) } }, squareOutline(-1000, 20_000));
const tables: Timetables = {
  book: new TripBook([day(BASE, [trip("10T", "C1", [["A", at(0)], ["B", at(5)], ["C", at(10)], ["D", at(15)], ["E", at(20)]])])], paths),
  serviceAt: () => ({ inService: true, since: BASE }),
};

/** The device runs 100 s late, to be sure that only the server's time counts. */
const device = (s: number) => (T + s - 100) * 1000;
const metres = (m: number) => ({
  tripId: "10T", position: north(m), status: "IN_TRANSIT_TO" as const, stopId: LINE.filter(([, at]) => at <= m).pop()![0],
});
/** The answer at second `s`, with the train at `m` in a feed `age` seconds old. */
const answer = (live: Live, s: number, m: number, age = 20) =>
  onReading(live, { serverTimeMs: (T + s) * 1000, positions: { ts: T + s - age, vehicles: [metres(m)] }, trips: null },
    { sentAtMs: device(s), receivedAtMs: device(s) }, tables);
const status = (live: Live, s: number) => statusOf(live, tables, device(s));
/** Where the page draws the train at second `s`: metres from A, or null. */
const drawn = (live: Live, s: number) => {
  const [train] = drawFleet(live.fleet, live.stillAt === null ? T + s : Math.min(T + s, live.stillAt));
  return train ? { m: Math.round((train.lat - 40.4) * 111_320), opacity: train.opacity } : null;
};

/** A train moving at 10 m/s, at 1000 m when the visit starts. */
const visit = () => [20, 40, 60].reduce((live, s) => answer(live, s, 1000 + s * 10), answer(NEW_VISIT, 0, 1000));

describe("a normal visit", () => {
  it("moves the train and shows no notice", () => {
    const live = visit();
    expect(status(live, 70)).toEqual({ notice: null, look: "moving" });
    expect(drawn(live, 70)!.m).toBeGreaterThan(drawn(live, 62)!.m);
  });

  it("says nothing while the first answer is on its way", () => {
    expect(statusOf(NEW_VISIT, null, 0).notice).toBeNull();
    expect(statusOf(onFailure(NEW_VISIT, "unreachable", null, 0), null, 0).notice).toBeNull();
    expect(statusOf(onFailure(onFailure(NEW_VISIT, "unreachable", null, 0), "unreachable", null, 0), null, 0).notice).toEqual({ kind: "offline" });
  });
});

describe("with the positions of the minutes before (RF-40)", () => {
  const reading = (s: number, m: number) => ({ serverTimeMs: (T + s) * 1000, positions: { ts: T + s - 20, vehicles: [metres(m)] }, trips: null });
  const openWith = (live: Live, s: number, m: number, past: Reading[]) =>
    onReading(live, reading(s, m), { sentAtMs: device(s), receivedAtMs: device(s) }, tables, past);
  const past = [reading(0, 1000), reading(40, 1400)];

  it("the train is already moving when the visit starts, and appears with a fade", () => {
    const live = openWith(NEW_VISIT, 60, 1800, past);
    expect(drawn(live, 60)).toBeNull();
    expect(drawn(live, 60.5)!.opacity).toBeCloseTo(0.5);
    expect(drawn(live, 65)!.m).toBeGreaterThan(drawn(live, 62)!.m);
    // Without them it stands still at its last position.
    const still = openWith(NEW_VISIT, 60, 1800, []);
    expect(drawn(still, 65)!.m).toBe(drawn(still, 62)!.m);
  });

  it("is never drawn beyond its last real position", () => {
    const live = openWith(NEW_VISIT, 60, 1800, past);
    expect(drawn(live, 300)!.m).toBe(1800);
  });

  it("is also moving on coming back from the background, in its new place", () => {
    const hidden = onHide(visit(), device(65));
    const live = openWith(hidden, 400, 6000, [reading(340, 5000), reading(380, 5600)]);
    expect(live).toMatchObject({ away: false, stillAt: null });
    expect(drawn(live, 402)!.m).toBeGreaterThanOrEqual(5000);
    expect(drawn(live, 406)!.m).toBeGreaterThan(drawn(live, 402)!.m);
  });

  it("does not leave it short of its last position when the data are already late", () => {
    const old = (s: number, m: number) => ({ ...reading(s, m), positions: { ts: T + s - 300, vehicles: [metres(m)] } });
    const now = { sentAtMs: device(60), receivedAtMs: device(60) };
    const live = onReading(NEW_VISIT, old(60, 2400), now, tables, [old(0, 1200), old(40, 1800)]);
    expect(status(live, 60).look).toBe("still");
    expect(drawn(live, 90)).toEqual({ m: 2400, opacity: 1 });
  });

  it("uses the delays of now for them, which come without their own", () => {
    // It left at 0, but is 10 min late: 9 min before leaving it is not at the platform yet.
    const waiting = (s: number) => ({ serverTimeMs: (T + s) * 1000, trips: null,
      positions: { ts: T + s - 20, vehicles: [{ tripId: "10T", position: north(0), status: "STOPPED_AT" as const, stopId: "A" }] } });
    const trips = new Map([["10T", { delayS: 600, canceled: false, skipped: [] }]]);
    const live = onReading(NEW_VISIT, { ...waiting(60), trips }, { sentAtMs: device(60), receivedAtMs: device(60) }, tables, [waiting(20), waiting(40)]);
    expect(live.fleet.trains.size).toBe(0);
  });

  it("starts to move from when it is applied, with the clock of when the answer came", () => {
    const times = { sentAtMs: device(60), receivedAtMs: device(60), appliedAtMs: device(63) };
    const live = onReading(NEW_VISIT, reading(60, 1800), times, tables, past);
    expect(live.clock!.offsetMs).toBe(100_000);
    expect(drawn(live, 63)).toBeNull();
    expect(drawn(live, 63.5)!.opacity).toBeCloseTo(0.5);
  });

  it("ignores the ones it had already seen", () => {
    const live = visit(); // the last feed is from second 40
    expect(openWith(onOffline(live, tables, device(61)), 80, 1800, [reading(20, 1200), reading(60, 1600)]).fleet.ts).toBe(T + 60);
  });

  it("are only needed when the trains start from still", () => {
    expect(needsPast(NEW_VISIT)).toBe(true);
    expect(needsPast(visit())).toBe(false);
    expect(needsPast(onHide(visit(), device(65)))).toBe(true);
    expect(needsPast(onOffline(visit(), tables, device(65)))).toBe(true);
    // Also when the cut is on our server.
    const failing = (live: Live, s: number) => onFailure(live, "unusable", tables, device(s));
    expect(needsPast(failing(failing(visit(), 80), 85))).toBe(true);
  });
});

describe("without connection", () => {
  const cut = () => onFailure(onFailure(visit(), "unreachable", tables, device(80)), "unreachable", tables, device(85));

  it("needs two failures in a row, and an answer in between starts again", () => {
    const once = onFailure(visit(), "unreachable", tables, device(80));
    expect(status(once, 80).notice).toBeNull();
    expect(status(onFailure(answer(once, 85, 1850), "unreachable", tables, device(105)), 105).notice).toBeNull();
    expect(status(cut(), 85)).toEqual({ notice: { kind: "offline" }, look: "still" });
  });

  it("believes the device at once when it says it has no network", () => {
    expect(status(onOffline(visit(), tables, device(62)), 62).notice).toEqual({ kind: "offline" });
  });

  it("stops the trains, and stops drawing them once the data are over 10 min old", () => {
    const live = cut();
    expect(drawn(live, 200)).toEqual(drawn(live, 90));
    expect(status(onTick(live, tables, device(640)), 640).look).toBe("still");
    expect(status(onTick(live, tables, device(641)), 641)).toEqual({ notice: { kind: "offline" }, look: "hidden" });
  });

  it("puts the train straight in its place when the connection is back", () => {
    const live = answer(cut(), 200, 3000);
    expect(status(live, 200)).toEqual({ notice: null, look: "moving" });
    expect(drawn(live, 200)).toBeNull(); // appears with a fade
    expect(drawn(live, 200.5)!.opacity).toBeCloseTo(0.5);
    expect(drawn(live, 201)).toEqual({ m: 3000, opacity: 1 });
  });

  it("also with the same snapshot as before, after a short cut", () => {
    const before = visit();
    const live = onReading(onOffline(before, tables, device(61)), { serverTimeMs: (T + 75) * 1000, positions: { ts: T + 40, vehicles: [metres(1600)] }, trips: null },
      { sentAtMs: device(75), receivedAtMs: device(75) }, tables);
    expect(drawn(live, 75)).toBeNull();
    expect(drawn(live, 77)).toEqual(drawn(before, 77));
  });
});

describe("with late data", () => {
  it("stops the trains in grey when the feed is over 3 min old, not before", () => {
    const live = visit(); // the last feed is from second 40
    expect(onTick(live, tables, device(220))).toBe(live);
    const still = onTick(live, tables, device(221));
    expect(status(still, 221)).toEqual({ notice: { kind: "feed_late" }, look: "still" });
    expect(drawn(still, 400)!.m).toBe(drawn(live, 221)!.m);
  });

  it("does not move them while the new data are late too, but gives their time", () => {
    const still = onTick(visit(), tables, device(221));
    const live = answer(still, 300, 3500, 200);
    expect(status(live, 300).notice).toEqual({ kind: "feed_late" });
    expect(live.feedTs).toBe(T + 100);
    expect(drawn(live, 310)).toEqual(drawn(still, 310));
    expect(drawn(answer(live, 320, 4000), 322)).toEqual({ m: 4000, opacity: 1 });
  });

  it("draws the trains, still and complete, when the visit starts with late data", () => {
    const live = answer(NEW_VISIT, 0, 1000, 300);
    expect(status(live, 0).look).toBe("still");
    expect(drawn(live, 60)).toEqual({ m: 1000, opacity: 1 });
  });

  it("does not draw them with a lost feed, and brings them back in grey if it is only late again", () => {
    const lost = onTick(visit(), tables, device(700));
    expect(status(lost, 700)).toEqual({ notice: { kind: "feed_lost" }, look: "hidden" });
    const late = answer(lost, 720, 5000, 300);
    expect(status(late, 720).look).toBe("still");
    expect(drawn(late, 730)).toEqual({ m: 5000, opacity: 1 });
  });

  it("does not blame the connection when the server answers with errors", () => {
    const live = onFailure(onFailure(visit(), "unusable", tables, device(80)), "unusable", tables, device(85));
    expect(status(live, 85).notice).toBeNull(); // the data are still fresh
    expect(status(onTick(live, tables, device(230)), 230).notice).toEqual({ kind: "feed_late" });
  });
});

describe("in the background", () => {
  it("shows no old notice on coming back, and puts the train in its place", () => {
    const hidden = onHide(visit(), device(65));
    expect(status(hidden, 200)).toEqual({ notice: null, look: "moving" });
    expect(drawn(hidden, 2000)).toEqual(drawn(hidden, 65));
    const back = answer(hidden, 400, 5000);
    expect(back.away).toBe(false);
    expect(drawn(back, 402)).toEqual({ m: 5000, opacity: 1 });
  });

  it("does not pass off old trains as current while the first answer is on its way", () => {
    const hidden = onHide(visit(), device(65)); // the last feed is from second 40
    expect(status(hidden, 220).look).toBe("moving");
    expect(status(hidden, 221)).toEqual({ notice: null, look: "still" });
    expect(status(hidden, 641)).toEqual({ notice: null, look: "hidden" });
    // They were not on screen, so the train only appears where it is now.
    const back = answer(hidden, 700, 5000);
    expect(status(back, 700)).toEqual({ notice: null, look: "moving" });
    expect(drawn(back, 700.5)).toEqual({ m: 5000, opacity: expect.closeTo(0.5) });
  });

  it("tells of the lost connection if there is none on coming back", () => {
    const hidden = onHide(visit(), device(65));
    const once = onFailure(hidden, "unreachable", tables, device(300));
    expect(status(once, 300).notice).toBeNull();
    expect(status(onFailure(once, "unreachable", tables, device(305)), 305)).toEqual({ notice: { kind: "offline" }, look: "still" });
  });
});

it("without the schedule keeps the time of the feed and draws nothing", () => {
  const live = onReading(NEW_VISIT, { serverTimeMs: T * 1000, positions: { ts: T - 20, vehicles: [metres(1000)] }, trips: null },
    { sentAtMs: device(0), receivedAtMs: device(0) }, null);
  expect(live.feedTs).toBe(T - 20);
  expect(live.fleet.ts).toBeNull(); // the same snapshot can still be used once it is loaded
});

describe("without the schedule (RF-26)", () => {
  const reading = (s: number): Reading => ({ serverTimeMs: (T + s) * 1000, positions: { ts: T + s - 20, vehicles: [metres(1000)] }, trips: null });
  const answered = (live: Live, s: number, loaded: Timetables | null) =>
    onReading(live, reading(s), { sentAtMs: device(s), receivedAtMs: device(s) }, loaded);

  it("says so at the second answer without it, and not once it is loaded", () => {
    const once = answered(NEW_VISIT, 0, null);
    expect(statusOf(once, null, device(0)).notice).toBeNull();
    const twice = answered(once, 5, null);
    expect(statusOf(twice, null, device(5)).notice).toEqual({ kind: "no_schedule" });
    const loaded = answered(twice, 25, tables);
    expect(status(loaded, 25).notice).toBeNull();
    expect(drawn(loaded, 27)!.m).toBe(1000);
  });

  it("needs two failures of the same thing: the tracks first and then the schedule are one of each", () => {
    const one = (live: Live, s: number, missing: "tracks" | "schedule") =>
      onReading(live, reading(s), { sentAtMs: device(s), receivedAtMs: device(s) }, null, [], missing);
    const mixed = one(one(NEW_VISIT, 0, "tracks"), 5, "schedule");
    expect(statusOf(mixed, null, device(6)).notice).toBeNull();
    expect(statusOf(one(mixed, 10, "schedule"), null, device(10)).notice).toEqual({ kind: "no_schedule" });
  });
});

describe("with every train out of the model (RF-26)", () => {
  const far = new PathBuilder({ routes: { c1: straightRoute("C1", LINE) } }, squareOutline(-1000, 500));
  const outside: Timetables = { ...tables, book: new TripBook([day(BASE, [trip("10T", "C1", [["A", at(0)], ["B", at(5)], ["C", at(10)], ["D", at(15)], ["E", at(20)]])])], far) };
  const reading = (s: number): Reading => ({ serverTimeMs: (T + s) * 1000, positions: { ts: T + s - 20, vehicles: [metres(6000)] }, trips: null });
  const answered = (live: Live, s: number, past: Reading[] = []) =>
    onReading(live, reading(s), { sentAtMs: device(s), receivedAtMs: device(s) }, outside, past);
  const notice = (live: Live, s: number) => statusOf(live, outside, device(s)).notice?.kind ?? null;
  const seconds = (from: number, to: number) => Array.from({ length: (to - from) / 20 + 1 }, (_, i) => from + i * 20);
  const told = seconds(0, 300).reduce((live, s) => answered(live, s), NEW_VISIT);

  it("says so after 3 min, and goes on after a moment in the background", () => {
    expect(notice(told, 300)).toBe("all_outside");
    const back = answered(onHide(told, device(305)), 310, seconds(200, 300).map(reading));
    expect(notice(back, 310)).toBe("all_outside");
  });

  it("goes on after a short cut whose positions are recovered", () => {
    const cut = onFailure(onFailure(told, "unreachable", outside, device(320)), "unreachable", outside, device(340));
    expect(notice(cut, 340)).toBe("offline");
    expect(notice(answered(cut, 400, seconds(280, 380).map(reading)), 400)).toBe("all_outside");
  });

  it("counts again after a long one, when nobody knows what went by", () => {
    const back = answered(onHide(told, device(305)), 900, seconds(780, 880).map(reading));
    expect(notice(back, 900)).toBeNull();
    expect(notice(seconds(920, 960).reduce((live, s) => answered(live, s), back), 960)).toBe("all_outside");
  });
});

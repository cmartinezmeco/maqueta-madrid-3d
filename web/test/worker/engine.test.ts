/** Each scenario of the simulation, from the worker's requests to the notice the page shows. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drawFleet, EMPTY_FLEET } from "../../src/core/tracking.js";
import { FleetReceiver } from "../../src/core/fleetMessage.js";
import { SCENARIOS, simulation } from "../../src/dev/simulation.js";
import { alertsNow, type AlertsFeed } from "../../src/core/alerts.js";
import { copyDay } from "../../src/core/schedule.js";
import type { Stations } from "../../src/core/card.js";
import { Engine } from "../../src/worker/engine.js";
import { Unreachable, type Source } from "../../src/worker/source.js";
import { server } from "../../src/worker/source.js";
import type { FromWorker, StateMessage } from "../../src/worker/messages.js";
import { REAL_OUTLINE, REAL_TRACKS } from "../support/tracks.js";

beforeEach(() => void vi.useFakeTimers({ now: Date.UTC(2026, 11, 24, 17) }));
afterEach(() => void vi.useRealTimers());

const ATOCHA = { name: "Atocha", lat: 40.4067, lon: -3.6906 };

async function open(name: string, changes: Partial<Source> = {}) {
  const source = { ...simulation(name), tracks: async () => REAL_TRACKS, outline: async () => REAL_OUTLINE, stations: async () => ({}), ...changes };
  const requests = vi.spyOn(source, "snapshot");
  const messages: FromWorker[] = [];
  const engine = new Engine(source, (message) => messages.push(message));
  engine.setVisible(true);
  await vi.advanceTimersByTimeAsync(0);
  const receiver = new FleetReceiver(REAL_TRACKS);
  let state!: StateMessage;
  let fleet = EMPTY_FLEET; // until the first trains come
  const names: Stations[] = [];
  const alerts: (AlertsFeed | null)[] = [];
  const read = () => {
    for (const message of messages.splice(0)) {
      if (message.type === "stations") names.push(message.stations);
      if (message.type === "alerts") alerts.push(message.feed);
      if (message.type !== "state") continue;
      state = message;
      if (message.fleet) fleet = receiver.unpack(message.fleet);
    }
  };
  let second = 0;
  return {
    engine, requests, names, alerts,
    /** Go on to a second of the visit and tell what the page shows. */
    async at(to: number) {
      await vi.advanceTimersByTimeAsync((to - second) * 1000);
      second = to;
      read();
      const now = (Date.now() + state.offsetMs!) / 1000;
      const trains = state.look === "hidden" ? [] : drawFleet(fleet, Math.min(now, state.stillAt ?? Infinity));
      return { notice: state.notice, look: state.look, age: Math.round(now - state.feedTs!), trains };
    },
  };
}

describe("the notices of RF-26, one by one", () => {
  it("dia: none, with more than 9 trains", async () => {
    const visit = await open("dia");
    for (const second of [2, 30, 90]) {
      const { notice, trains, age } = await visit.at(second);
      expect(notice).toBeNull();
      expect(trains.length).toBeGreaterThan(9);
      expect(age).toBeLessThan(65);
    }
  });

  it("sin-red: the trains stop until the connection is back", async () => {
    const visit = await open("sin-red");
    expect((await visit.at(15)).notice).toBeNull();
    const cut = await visit.at(30);
    expect(cut).toMatchObject({ notice: { kind: "offline" }, look: "still" });
    expect((await visit.at(60)).trains).toEqual(cut.trains);
    expect(await visit.at(90)).toMatchObject({ notice: null, look: "moving" });
  });

  it("retraso: grey after 3 min, and moving again with fresh data", async () => {
    const visit = await open("retraso");
    expect((await visit.at(14)).notice).toBeNull();
    const late = await visit.at(20);
    expect(late).toMatchObject({ notice: { kind: "feed_late" }, look: "still" });
    expect(late.trains.length).toBeGreaterThan(9);
    expect((await visit.at(85)).notice).toBeNull();
  });

  it("perdida: from grey to nothing after 10 min, and back", async () => {
    const visit = await open("perdida");
    expect((await visit.at(5)).notice).toEqual({ kind: "feed_late" });
    expect(await visit.at(20)).toMatchObject({ notice: { kind: "feed_lost" }, trains: [] });
    expect((await visit.at(85)).trains.length).toBeGreaterThan(9);
  });

  it("noche: no service, with the time and station of the first train", async () => {
    const visit = await open("noche");
    expect((await visit.at(2)).notice).toEqual({ kind: "no_service", next: { at: Date.UTC(2026, 10, 10, 4, 32) / 1000, stopId: "18000" } });
  });

  it("sin-trenes: after 3 min without them, and they come back", async () => {
    const visit = await open("sin-trenes");
    expect((await visit.at(5)).notice).toBeNull();
    expect(await visit.at(27)).toMatchObject({ notice: { kind: "no_trains" }, trains: [] });
    const back = await visit.at(85);
    expect(back.notice).toBeNull();
    expect(back.trains.length).toBeGreaterThan(9);
  });

  it("perdidos: three trains are given up", async () => {
    const visit = await open("perdidos");
    expect((await visit.at(5)).notice).toBeNull();
    expect((await visit.at(27)).notice).toEqual({ kind: "trains_lost", count: 3 });
  });

  it("estimados: at least four estimated trains among the real ones", async () => {
    const { trains } = await (await open("estimados")).at(3);
    expect(trains.filter(({ estimated }) => estimated).length).toBeGreaterThanOrEqual(4);
  });

  it("sin-horario: tells that it is missing, tries again and brings the trains", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const visit = await open("sin-horario");
    expect((await visit.at(2)).notice).toBeNull();
    expect(await visit.at(8)).toMatchObject({ notice: { kind: "no_schedule" }, trains: [] });
    const back = await visit.at(90);
    expect(back.notice).toBeNull();
    expect(back.trains.length).toBeGreaterThan(9);
  });

  it("a schedule that ran out a week ago still places the trains (RNF-12)", async () => {
    const { scheduleIndex, scheduleDay } = simulation("dia");
    const [today] = (await scheduleIndex()).days;
    const before = new Date(Date.parse(today.date) - 7 * 86_400_000).toISOString().slice(0, 10);
    const old = copyDay(await scheduleDay(today.date), before);
    const asked: string[] = [];
    const visit = await open("dia", {
      scheduleIndex: async () => ({ v: 1, fingerprint: "", generatedAt: 0, days: [{
        ...today, date: before, services: old.services, firstDeparture: today.firstDeparture - 7 * 86_400, lastArrival: today.lastArrival - 7 * 86_400,
        periods: today.periods.map(([start, end, stopId]) => [start - 7 * 86_400, end - 7 * 86_400, stopId]),
      }] }),
      scheduleDay: async (date) => (asked.push(date), old),
    });
    const { notice, trains } = await visit.at(2);
    expect(asked).toEqual([before]);
    expect(notice).toBeNull();
    expect(trains.length).toBeGreaterThan(9);
  });

  it("sin-vias: tells that the tracks are missing, not that Renfe is, and brings the trains", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { tracks } = simulation("sin-vias"); // it fails by itself until second 60
    const visit = await open("sin-vias", { tracks: async () => (Date.now() < Date.UTC(2026, 11, 24, 17, 1) ? tracks() : REAL_TRACKS) });
    expect((await visit.at(2)).notice).toBeNull();
    expect(await visit.at(8)).toMatchObject({ notice: { kind: "no_tracks" }, trains: [] });
    const back = await visit.at(90);
    expect(back.notice).toBeNull();
    expect(back.trains.length).toBeGreaterThan(9);
  });

  it("fuera: tells how many trains run out of the model, until one comes in", async () => {
    const visit = await open("fuera");
    const { notice, trains } = await visit.at(5);
    expect(trains).toEqual([]);
    expect(notice).toMatchObject({ kind: "all_outside" });
    expect((notice as { count: number }).count).toBeGreaterThan(3);
    const back = await visit.at(110);
    expect(back.notice).toBeNull();
    expect(back.trains.length).toBeGreaterThan(9);
  });

  it("dia, sin-avisos and avisos-perdidos: what the panel of Renfe's alerts has to show (RF-31 to RF-33)", async () => {
    const shown = async (name: string) => {
      const visit = await open(name);
      const { age } = await visit.at(2);
      expect(age).toBeLessThan(60);
      expect(visit.alerts).toHaveLength(1);
      const now = Date.UTC(2026, 10, 9, 14, 32, 13) / 1000;
      return alertsNow(visit.alerts[0], now, (stop) => stop.startsWith("180"));
    };
    expect(await shown("sin-avisos")).toBeNull();
    expect(await shown("avisos-perdidos")).toEqual({ available: false });
    expect(await shown("dia")).toMatchObject({ available: true, lines: [{}, { lines: ["C9"] }], stations: [{ stops: ["18000"] }, { stops: ["18002"] }] });
  });

  it("has a test for every scenario", () => {
    expect(Object.keys(SCENARIOS)).toEqual(["dia", "sin-red", "retraso", "perdida", "noche", "sin-trenes", "perdidos", "estimados", "sin-avisos", "avisos-perdidos", "sin-vias", "fuera", "sin-horario"]);
  });
});

describe("requests", () => {
  it("does not keep asking every 5 s when the server fails after an answer without the schedule", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { snapshot } = simulation("dia");
    let answers = 0;
    const visit = await open("dia", {
      snapshot: () => (answers++ === 0 ? snapshot() : Promise.reject(new Unreachable("down"))),
      scheduleIndex: () => Promise.reject(new Unreachable("down")),
    });
    await visit.at(121);
    expect(visit.requests.mock.calls.length).toBeLessThanOrEqual(9); // 0, 5, 10 and then every 20 s
  });

  it("asks every 20 s while in sight, never in the background, and at once on coming back", async () => {
    const visit = await open("dia");
    expect(visit.requests).toHaveBeenCalledTimes(1);
    await visit.at(61);
    expect(visit.requests).toHaveBeenCalledTimes(4);
    visit.engine.setVisible(false);
    await visit.at(300);
    expect(visit.requests).toHaveBeenCalledTimes(4);
    visit.engine.setVisible(true);
    const back = await visit.at(302);
    expect(visit.requests).toHaveBeenCalledTimes(5);
    expect(back.notice).toBeNull();
    expect(back.trains.length).toBeGreaterThan(9);
    expect(back.trains.every(({ opacity }) => opacity > 0)).toBe(true);
  });

  it("coming back with a bad network, does not show old trains as if they were current", async () => {
    const visit = await open("dia");
    await visit.at(30);
    visit.engine.setVisible(false);
    visit.requests.mockImplementation(() => new Promise((_, fail) => setTimeout(() => fail(new Unreachable("timeout")), 10_000)));
    await visit.at(900);
    visit.engine.setVisible(true);
    for (const second of [900, 905, 915]) expect(await visit.at(second)).toMatchObject({ notice: null, look: "hidden", trains: [] });
    expect(await visit.at(926)).toMatchObject({ notice: { kind: "offline" }, look: "hidden" });
  });

  it("asks for the earlier positions only when the trains start from still, and does without them if it fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const past = vi.fn<Source["past"]>().mockRejectedValue(new Unreachable("no"));
    const visit = await open("dia", { past });
    expect((await visit.at(45)).trains.length).toBeGreaterThan(9);
    expect(past).toHaveBeenCalledTimes(1);
    visit.engine.setVisible(false);
    await visit.at(120);
    visit.engine.setVisible(true);
    expect((await visit.at(125)).notice).toBeNull();
    expect(past).toHaveBeenCalledTimes(2);
  });

  it("does not wait for long for the earlier positions", async () => {
    const never = vi.spyOn(globalThis, "fetch").mockImplementation((_, options) =>
      new Promise((_done, fail) => options!.signal!.addEventListener("abort", () => fail(new Error("timeout")))));
    vi.useRealTimers();
    const start = Date.now();
    await expect(server.past()).rejects.toThrow();
    expect(Date.now() - start).toBeLessThan(2_000);
    expect(never.mock.calls[0][0]).toBe("/api/recent");
    never.mockRestore();
  });

  it("drops an answer that arrives with the page already hidden", async () => {
    const visit = await open("dia");
    const before = await visit.at(19);
    const answer = await simulation("dia").snapshot();
    visit.requests.mockImplementationOnce(() => new Promise((done) => setTimeout(() => done({ ...answer, serverTimeMs: 0 }), 3_000)));
    await visit.at(21);
    visit.engine.setVisible(false);
    expect((await visit.at(30)).age).toBe(before.age + 11); // the clock has not been touched
    visit.engine.setVisible(true);
    expect((await visit.at(31)).look).toBe("moving");
  });

  it("believes the device about its network, and asks at once when it is back", async () => {
    const visit = await open("dia");
    await visit.at(5);
    visit.engine.setOnline(false);
    expect(await visit.at(6)).toMatchObject({ notice: { kind: "offline" }, look: "still" });
    visit.engine.setOnline(true);
    expect(await visit.at(7)).toMatchObject({ notice: null, look: "moving" });
    expect(visit.requests).toHaveBeenCalledTimes(2);
  });

  it("draws the trains without the names of the stations, and asks for them again", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const stations = vi.fn<Source["stations"]>().mockRejectedValueOnce(new Unreachable("no")).mockResolvedValue({ 18000: ATOCHA });
    const visit = await open("dia", { stations });
    const { notice, trains } = await visit.at(2);
    expect(notice).toBeNull();
    expect(trains.length).toBeGreaterThan(9);
    expect(visit.names).toEqual([]);
    await visit.at(62);
    expect(visit.names).toEqual([{ 18000: ATOCHA }]);
    expect(stations).toHaveBeenCalledTimes(2);
  });
});

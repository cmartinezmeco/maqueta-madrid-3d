import { describe, expect, it } from "vitest";
import { ageText, clockText, minuteText, noticeFor, noticeText, stationName, trainsLook, type Facts } from "../../src/core/status.js";

const NOW = Date.UTC(2026, 10, 9, 14, 0) / 1000;
const IN_SERVICE = { inService: true, since: NOW - 36_000 } as const;
const CLOSED = { inService: false, next: { at: NOW + 3600, stopId: "18000" } } as const;

/** Everything is fine, with what is said changed. */
const facts = (changes: Partial<Facts> = {}): Facts => ({
  now: NOW, offline: false, feedTs: NOW - 25, feedMissing: false, service: IN_SERVICE, missing: null, gap: null, outside: null, lostTrains: 0, ...changes,
});
const kind = (changes: Partial<Facts>) => noticeFor(facts(changes))?.kind ?? null;
const emptyFor = (seconds: number) => ({ since: NOW - seconds, endsAt: NOW - seconds + 180 });

describe("noticeFor", () => {
  it("says nothing when all is well, or before the first answer", () => {
    expect(noticeFor(facts())).toBeNull();
    expect(noticeFor(facts({ feedTs: null, service: null }))).toBeNull();
  });

  it("tells late data (over 3 min) from a lost feed (over 10 min)", () => {
    expect(kind({ feedTs: NOW - 180 })).toBeNull();
    expect(kind({ feedTs: NOW - 181 })).toBe("feed_late");
    expect(kind({ feedTs: NOW - 600 })).toBe("feed_late");
    expect(kind({ feedTs: NOW - 601 })).toBe("feed_lost");
    expect(kind({ feedTs: null, feedMissing: true })).toBe("feed_lost");
  });

  it("says that the schedule is missing, after the notices about the data and before the ones that need it", () => {
    const missing = { service: null, missing: "schedule" } as const;
    expect(kind(missing)).toBe("no_schedule");
    expect(kind({ ...missing, feedTs: NOW - 200 })).toBe("feed_late");
    expect(kind({ ...missing, offline: true })).toBe("offline");
    expect(kind({ ...missing, gap: emptyFor(900), lostTrains: 2 })).toBe("no_schedule");
    expect(noticeText({ kind: "no_schedule" }, {})).toEqual({
      title: "No se ha podido cargar el horario", detail: "Sin él no se pueden colocar los trenes. Se está volviendo a intentar",
    });
  });

  it("says that the tracks are missing in the same place of the list", () => {
    const missing = { service: null, missing: "tracks" } as const;
    expect(kind(missing)).toBe("no_tracks");
    expect(kind({ ...missing, feedTs: NOW - 200 })).toBe("feed_late");
    expect(noticeText({ kind: "no_tracks" }, {})).toEqual({
      title: "No se han podido cargar las vías", detail: "Sin ellas no se pueden colocar los trenes. Se está volviendo a intentar",
    });
  });

  it("says that all the trains are outside after 3 min, before the ones we stopped following", () => {
    const outside = (seconds: number) => ({ since: NOW - seconds, count: 4 });
    expect(kind({ outside: outside(179) })).toBeNull();
    expect(noticeFor(facts({ outside: outside(180), lostTrains: 2 }))).toEqual({ kind: "all_outside", count: 4 });
    expect(kind({ outside: outside(900), gap: emptyFor(180) })).toBe("no_trains");
    expect(noticeText({ kind: "all_outside", count: 4 }, {})).toEqual({
      title: "Ahora no hay trenes dentro de la maqueta", detail: "Hay 4 en marcha fuera de la M-30",
    });
  });

  it("says there is no service outside its hours, only without trains in the feed", () => {
    const gap = { since: NOW - 5, endsAt: NOW - 5 };
    expect(noticeFor(facts({ service: CLOSED, gap }))).toEqual({ kind: "no_service", next: CLOSED.next });
    expect(kind({ service: CLOSED })).toBeNull(); // RF-29
    // The last trains are still on screen.
    expect(kind({ service: CLOSED, gap: { since: NOW - 60, endsAt: NOW + 120 } })).toBeNull();
  });

  it("says there are no trains after 3 min without them in service hours", () => {
    expect(kind({ gap: emptyFor(30) })).toBeNull(); // a Madrid gap (RF-27)
    expect(kind({ gap: emptyFor(180) })).toBe("no_trains");
  });

  it("gives the first train of the day 3 min to appear", () => {
    const gap = { since: NOW - 7200, endsAt: NOW - 7200 };
    expect(kind({ gap, service: { inService: true, since: NOW - 60 } })).toBeNull();
    expect(kind({ gap, service: { inService: true, since: NOW - 180 } })).toBe("no_trains");
  });

  it("counts the trains we stopped following", () => {
    expect(noticeFor(facts({ lostTrains: 2 }))).toEqual({ kind: "trains_lost", count: 2 });
  });

  it("shows only the first of the list when several apply", () => {
    const all: Partial<Facts> = { offline: true, feedTs: NOW - 700, gap: emptyFor(900), lostTrains: 3 };
    expect(kind(all)).toBe("offline");
    expect(kind({ ...all, offline: false })).toBe("feed_lost");
    expect(kind({ ...all, offline: false, feedTs: NOW - 200 })).toBe("feed_late");
    expect(kind({ ...all, offline: false, feedTs: NOW, service: CLOSED })).toBe("no_service");
    expect(kind({ ...all, offline: false, feedTs: NOW })).toBe("no_trains");
    expect(kind({ ...all, offline: false, feedTs: NOW, gap: null })).toBe("trains_lost");
  });
});

describe("trainsLook", () => {
  it("stops them in grey with late data and hides them with a lost feed", () => {
    expect(trainsLook({ kind: "feed_late" }, 200)).toBe("still");
    expect(trainsLook({ kind: "feed_lost" }, 700)).toBe("hidden");
  });

  it("without connection, hides them once the data are over 10 min old", () => {
    expect(trainsLook({ kind: "offline" }, 30)).toBe("still");
    expect(trainsLook({ kind: "offline" }, 601)).toBe("hidden");
    expect(trainsLook({ kind: "offline" }, null)).toBe("hidden");
  });

  it("lets them move in any other case", () => {
    expect(trainsLook(null, 30)).toBe("moving");
    expect(trainsLook({ kind: "trains_lost", count: 1 }, 30)).toBe("moving");
  });
});

describe("texts", () => {
  it("gives the time in Madrid, in winter and in summer", () => {
    expect(clockText(Date.UTC(2026, 10, 9, 9, 42, 20) / 1000)).toBe("10:42:20");
    expect(clockText(Date.UTC(2026, 6, 9, 23, 5, 7) / 1000)).toBe("01:05:07");
    expect(minuteText(Date.UTC(2026, 10, 12, 4, 32) / 1000)).toBe("5:32");
    expect(minuteText(Date.UTC(2026, 10, 11, 23, 4) / 1000)).toBe("0:04");
  });

  it("follows the clock changes of October and March", () => {
    // 25/10/2026: 2:30 happens twice.
    expect(minuteText(Date.UTC(2026, 9, 25, 0, 30) / 1000)).toBe("2:30");
    expect(minuteText(Date.UTC(2026, 9, 25, 1, 30) / 1000)).toBe("2:30");
    // 28/03/2027: from 1:59 to 3:00.
    expect(minuteText(Date.UTC(2027, 2, 28, 0, 59) / 1000)).toBe("1:59");
    expect(minuteText(Date.UTC(2027, 2, 28, 1, 0) / 1000)).toBe("3:00");
  });

  it("gives the age in the unit that fits", () => {
    expect([0.4, 40.9, 60, 239, 3600, 9000].map(ageText)).toEqual(["hace 0 s", "hace 40 s", "hace 1 min", "hace 3 min", "hace 1 h", "hace 2 h"]);
    expect(ageText(-3)).toBe("hace 0 s"); // Renfe's clock slightly ahead
  });

  it("says when and where the first train leaves", () => {
    const next = { at: Date.UTC(2026, 10, 12, 4, 32) / 1000, stopId: "18000" };
    const stations = { "18000": { name: "Madrid-Atocha Cercanías" } };
    expect(noticeText({ kind: "no_service", next }, stations).detail).toBe("Según el horario, el primero sale a las 5:32 de Atocha");
    expect(noticeText({ kind: "no_service", next }, {}).detail).toBe("Según el horario, el primero sale a las 5:32");
    const night = { ...next, at: Date.UTC(2026, 10, 12, 0, 5) / 1000 };
    expect(noticeText({ kind: "no_service", next: night }, stations).detail).toBe("Según el horario, el primero sale a la 1:05 de Atocha");
    expect(noticeText({ kind: "no_service", next: null }, {}).detail).toBeUndefined();
  });

  it("sends to the alerts of Renfe when there are no trains and some alert may tell why (RF-26)", () => {
    const none = { kind: "no_trains" } as const;
    expect(noticeText(none, {}).detail).toBe("Renfe no da ningún tren en marcha desde hace más de 3 min");
    expect(noticeText(none, {}, true).detail).toBe("Renfe no da ningún tren en marcha desde hace más de 3 min. Mira si sus avisos lo explican");
  });

  it("only says how long the data have been missing if there were any", () => {
    expect(noticeText(noticeFor(facts({ feedTs: NOW - 601 }))!, {}).detail).toContain("más de 10 min");
    const never = noticeText(noticeFor(facts({ feedTs: null, feedMissing: true }))!, {});
    expect(never).toEqual({ title: "Conexión perdida con Renfe", detail: "Todavía no ha llegado ningún dato" });
  });

  it("agrees with the number of trains", () => {
    expect(noticeText({ kind: "trains_lost", count: 1 }, {}).title).toBe("1 tren se ha dejado de seguir por falta de datos");
    expect(noticeText({ kind: "trains_lost", count: 3 }, {}).title).toBe("3 trenes se han dejado de seguir por falta de datos");
  });

  it("drops what Renfe adds to the names in the city", () => {
    expect(stationName("Madrid-Príncipe Pío")).toBe("Príncipe Pío");
    expect(stationName("Aravaca")).toBe("Aravaca");
  });
});

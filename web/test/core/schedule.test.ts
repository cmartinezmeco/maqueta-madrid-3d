import { describe, expect, it } from "vitest";
import {
  copyDay,
  daysToLoad,
  expectedArrival,
  findTrip,
  keepGoing,
  scheduledArrival,
  serviceDayOfTrip,
  serviceStatus,
  stopTimesUtc,
  type ScheduleDay,
  type ScheduleIndex,
} from "../../src/core/schedule.js";

const utc = (y: number, mo: number, d: number, h: number, mi = 0) => Date.UTC(y, mo - 1, d, h, mi) / 1000;
const hms = (h: number, m: number) => h * 3600 + m * 60;

/** 11/11 and 12/11/2026 in Madrid (UTC+1): each service day starts at 23:00 UTC the day before. */
const BASE_11 = utc(2026, 11, 10, 23);
const BASE_12 = utc(2026, 11, 11, 23);

const DAY_11: ScheduleDay = {
  date: "2026-11-11",
  baseUtc: BASE_11,
  services: ["1014X"],
  trips: [
    {
      id: "1014X00002C3",
      line: "C3",
      shape: "10_C3_INV",
      to: "35001",
      stops: [
        ["18000", hms(23, 58), hms(23, 59)],
        ["35001", hms(24, 53), hms(24, 53)], // after midnight, still on the 11th's service day
      ],
    },
  ],
};

const DAY_12: ScheduleDay = {
  date: "2026-11-12",
  baseUtc: BASE_12,
  services: ["1015J"],
  trips: [
    {
      id: "1015J00001C1",
      line: "C1",
      shape: "10_C1",
      to: "10000",
      stops: [
        ["17000", hms(5, 32), hms(5, 32)],
        ["18000", hms(5, 40), hms(5, 41)],
        ["10000", hms(5, 50), hms(5, 50)],
      ],
    },
  ],
};

const INDEX: ScheduleIndex = {
  v: 1,
  fingerprint: "abc",
  generatedAt: 0,
  days: [
    {
      date: "2026-11-11",
      services: ["1014X"],
      trips: 820,
      firstDeparture: BASE_11 + hms(5, 30),
      firstStop: "19003",
      lastArrival: BASE_11 + hms(24, 53),
      periods: [[BASE_11 + hms(5, 30), BASE_11 + hms(24, 53), "19003"]],
    },
    {
      date: "2026-11-12",
      services: ["1015J"],
      trips: 1032,
      firstDeparture: BASE_12 + hms(0, 4),
      firstStop: "35002",
      lastArrival: BASE_12 + hms(24, 50),
      // Renfe lists a night train after midnight on the 12th (00:04), then nothing until 04:55.
      periods: [
        [BASE_12 + hms(0, 4), BASE_12 + hms(1, 0), "35002"],
        [BASE_12 + hms(4, 55), BASE_12 + hms(24, 50), "18000"],
      ],
    },
  ],
};

describe("serviceStatus", () => {
  it("is in service between the first train and the last arrival", () => {
    expect(serviceStatus(INDEX, utc(2026, 11, 12, 11))).toEqual({ inService: true, since: BASE_12 + hms(4, 55) });
  });

  it("is still in service after midnight while yesterday's last trains run", () => {
    expect(serviceStatus(INDEX, utc(2026, 11, 11, 23, 30))).toEqual({ inService: true, since: BASE_11 + hms(5, 30) }); // 00:30 in Madrid
  });

  it("gives the next first train and its station outside service hours", () => {
    expect(serviceStatus(INDEX, utc(2026, 11, 12, 2))).toEqual({
      inService: false,
      next: { at: BASE_12 + hms(4, 55), stopId: "18000" },
    }); // 03:00 in Madrid
  });

  it("counts night trains listed on the next day, and the gap after them as no service", () => {
    expect(serviceStatus(INDEX, utc(2026, 11, 11, 23, 50))).toEqual({ inService: true, since: BASE_11 + hms(5, 30) }); // 00:50, both days running
    expect(serviceStatus(INDEX, utc(2026, 11, 12, 0, 30)).inService).toBe(false); // 01:30
  });

  it("has no next train once the schedule has run out", () => {
    expect(serviceStatus(INDEX, utc(2026, 11, 14, 2))).toEqual({ inService: false, next: null });
  });
});

describe("daysToLoad", () => {
  it("loads only today during the day", () => {
    expect(daysToLoad(INDEX, utc(2026, 11, 12, 11))).toEqual(["2026-11-12"]);
  });

  it("keeps yesterday while its last trains run after midnight", () => {
    expect(daysToLoad(INDEX, utc(2026, 11, 11, 23, 30))).toEqual(["2026-11-11", "2026-11-12"]);
    expect(daysToLoad(INDEX, utc(2026, 11, 12, 2))).toEqual(["2026-11-12"]); // 03:00
  });

  it("loads a day from a little before its first train, and both days around midnight", () => {
    expect(daysToLoad(INDEX, utc(2026, 11, 11, 22, 40))).toEqual(["2026-11-11", "2026-11-12"]); // 23:40
    expect(daysToLoad(INDEX, utc(2026, 11, 11, 21, 40))).toEqual(["2026-11-11", "2026-11-12"]); // 22:40, first of the 12th at 00:04
    expect(daysToLoad(INDEX, utc(2026, 11, 11, 21, 30))).toEqual(["2026-11-11"]); // 22:30
  });
});

describe("trips", () => {
  it("finds the service day of a trip from its identifier", () => {
    expect(serviceDayOfTrip(INDEX, "1015J00001C1")?.date).toBe("2026-11-12");
    expect(serviceDayOfTrip(INDEX, "1099Z00001C1")).toBeNull();
  });

  it("finds a trip among the loaded days", () => {
    expect(findTrip([DAY_11, DAY_12], "1015J00001C1")).toEqual({ day: DAY_12, trip: DAY_12.trips[0] });
    expect(findTrip([DAY_11, DAY_12], "nope")).toBeNull();
  });

  it("turns stop times into instants, also after midnight", () => {
    expect(stopTimesUtc(DAY_11, DAY_11.trips[0])).toEqual([
      { stopId: "18000", arrival: utc(2026, 11, 11, 22, 58), departure: utc(2026, 11, 11, 22, 59) },
      { stopId: "35001", arrival: utc(2026, 11, 11, 23, 53), departure: utc(2026, 11, 11, 23, 53) },
    ]);
  });

  it("uses the base of the day, so clock changes need nothing else", () => {
    // 25/10/2026, clocks go back: the build gives 23:00 UTC of the 24th as base.
    const day: ScheduleDay = { ...DAY_12, date: "2026-10-25", baseUtc: utc(2026, 10, 24, 23) };
    expect(stopTimesUtc(day, day.trips[0])[0].departure).toBe(utc(2026, 10, 25, 4, 32)); // 05:32 CET
  });

  it("gives the scheduled arrival and the expected one with the last known delay", () => {
    const trip = DAY_12.trips[0];
    expect(scheduledArrival(DAY_12, trip)).toBe(BASE_12 + hms(5, 50));
    expect(expectedArrival(DAY_12, trip, 240)).toBe(BASE_12 + hms(5, 54));
    expect(expectedArrival(DAY_12, trip, -60)).toBe(BASE_12 + hms(5, 49));
    expect(expectedArrival(DAY_12, trip, null)).toBe(BASE_12 + hms(5, 50));
  });
});

describe("once the schedule has run out (RNF-12)", () => {
  it("changes nothing while there are days left", () => {
    expect(keepGoing(INDEX, utc(2026, 11, 10, 11))).toBe(INDEX);
  });

  it("each day is the same one of its last week, with the number that Renfe gives to its services", () => {
    const now = utc(2026, 11, 26, 11); // Thursday, two weeks after the last day
    const { days } = keepGoing(INDEX, now);
    expect(days.map(({ date, copyOf, services }) => [date, copyOf, services[0]])).toEqual([
      ["2026-11-11", undefined, "1014X"],
      ["2026-11-12", undefined, "1015J"],
      ["2026-11-25", "2026-11-11", "1028X"],
      ["2026-11-26", "2026-11-12", "1029J"],
    ]);
    expect(daysToLoad(keepGoing(INDEX, now), now)).toEqual(["2026-11-26"]);
    expect(serviceStatus(keepGoing(INDEX, now), now)).toEqual({ inService: true, since: BASE_12 + 14 * 86_400 + hms(4, 55) });
  });

  it("the night after the last day already has the next one, if its week has it", () => {
    const week = { ...INDEX, days: [{ ...INDEX.days[1], date: "2026-11-06" }, ...INDEX.days] };
    expect(keepGoing(week, utc(2026, 11, 12, 22)).days.pop()).toMatchObject({ date: "2026-11-13", copyOf: "2026-11-06" });
  });

  it("its trips leave at the same time of the clock, also after the change of March", () => {
    const copy = copyDay(DAY_12, "2027-04-01");
    expect(copy).toMatchObject({ date: "2027-04-01", services: ["1155J"], baseUtc: utc(2027, 3, 31, 22) });
    expect(copy.trips[0]).toEqual({ ...DAY_12.trips[0], id: "1155J00001C1" });
    expect(copyDay(DAY_12, DAY_12.date)).toEqual(DAY_12);
  });
});

import { describe, expect, it } from "vitest";
import {
  followTimetable,
  MAX_HOLD_S,
  motionOpacity,
  moveTo,
  positionAt,
  rest,
  timetableAt,
  type Timetable,
} from "../../src/core/motion.js";

const T = 1_794_200_000;

describe("moving forward (RF-11)", () => {
  it("goes evenly to the new position in the time between the last two changes", () => {
    const motion = moveTo(rest(1000, T), T, 1400, 40);
    expect([0, 10, 20, 40, 300].map((s) => positionAt(motion, T + s))).toEqual([1000, 1100, 1200, 1400, 1400]);
  });

  it("never takes more than 60 s, even after minutes with frozen coordinates", () => {
    const motion = moveTo(rest(0, T), T, 6000, 400);
    expect(positionAt(motion, T + 30)).toBe(3000);
    expect(positionAt(motion, T + 60)).toBe(6000);
  });

  it("starts from where the train is drawn when the change comes halfway", () => {
    const first = moveTo(rest(0, T), T, 1000, 40);
    const second = moveTo(first, T + 20, 1100, 20);
    expect(positionAt(second, T + 20)).toBe(500);
    expect(positionAt(second, T + 40)).toBe(1100);
  });

  it("takes longer rather than going over 120 km/h, but never more than 60 s", () => {
    const motion = moveTo(rest(0, T), T, 1500, 20);
    expect(positionAt(motion, T + 30)).toBeCloseTo(1000);
    expect(positionAt(motion, T + 45)).toBe(1500);
    const far = moveTo(rest(0, T), T, 4000, 20);
    expect(positionAt(far, T + 30)).toBe(2000);
    expect(positionAt(far, T + 60)).toBe(4000);
  });
});

describe("positions that go back (RF-12)", () => {
  const moving = moveTo(rest(500, T), T, 1000, 20);

  it("stops the train until the real position catches up", () => {
    const held = moveTo(moving, T + 20, 400, 20);
    expect(positionAt(held, T + 60)).toBe(1000);
    const released = moveTo(held, T + 60, 1600, 40);
    expect(positionAt(released, T + 60)).toBe(1000);
    expect(positionAt(released, T + 100)).toBe(1600);
  });

  it("puts it in its real position after 3 min, with a fade", () => {
    const held = moveTo(moving, T + 20, 400, 20);
    const jump = T + 20 + MAX_HOLD_S;
    expect([positionAt(held, jump), motionOpacity(held, jump)]).toEqual([1000, 1]);
    expect(motionOpacity(held, jump + 0.25)).toBeCloseTo(0.5);
    expect([positionAt(held, jump + 0.5), motionOpacity(held, jump + 0.5)]).toEqual([400, 0]);
    expect([positionAt(held, jump + 1), motionOpacity(held, jump + 1)]).toEqual([400, 1]);
  });

  it("counts the 3 min from the first position behind, and uses the last one", () => {
    let held = moveTo(moving, T + 20, 400, 20);
    held = moveTo(held, T + 100, 700, 80);
    expect(positionAt(held, T + 20 + MAX_HOLD_S)).toBe(1000);
    expect(positionAt(held, T + 21 + MAX_HOLD_S)).toBe(700);
  });

  it("does not hold for a few metres", () => {
    const motion = moveTo(rest(1000, T), T, 985, 20);
    expect(motion.kind).toBe("glide");
    expect(positionAt(motion, T + 20)).toBe(1000);
  });
});

describe("following the timetable (estimated trains)", () => {
  /** Leaves 0 at T, stands at 1000 from T+100 to T+130 and arrives at 2000 at T+230. */
  const TIMETABLE: Timetable = [[T, 0], [T + 100, 1000], [T + 130, 1000], [T + 230, 2000]];

  it("reads positions between stations, at stations and beyond both ends", () => {
    expect([-50, 50, 115, 180, 900].map((s) => timetableAt(TIMETABLE, T + s))).toEqual([0, 500, 1000, 1500, 2000]);
  });

  it("joins the timetable little by little and then follows it", () => {
    const motion = followTimetable(rest(200, T + 40), T + 40, TIMETABLE);
    expect(positionAt(motion, T + 40)).toBe(200);
    expect(positionAt(motion, T + 100)).toBe(1000);
    expect(positionAt(motion, T + 180)).toBe(1500);
  });

  it("waits, without going back, if the timetable is behind", () => {
    const motion = followTimetable(rest(1300, T + 40), T + 40, TIMETABLE);
    expect(positionAt(motion, T + 130)).toBe(1300);
    expect(positionAt(motion, T + 180)).toBe(1500);
  });

  it("never goes back at any moment", () => {
    const motion = followTimetable(rest(200, T), T, TIMETABLE);
    let last = 0;
    for (let s = 0; s <= 300; s++) {
      const m = positionAt(motion, T + s);
      expect(m).toBeGreaterThanOrEqual(last);
      last = m;
    }
  });
});

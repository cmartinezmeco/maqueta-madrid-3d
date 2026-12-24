import { describe, expect, it } from "vitest";
import { serverSeconds, updateClock } from "../../src/core/clock.js";

const SERVER = 1_798_132_385_000;

describe("updateClock", () => {
  it("takes the server's time halfway between the request and the answer", () => {
    expect(updateClock(null, SERVER, SERVER - 100, SERVER + 100)).toEqual({ offsetMs: 0, errorMs: 100 });
  });

  it("corrects a device whose clock is an hour ahead", () => {
    const device = SERVER + 3_600_000;
    const clock = updateClock(null, SERVER, device - 50, device + 50);
    expect(serverSeconds(clock, device + 10_000)).toBe(SERVER / 1000 + 10);
  });

  it("does not move with the ups and downs of the network", () => {
    const first = updateClock(null, SERVER, SERVER - 40, SERVER + 40);
    // The next answer took 600 ms on the way back: it seems 260 ms off, but it may well agree.
    expect(updateClock(first, SERVER + 20_000, SERVER + 19_960, SERVER + 20_600)).toBe(first);
  });

  it("improves with a more precise answer", () => {
    const slow = updateClock(null, SERVER, SERVER - 100, SERVER + 1900);
    expect(slow.offsetMs).toBe(-900);
    expect(updateClock(slow, SERVER + 20_000, SERVER + 19_970, SERVER + 20_030)).toEqual({ offsetMs: 0, errorMs: 30 });
  });

  it("follows the device when its clock is changed", () => {
    const first = updateClock(null, SERVER, SERVER - 40, SERVER + 40);
    const later = SERVER + 20_000 - 120_000; // the visitor put it back 2 min
    expect(updateClock(first, SERVER + 20_000, later - 300, later + 300).offsetMs).toBe(120_000);
  });
});

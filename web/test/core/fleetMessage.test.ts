import { describe, expect, it } from "vitest";
import { FleetReceiver, FleetSender } from "../../src/core/fleetMessage.js";
import { PathBuilder } from "../../src/core/placement.js";
import { applySnapshot, drawFleet, EMPTY_FLEET, TripBook } from "../../src/core/tracking.js";
import { REAL_WINDOW } from "../support/renfe.js";
import { REAL_OUTLINE, REAL_TRACKS } from "../support/tracks.js";

describe("the trains sent to the page", () => {
  it("are drawn exactly as in the worker, and each path travels only once", () => {
    const book = new TripBook([REAL_WINDOW.schedule], new PathBuilder(REAL_TRACKS, REAL_OUTLINE));
    const sender = new FleetSender(REAL_TRACKS);
    const receiver = new FleetReceiver(structuredClone(REAL_TRACKS));
    const seen = new Set<string>();
    let fleet = EMPTY_FLEET;
    for (const snapshot of REAL_WINDOW.snapshots.slice(0, 20)) {
      fleet = applySnapshot(fleet, snapshot, { now: snapshot.ts + 20, book, inService: true });
      const message = structuredClone(sender.pack(fleet));
      for (const [id] of message.trips) {
        expect(seen.has(id)).toBe(false);
        seen.add(id);
      }
      expect(drawFleet(receiver.unpack(message), snapshot.ts + 30)).toEqual(drawFleet(fleet, snapshot.ts + 30));
    }
    expect(seen.size).toBeGreaterThan(50);
    // Without paths, a message is a few KB: nothing for the page to stop at.
    expect(JSON.stringify(sender.pack(fleet)).length).toBeLessThan(150_000);
  });
});

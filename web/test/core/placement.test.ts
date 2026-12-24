import { describe, expect, it } from "vitest";
import { isInside } from "../../src/core/camera.js";
import type { Vehicle } from "../../src/core/madrid.js";
import { isInModel, PathBuilder, placeVehicle, project, trackPoint } from "../../src/core/placement.js";
import { REAL_WINDOW } from "../support/renfe.js";
import { north, REAL_OUTLINE, REAL_TRACKS, squareOutline, straightRoute, trip } from "../support/tracks.js";

/** A–B–C–D every 1000 m going north and back, plus a line that goes on to E. */
const TRACKS = {
  routes: {
    up: straightRoute("C1", [["A", 0], ["B", 1000], ["C", 2000], ["D", 3000]]),
    down: straightRoute("C1", [["D", 3000], ["C", 2000], ["B", 1000], ["A", 0]]),
    other: straightRoute("C2", [["C", 2000], ["D", 3000], ["E", 4000], ["F", 5000]]),
  },
};
const builder = new PathBuilder(TRACKS, squareOutline(500, 10_000));
const UP = trip("1", "C1", [["A", 0], ["B", 60], ["C", 120], ["D", 180]]);

const vehicle = (metres: number, status: Vehicle["status"], stopId: string | null, eastM = 0): Vehicle => ({
  tripId: "1",
  position: north(metres, eastM),
  status,
  stopId,
});

describe("PathBuilder", () => {
  it("measures the stops along the path and the stretch inside the model", () => {
    const path = builder.build(UP);
    expect(path.stopM).toEqual([0, 1000, 2000, 3000]);
    expect(path.inside).toHaveLength(1);
    expect(path.inside[0][0]).toBeCloseTo(500, 0);
    expect(path.inside[0][1]).toBe(3000);
  });

  it("follows the order of the stops even if the shape is the opposite one", () => {
    const path = builder.build({ ...trip("1", "C1", [["C", 0], ["B", 60], ["A", 120]]), shape: "up" });
    expect(path.legs[0].route).toBe(TRACKS.routes.down);
    expect(trackPoint(path, 500)!.bearing).toBeCloseTo(180);
  });

  it("keeps to its own line and borrows another only beyond it", () => {
    const path = builder.build(trip("1", "C1", [["B", 0], ["C", 60], ["D", 120], ["E", 180], ["F", 240]]));
    expect(path.legs.map((leg) => leg.route?.line)).toEqual(["C1", "C1", "C2", "C2"]);
    expect(path.stopM).toEqual([0, 1000, 2000, 3000, 4000]);
    expect(path.inside).toEqual([[0, 4000]]);
  });

  it("leaves out the stretches that no route covers", () => {
    const path = builder.build(trip("1", "C1", [["Z", 0], ["A", 60], ["B", 120], ["Y", 180]]));
    expect(path.legs.map((leg) => leg.route !== null)).toEqual([false, true, false]);
    expect(path.stopM).toEqual([0, 0, 1000, 1000]);
  });
});

describe("placeVehicle", () => {
  const path = builder.build(UP);

  it("places a train in transit on the leg after the station it has left", () => {
    const placed = placeVehicle(path, vehicle(1400, "IN_TRANSIT_TO", "B"));
    expect(placed).toMatchObject({ ok: true, covered: true });
    expect(placed.ok && placed.m).toBeCloseTo(1400, 0);
  });

  it("places a train arriving or stopped at the station itself", () => {
    expect(placeVehicle(path, vehicle(2000, "INCOMING_AT", "C"))).toEqual({ ok: true, m: 2000, covered: true });
    expect(placeVehicle(path, vehicle(3000, "STOPPED_AT", "D"))).toEqual({ ok: true, m: 3000, covered: true });
    expect(placeVehicle(path, vehicle(3000, "IN_TRANSIT_TO", "D"))).toEqual({ ok: true, m: 3000, covered: true });
  });

  it("applies the fraction between stations when the two lines have different lengths", () => {
    const route = straightRoute("C1", [["A", 0], ["B", 1000]]);
    route.real = { ...route.real, m: [0, 1200], stations: [{ stop: "A", m: 0 }, { stop: "B", m: 1200 }] };
    const longer = new PathBuilder({ routes: { route } }, squareOutline(-100, 2000)).build(trip("1", "C1", [["A", 0], ["B", 60]]));
    const placed = placeVehicle(longer, vehicle(250, "IN_TRANSIT_TO", "A"));
    expect(placed.ok && placed.m).toBeCloseTo(300, 0);
  });

  it("rejects a position that contradicts its own station", () => {
    expect(placeVehicle(path, vehicle(2600, "IN_TRANSIT_TO", "A"))).toEqual({ ok: false, reason: "off_route" });
    expect(placeVehicle(path, vehicle(0, "STOPPED_AT", "C"))).toEqual({ ok: false, reason: "off_route" });
    expect(placeVehicle(path, vehicle(500, "IN_TRANSIT_TO", "A", 400))).toEqual({ ok: false, reason: "off_route" });
  });

  it("rejects a train without position or with a station that is not in its trip", () => {
    expect(placeVehicle(path, { ...vehicle(0, "STOPPED_AT", "A"), position: null })).toEqual({ ok: false, reason: "no_position" });
    expect(placeVehicle(path, vehicle(0, "STOPPED_AT", "Z"))).toEqual({ ok: false, reason: "unknown_stop" });
    expect(placeVehicle(path, vehicle(0, "STOPPED_AT", null))).toEqual({ ok: false, reason: "unknown_stop" });
  });

  it("says so where no route covers the train", () => {
    const partial = builder.build(trip("1", "C1", [["Z", 0], ["A", 60], ["B", 120], ["Y", 180]]));
    expect(placeVehicle(partial, vehicle(-900, "IN_TRANSIT_TO", "Z"))).toEqual({ ok: true, m: 0, covered: false });
    expect(placeVehicle(partial, vehicle(1900, "IN_TRANSIT_TO", "B"))).toEqual({ ok: true, m: 1000, covered: false });
    expect(placeVehicle(partial, vehicle(2900, "STOPPED_AT", "Y"))).toEqual({ ok: true, m: 1000, covered: false });
    expect(placeVehicle(partial, vehicle(1000, "STOPPED_AT", "B"))).toEqual({ ok: true, m: 1000, covered: true });
  });
});

describe("the published tracks", () => {
  const real = new PathBuilder(REAL_TRACKS, REAL_OUTLINE);
  const paths = new Map(REAL_WINDOW.schedule.trips.map((one) => [one.id, real.build(one)]));

  it("cross the edge of the model cleanly, so a train there cannot flicker", () => {
    for (const path of paths.values()) {
      expect(path.inside.length).toBeLessThanOrEqual(2);
      for (const [from, to] of path.inside) expect(to - from).toBeGreaterThan(1000);
      for (let i = 1; i < path.inside.length; i++) expect(path.inside[i][0] - path.inside[i - 1][1]).toBeGreaterThan(1000);
    }
  });

  it("place more than 99 % of half an hour of real positions, and the rest are rejected", () => {
    let placed = 0;
    let rejected = 0;
    for (const { vehicles } of REAL_WINDOW.snapshots) {
      for (const one of vehicles) {
        const path = paths.get(one.tripId);
        if (!path || !one.position) continue;
        const placement = placeVehicle(path, one);
        if (!placement.ok) {
          rejected++;
          continue;
        }
        if (!placement.covered) continue;
        placed++;
        // Renfe's shapes run up to ~380 m from the real tracks (C5 south of Atocha).
        const point = trackPoint(path, placement.m)!;
        const off = project({ coords: [[point.lon, point.lat], [point.lon, point.lat + 1e-7]], m: [0, 1] }, [one.position.lon, one.position.lat], [0, 1]).offM;
        expect(off).toBeLessThan(600);
      }
    }
    expect(rejected).toBeGreaterThan(0);
    expect(rejected / (placed + rejected)).toBeLessThan(0.01);
  });

  it("agree with the outline about what is inside", () => {
    for (const path of paths.values()) {
      for (let m = 0; m < path.stopM[path.stopM.length - 1]; m += 700) {
        const { lon, lat } = trackPoint(path, m)!;
        if (path.inside.some(([a, b]) => Math.abs(a - m) < 2 || Math.abs(b - m) < 2)) continue;
        expect(isInModel(path, m)).toBe(isInside([lon, lat], REAL_OUTLINE));
      }
    }
  });

  it("place the trips that run beyond the shape of their line, by another line's route", () => {
    // C1 from Atocha, C4 to Tres Cantos and C7 to Príncipe Pío (timetables of December 2026).
    const atocha = real.build(trip("1", "C1", [["18000", 0], ["18001", 180], ["18002", 420], ["17000", 780], ["98003", 1020]]));
    expect(atocha.legs.every((leg) => leg.route)).toBe(true);
    expect(atocha.legs[3].route!.line).toBe("C1");
    expect(atocha.inside).toHaveLength(1);
    const tresCantos = real.build(trip("1", "C4", [["60100", 0], ["18000", 540], ["18101", 720], ["18002", 1020], ["17000", 1380], ["17001", 1680]]));
    expect(tresCantos.legs.map((leg) => leg.route!.line)).toEqual(["C4", "C4", "C4", "C4", "C4a"]);
    const principePio = real.build(trip("1", "C7", [["18000", 0], ["18003", 180], ["18004", 300], ["18005", 480], ["10000", 660]]));
    expect(principePio.legs.every((leg) => leg.route)).toBe(true);
  });

  it("join two routes at the same station without a visible jump", () => {
    const path = real.build(trip("1", "C1", [["18002", 0], ["17000", 360], ["98003", 600]]));
    const before = trackPoint(path, path.stopM[1] - 0.01)!;
    const after = trackPoint(path, path.stopM[1] + 0.01)!;
    const metres = Math.hypot((before.lon - after.lon) * 84_770, (before.lat - after.lat) * 111_320);
    expect(metres).toBeLessThan(100);
  });
});

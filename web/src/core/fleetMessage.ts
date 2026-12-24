/**
 * The trains on their way from the Web Worker to the page. The page draws
 * them many times a second, so it needs the whole motion of each one, but the
 * path of a trip never changes: it travels only once, and refers to the
 * tracks (sent at the start) instead of carrying them.
 */
import type { Leg, Route, Tracks } from "./placement.js";
import type { Fleet, Train, TripInfo } from "./tracking.js";

type PackedLeg = Omit<Leg, "route"> & { route: string | null };
type PackedInfo = { baseUtc: number; path: Omit<TripInfo["path"], "legs"> & { legs: PackedLeg[] } };

export interface FleetMessage extends Omit<Fleet, "trains"> {
  trains: Omit<Train, "info">[];
  /** Trips not sent before. */
  trips: [id: string, info: PackedInfo][];
}

export class FleetSender {
  private readonly sent = new Set<TripInfo>();
  private readonly names: Map<Route, string>;

  constructor(tracks: Tracks) {
    this.names = new Map(Object.entries(tracks.routes).map(([name, route]) => [route, name]));
  }

  pack(fleet: Fleet): FleetMessage {
    const trips: FleetMessage["trips"] = [];
    const trains = [...fleet.trains.values()].map(({ info, ...train }) => {
      if (!this.sent.has(info)) {
        this.sent.add(info);
        const legs = info.path.legs.map((leg) => ({ ...leg, route: leg.route && this.names.get(leg.route)! }));
        trips.push([train.id, { baseUtc: info.baseUtc, path: { ...info.path, legs } }]);
      }
      return train;
    });
    return { ts: fleet.ts, gap: fleet.gap, lost: fleet.lost, trains, trips };
  }
}

export class FleetReceiver {
  private readonly trips = new Map<string, TripInfo>();

  constructor(private readonly tracks: Tracks) {}

  unpack({ trains, trips, ...fleet }: FleetMessage): Fleet {
    for (const [id, { baseUtc, path }] of trips) {
      const legs = path.legs.map((leg) => ({ ...leg, route: leg.route === null ? null : this.tracks.routes[leg.route] }));
      this.trips.set(id, { baseUtc, path: { ...path, legs } });
    }
    return { ...fleet, trains: new Map(trains.map((train) => [train.id, { ...train, info: this.trips.get(train.id)! }])) };
  }
}

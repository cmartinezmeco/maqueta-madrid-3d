/**
 * The Madrid Cercanías trains of a decoded vehicle positions feed. Works on
 * the plain fields of the decoded message, so it does not depend on the
 * decoder. Renfe pads some identifiers with spaces.
 */

const MADRID_PREFIX = "10";

export type VehicleStatus = "INCOMING_AT" | "STOPPED_AT" | "IN_TRANSIT_TO";

export interface Vehicle {
  tripId: string;
  /** Null when Renfe sends the train without coordinates. */
  position: { lon: number; lat: number } | null;
  /**
   * What Renfe means by each status, checked on the capture of 09/11/2026:
   * INCOMING_AT and STOPPED_AT carry the coordinates of the station itself, and
   * IN_TRANSIT_TO names the station the train has already left, not the next one.
   */
  status: VehicleStatus;
  stopId: string | null;
}

/** The fields read from each entity of the feed, as the decoder gives them. */
export interface PositionEntity {
  vehicle?: {
    trip?: { tripId?: string | null; routeId?: string | null } | null;
    position?: { latitude: number; longitude: number } | null;
    currentStatus?: number | null;
    stopId?: string | null;
  } | null;
}

/** GTFS-RT VehicleStopStatus values; a missing status means IN_TRANSIT_TO. */
const STATUS: Record<number, VehicleStatus> = { 0: "INCOMING_AT", 1: "STOPPED_AT", 2: "IN_TRANSIT_TO" };

export function isMadrid(id: string | null | undefined): boolean {
  return !!id && id.trim().startsWith(MADRID_PREFIX);
}

export function madridVehicles(entities: PositionEntity[]): Vehicle[] {
  const vehicles: Vehicle[] = [];
  for (const { vehicle } of entities) {
    const tripId = vehicle?.trip?.tripId?.trim();
    if (!vehicle || !tripId) continue; // without a trip it cannot be placed (RF-19)
    if (!isMadrid(tripId) && !isMadrid(vehicle.trip?.routeId)) continue;
    const { position } = vehicle;
    const usable =
      !!position &&
      Number.isFinite(position.latitude) &&
      Number.isFinite(position.longitude) &&
      !(position.latitude === 0 && position.longitude === 0);
    vehicles.push({
      tripId,
      position: usable ? { lon: position.longitude, lat: position.latitude } : null,
      status: STATUS[vehicle.currentStatus ?? 2] ?? "IN_TRANSIT_TO",
      stopId: vehicle.stopId?.trim() || null,
    });
  }
  return vehicles;
}

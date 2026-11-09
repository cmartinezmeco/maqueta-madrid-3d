"""Decoding of Renfe GTFS-RT snapshots into plain rows, and the Madrid subset."""

from __future__ import annotations

import re

import numpy as np
from google.transit import gtfs_realtime_pb2 as rt

MADRID_PREFIX = "10"
_LINE_SUFFIX = re.compile(r"(C\d+[a-z]?)$")


def decode(data: bytes) -> rt.FeedMessage:
    message = rt.FeedMessage()
    message.ParseFromString(data)
    return message


def is_madrid(identifier: str | None) -> bool:
    """True for trip_id / route_id values of the Madrid Cercanías area."""
    return bool(identifier) and identifier.strip().startswith(MADRID_PREFIX)


def line_of(trip_id: str) -> str | None:
    match = _LINE_SUFFIX.search(trip_id.strip())
    return match.group(1) if match else None


def _entity_is_madrid(entity: rt.FeedEntity) -> bool:
    if entity.HasField("vehicle"):
        return is_madrid(entity.vehicle.trip.trip_id)
    if entity.HasField("trip_update"):
        return is_madrid(entity.trip_update.trip.trip_id)
    if entity.HasField("alert"):
        return any(
            is_madrid(informed.route_id) or is_madrid(informed.trip.trip_id)
            for informed in entity.alert.informed_entity
        )
    return False


def madrid_bytes(message: rt.FeedMessage) -> int:
    """Size of the same feed keeping only the Madrid entities (header included)."""
    subset = rt.FeedMessage()
    subset.header.CopyFrom(message.header)
    for entity in message.entity:
        if _entity_is_madrid(entity):
            subset.entity.add().CopyFrom(entity)
    return subset.ByteSize()


def position_rows(message: rt.FeedMessage) -> list[dict]:
    """One row per vehicle entity, with missing values as None (never 0)."""
    header_ts = message.header.timestamp or None
    rows = []
    for entity in message.entity:
        if not entity.HasField("vehicle"):
            continue
        vehicle = entity.vehicle
        trip_id = vehicle.trip.trip_id.strip()
        has_position = vehicle.HasField("position")
        status = (
            rt.VehiclePosition.VehicleStopStatus.Name(vehicle.current_status)
            if vehicle.HasField("current_status")
            else None
        )
        rows.append(
            {
                "header_ts": header_ts,
                "entity_id": entity.id.strip(),
                "vehicle_id": vehicle.vehicle.id.strip() or None,
                "label": vehicle.vehicle.label.strip() or None,
                "trip_id": trip_id or None,
                "line": line_of(trip_id),
                "madrid": is_madrid(trip_id),
                "lat": vehicle.position.latitude if has_position else None,
                "lon": vehicle.position.longitude if has_position else None,
                "vehicle_ts": vehicle.timestamp or None,
                "status": status,
                "stop_id": vehicle.stop_id.strip() or None,
            }
        )
    return rows


def size_stats(values: list[int]) -> dict:
    if not values:
        return {"min": None, "median": None, "p95": None, "max": None}
    array = np.asarray(values)
    return {
        "min": int(array.min()),
        "median": float(np.median(array)),
        "p95": float(np.percentile(array, 95)),
        "max": int(array.max()),
    }

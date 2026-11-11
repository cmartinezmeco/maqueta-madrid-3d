"""Schedule part of the daily health check (RNF-12).

The published schedule must have today's service day. If it has run out, the
site keeps using the last one and the Madrid trains in the feed that are not
in it are counted in the report, so Carlos hears about it.
"""

from __future__ import annotations

import json
import struct
from datetime import date

MADRID_PREFIX = "10"
FEEDS = ("positions", "trips", "alerts")


def positions_from_snapshot(data: bytes) -> bytes | None:
    """The positions feed out of an /api/snapshot answer (see workers/web/src/snapshotFormat.ts)."""
    (header_length,) = struct.unpack(">I", data[:4])
    header = json.loads(data[4 : 4 + header_length])
    offset = 4 + header_length
    for feed in FEEDS:
        meta = header["feeds"][feed]
        if meta is None:
            continue
        if feed == "positions":
            return data[offset : offset + meta["size"]]
        offset += meta["size"]
    return None


def madrid_trip_ids(feed: bytes) -> list[str]:
    """Trip ids of the Madrid trains in a GTFS-RT vehicle positions feed.

    Reads only FeedMessage.entity (2) → vehicle (4) → trip (1) → trip_id (1),
    so the check needs nothing beyond the standard library.
    """
    ids = []
    for number, entity in _fields(feed):
        if number != 2:
            continue
        for vehicle in _sub(entity, 4):
            for trip in _sub(vehicle, 1):
                for raw in _sub(trip, 1):
                    trip_id = raw.decode("utf-8", "replace").strip()
                    if trip_id.startswith(MADRID_PREFIX):
                        ids.append(trip_id)
    return ids


def schedule_problems(index: dict | None, today: date) -> list[str]:
    if index is None:
        return ["Schedule: index.json could not be read."]
    dates = [day["date"] for day in index.get("days", [])]
    if today.isoformat() not in dates:
        last = max(dates) if dates else "none"
        return [f"Schedule: no service day for {today.isoformat()} (last day: {last}); the site uses the old one."]
    return []


def unmatched(trip_ids: list[str], scheduled: set[str]) -> list[str]:
    return [trip_id for trip_id in trip_ids if trip_id not in scheduled]


def _sub(message: bytes, wanted: int) -> list[bytes]:
    return [payload for number, payload in _fields(message) if number == wanted]


def _fields(data: bytes):
    """Length-delimited fields of a protobuf message; other wire types are skipped."""
    pos = 0
    while pos < len(data):
        key, pos = _varint(data, pos)
        number, wire = key >> 3, key & 7
        if wire == 0:
            _, pos = _varint(data, pos)
        elif wire == 1:
            pos += 8
        elif wire == 5:
            pos += 4
        elif wire == 2:
            length, pos = _varint(data, pos)
            yield number, data[pos : pos + length]
            pos += length
        else:
            raise ValueError(f"unsupported wire type {wire}")


def _varint(data: bytes, pos: int) -> tuple[int, int]:
    value = shift = 0
    while True:
        byte = data[pos]
        pos += 1
        value |= (byte & 0x7F) << shift
        if byte < 0x80:
            return value, pos
        shift += 7

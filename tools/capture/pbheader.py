"""Minimal protobuf reader that extracts only FeedMessage.header.timestamp.

GTFS-Realtime layout used here:
    FeedMessage.header    = field 1 (length-delimited)
    FeedHeader.timestamp  = field 3 (varint, seconds since epoch, UTC)

Everything else is skipped. Any malformed input returns None instead of raising,
because the capture must keep running whatever the server sends back.
"""

from __future__ import annotations

VARINT, FIXED64, LENGTH_DELIMITED, FIXED32 = 0, 1, 2, 5


class _Malformed(Exception):
    pass


def _read_varint(data: bytes, pos: int) -> tuple[int, int]:
    value = 0
    for shift in range(0, 70, 7):
        if pos >= len(data):
            raise _Malformed("truncated varint")
        byte = data[pos]
        pos += 1
        value |= (byte & 0x7F) << shift
        if not byte & 0x80:
            return value, pos
    raise _Malformed("varint too long")


def _fields(data: bytes):
    """Yield (field_number, wire_type, value) for each top-level field."""
    pos = 0
    while pos < len(data):
        key, pos = _read_varint(data, pos)
        number, wire_type = key >> 3, key & 0x07
        if number == 0:
            raise _Malformed("field number 0")
        if wire_type == VARINT:
            value, pos = _read_varint(data, pos)
        elif wire_type == FIXED64:
            value, pos = data[pos : pos + 8], pos + 8
        elif wire_type == FIXED32:
            value, pos = data[pos : pos + 4], pos + 4
        elif wire_type == LENGTH_DELIMITED:
            length, pos = _read_varint(data, pos)
            value, pos = data[pos : pos + length], pos + length
        else:
            raise _Malformed(f"unsupported wire type {wire_type}")
        if pos > len(data):
            raise _Malformed("field runs past end of message")
        yield number, wire_type, value


def read_header_timestamp(data: bytes) -> int | None:
    """Return header.timestamp of a GTFS-RT FeedMessage, or None if unavailable."""
    try:
        for number, wire_type, value in _fields(data):
            if number == 1 and wire_type == LENGTH_DELIMITED:
                for h_number, h_wire_type, h_value in _fields(value):
                    if h_number == 3 and h_wire_type == VARINT:
                        return h_value
                return None
    except _Malformed:
        return None
    return None

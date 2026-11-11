import json
import struct
from datetime import date
from pathlib import Path

import pytest

from schedule_check import madrid_trip_ids, positions_from_snapshot, schedule_problems, unmatched

FIXTURE = Path(__file__).resolve().parents[3] / "test" / "fixtures" / "renfe" / "vehicle_positions-20261109T081808Z.pb"


def snapshot(positions: bytes | None, trips: bytes | None = b"", alerts: bytes | None = b"") -> bytes:
    """The /api/snapshot layout: 4-byte header length, JSON header, then the bodies."""
    feeds = {"positions": positions, "trips": trips, "alerts": alerts}
    header = {
        "v": 1,
        "serverTimeMs": 0,
        "feeds": {name: None if body is None else {"sourceTs": 1, "fetchedAtMs": 1, "size": len(body)} for name, body in feeds.items()},
    }
    raw = json.dumps(header).encode()
    return struct.pack(">I", len(raw)) + raw + b"".join(body for body in feeds.values() if body is not None)


def varint(n: int) -> bytes:
    out = bytearray()
    while True:
        byte = n & 0x7F
        n >>= 7
        out.append(byte | (0x80 if n else 0))
        if not n:
            return bytes(out)


def field(number: int, payload: bytes) -> bytes:
    return varint(number << 3 | 2) + varint(len(payload)) + payload


def vehicle_feed(*trip_ids: str) -> bytes:
    header = field(1, field(1, b"2.0"))
    entities = b"".join(
        field(2, field(1, f"e{i}".encode()) + field(4, field(1, field(1, trip_id.encode()))))
        for i, trip_id in enumerate(trip_ids)
    )
    return header + entities


class TestSnapshot:
    def test_extracts_the_positions_feed(self):
        body = vehicle_feed("1015J00001C1")
        assert positions_from_snapshot(snapshot(body, b"xx", b"yyy")) == body

    def test_positions_missing(self):
        assert positions_from_snapshot(snapshot(None)) is None

    def test_reads_madrid_trip_ids_with_padding_trimmed(self):
        feed = vehicle_feed("1015J00001C1  ", "2015J00009C1", "1015J00002C3")
        assert madrid_trip_ids(feed) == ["1015J00001C1", "1015J00002C3"]

    @pytest.mark.skipif(not FIXTURE.exists(), reason="fixture missing")
    def test_reads_the_real_feed(self):
        ids = madrid_trip_ids(FIXTURE.read_bytes())
        assert len(ids) == 77
        assert all(trip_id.startswith("1012L") for trip_id in ids)


class TestScheduleProblems:
    def index(self, *dates: str) -> dict:
        return {"v": 1, "days": [{"date": d} for d in dates]}

    def test_today_present_is_fine(self):
        assert schedule_problems(self.index("2026-11-11", "2026-11-12"), date(2026, 11, 12)) == []

    def test_missing_today_means_the_schedule_ran_out(self):
        problems = schedule_problems(self.index("2026-11-10", "2026-11-11"), date(2026, 11, 12))
        assert len(problems) == 1
        assert "2026-11-12" in problems[0]

    def test_unreadable_index(self):
        assert schedule_problems(None, date(2026, 11, 12)) == ["Schedule: index.json could not be read."]

    def test_unmatched_lists_trains_missing_from_the_schedule(self):
        assert unmatched(["a", "b", "c"], {"a", "c"}) == ["b"]

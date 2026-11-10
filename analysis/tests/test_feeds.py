from pathlib import Path

from google.transit import gtfs_realtime_pb2 as rt

from analysis.feeds import (
    decode,
    is_madrid,
    madrid_bytes,
    position_rows,
    size_stats,
)

FIXTURES = Path(__file__).resolve().parents[2] / "test" / "fixtures" / "renfe"
POSITIONS = FIXTURES / "vehicle_positions-20261109T081808Z.pb"
TRIPS = FIXTURES / "trip_updates-20261109T082642Z.pb"
ALERTS = FIXTURES / "alerts-20261109T082627Z.pb"
# 03:39 Madrid time on a strike day; outside service hours the feed is just a header either way.
NIGHT = FIXTURES / "vehicle_positions-20261110T023939Z.pb"


def test_is_madrid_uses_area_prefix_and_ignores_padding():
    assert is_madrid("1012L27429C4b")
    assert is_madrid("  10T0001C1  ")
    assert not is_madrid("3012L23521C1")
    assert not is_madrid("")
    assert not is_madrid(None)


def test_position_rows_from_real_snapshot():
    rows = position_rows(decode(POSITIONS.read_bytes()))
    assert len(rows) == 392
    madrid = [r for r in rows if r["madrid"]]
    assert len(madrid) == 77

    first = next(r for r in rows if r["vehicle_id"] == "27429")
    assert first == {
        "header_ts": 1794212283,
        "entity_id": "VP_C4b-27429",
        "vehicle_id": "27429",
        "label": "C4b-27429-PLATF.(2)",
        "trip_id": "1012L27429C4b",
        "line": "C4b",
        "madrid": True,
        "lat": first["lat"],
        "lon": first["lon"],
        "vehicle_ts": 1794212282,
        "status": "INCOMING_AT",
        "stop_id": "60100",
    }
    assert abs(first["lat"] - 40.3526764) < 1e-6
    assert abs(first["lon"] + 3.68407297) < 1e-6


def test_entity_without_position_keeps_row_with_empty_coordinates():
    rows = position_rows(decode(POSITIONS.read_bytes()))
    no_position = [r for r in rows if r["lat"] is None]
    assert len(no_position) == 2
    assert all(r["lon"] is None for r in no_position)


def test_empty_feed():
    message = rt.FeedMessage()
    message.header.gtfs_realtime_version = "2.0"
    message.header.timestamp = 1794212283
    assert position_rows(message) == []
    assert madrid_bytes(message) == message.ByteSize()


def test_missing_vehicle_timestamp_is_none_not_zero():
    message = rt.FeedMessage()
    message.header.timestamp = 100
    entity = message.entity.add(id="VP_C1-1")
    entity.vehicle.trip.trip_id = "1012L00001C1"
    entity.vehicle.vehicle.id = "1"
    [row] = position_rows(message)
    assert row["vehicle_ts"] is None
    assert row["line"] == "C1"


def test_madrid_bytes_is_smaller_than_full_feed_for_every_kind():
    for path in (POSITIONS, TRIPS, ALERTS):
        message = decode(path.read_bytes())
        part = madrid_bytes(message)
        assert 0 < part < message.ByteSize()


def test_madrid_bytes_counts_alerts_by_informed_entity():
    message = rt.FeedMessage()
    message.header.gtfs_realtime_version = "2.0"
    message.header.timestamp = 100
    madrid = message.entity.add(id="A1")
    madrid.alert.informed_entity.add(route_id="10T0001C1")
    other = message.entity.add(id="A2")
    other.alert.informed_entity.add(route_id="40T0013C6")

    only_madrid = rt.FeedMessage()
    only_madrid.header.CopyFrom(message.header)
    only_madrid.entity.add().CopyFrom(madrid)
    assert madrid_bytes(message) == only_madrid.ByteSize()


def test_size_stats():
    stats = size_stats([10, 20, 30, 40, 1000])
    assert stats["min"] == 10
    assert stats["median"] == 30
    assert stats["max"] == 1000
    assert 40 < stats["p95"] <= 1000
    assert size_stats([]) == {"min": None, "median": None, "p95": None, "max": None}


def test_night_snapshot_is_a_header_without_trains():
    message = decode(NIGHT.read_bytes())
    assert message.header.timestamp > 0
    assert len(message.entity) == 0
    assert position_rows(message) == []
    assert madrid_bytes(message) == len(NIGHT.read_bytes())  # header only

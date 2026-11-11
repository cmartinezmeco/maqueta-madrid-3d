import json
import zipfile
from datetime import date, datetime, timezone
from pathlib import Path

import pytest

from build import (
    GtfsError,
    build_schedule,
    day_base_utc,
    index_entry,
    keep_published_days,
    load_gtfs,
    parse_time,
    write_schedule,
)

REAL_ZIP = Path(__file__).resolve().parents[3] / "data" / "gtfs" / "download" / "fomento_transit.zip"


def pad(rows: list[list[str]], width: int = 12) -> str:
    """CSV with the trailing padding Renfe adds to every field, header included."""
    return "\n".join(",".join(cell.ljust(width) for cell in row) for row in rows) + "\n"


def gtfs_files(**overrides: list[list[str]]) -> dict[str, str]:
    tables = {
        "routes": [
            ["route_id", "route_short_name", "route_long_name", "route_type", "route_color", "route_text_color"],
            ["10T0001C1", "C1", "Principe Pio-Aeropuerto T4", "2", "75B6E0", "FFFFFF"],
            ["10T0002C3", "C3", "Aranjuez-Chamartin", "2", "9B4A97", "FFFFFF"],
            ["20T0001C1", "C1", "Not Madrid", "2", "000000", "FFFFFF"],
            ["10B0001X", "X", "Madrid bus", "3", "000000", "FFFFFF"],
        ],
        "calendar": [
            ["service_id", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "start_date", "end_date"],
            ["1015J", "0", "0", "0", "1", "0", "0", "0", "20261112", "20261112"],
            ["1016V", "0", "0", "0", "0", "1", "0", "0", "20261113", "20261113"],
            ["2015J", "0", "0", "0", "1", "0", "0", "0", "20261112", "20261112"],
        ],
        "trips": [
            ["route_id", "service_id", "trip_id", "trip_headsign", "wheelchair_accessible", "block_id", "shape_id"],
            ["10T0001C1", "1015J", "1015J00001C1", "", "1", "1015J00001", "10_C1"],
            ["10T0002C3", "1015J", "1015J00002C3", "", "1", "1015J00002", "10_C3_INV"],
            ["10T0001C1", "1016V", "1016V00003C1", "", "1", "1016V00003", "10_C1"],
            ["10T0002C3", "1016V", "1016V00004C3", "", "1", "1016V00004", "10_C3"],
            ["20T0001C1", "2015J", "2015J00009C1", "", "1", "2015J00009", "20_C1"],
            ["10B0001X", "1015J", "1015J00010X", "", "1", "1015J00010", ""],
        ],
        "stop_times": [
            ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"],
            # stop_sequence is zero-padded text and the rows are not in order
            ["1015J00001C1", "05:40:00", "05:41:00", "18000", "002"],
            ["1015J00001C1", "05:32:00", "05:32:00", "17000", "001"],
            ["1015J00001C1", "05:50:00", "05:50:00", "10000", "010"],
            ["1015J00002C3", "23:58:00", "23:59:00", "18000", "001"],
            ["1015J00002C3", "24:53:00", "24:53:00", "35001", "002"],
            ["1016V00003C1", "06:00:00", "06:00:00", "17000", "001"],
            ["1016V00003C1", "06:20:00", "06:20:00", "10000", "002"],
            ["1016V00004C3", "00:04:00", "00:04:00", "35001", "001"],
            ["1016V00004C3", "01:00:00", "01:00:00", "18000", "002"],
            ["2015J00009C1", "07:00:00", "07:00:00", "99999", "001"],
            ["2015J00009C1", "07:10:00", "07:10:00", "99998", "002"],
            ["1015J00010X", "07:00:00", "07:00:00", "17000", "001"],
            ["1015J00010X", "07:10:00", "07:10:00", "18000", "002"],
        ],
        "stops": [
            ["stop_id", "stop_name", "stop_lat", "stop_lon", "wheelchair_boarding"],
            ["17000", "Madrid-Chamartin", "40.4720", "-3.6826", "1"],
            ["18000", "Madrid-Atocha Cercanias", "40.4066", "-3.6893", "1"],
            ["10000", "Principe Pio", "40.4214", "-3.7206", "1"],
            ["35001", "Aranjuez", "40.0361", "-3.6070", "1"],
            ["99999", "Elsewhere", "41.0", "-1.0", "1"],
            ["99998", "Elsewhere 2", "41.1", "-1.1", "1"],
        ],
    }
    tables.update(overrides)
    return {f"{name}.txt": pad(rows) for name, rows in tables.items()}


def make_zip(path: Path, files: dict[str, str]) -> Path:
    with zipfile.ZipFile(path, "w") as archive:
        for name, text in files.items():
            archive.writestr(name, text)
    return path


@pytest.fixture
def schedule(tmp_path):
    return build_schedule(load_gtfs(make_zip(tmp_path / "gtfs.zip", gtfs_files())))


def utc(*args) -> int:
    return int(datetime(*args, tzinfo=timezone.utc).timestamp())


class TestTimes:
    def test_parse_time_accepts_hours_past_midnight(self):
        assert parse_time("05:32:00") == 5 * 3600 + 32 * 60
        assert parse_time(" 24:53:00 ") == 24 * 3600 + 53 * 60

    @pytest.mark.parametrize("bad", ["", "5:32", "05:61:00", "aa:bb:cc"])
    def test_parse_time_rejects_garbage(self, bad):
        with pytest.raises(GtfsError):
            parse_time(bad)

    def test_day_base_is_local_midnight_on_a_normal_day(self):
        assert day_base_utc(date(2026, 11, 12)) == utc(2026, 11, 11, 23, 0)

    def test_day_base_is_noon_minus_12_h_when_clocks_go_back(self):
        # 25/10/2026: noon is CET (UTC+1), so the base is 23:00 UTC the day before.
        base = day_base_utc(date(2026, 10, 25))
        assert base == utc(2026, 10, 24, 23, 0)
        assert base + parse_time("08:00:00") == utc(2026, 10, 25, 7, 0)  # 08:00 in Madrid

    def test_day_base_is_noon_minus_12_h_when_clocks_go_forward(self):
        # 28/03/2027: noon is CEST (UTC+2).
        base = day_base_utc(date(2027, 3, 28))
        assert base == utc(2027, 3, 27, 22, 0)
        assert base + parse_time("08:00:00") == utc(2027, 3, 28, 6, 0)


class TestBuild:
    def test_keeps_only_madrid_rail_trips_one_file_per_service_day(self, schedule):
        assert sorted(schedule.days) == ["2026-11-12", "2026-11-13"]
        ids = [trip["id"] for trip in schedule.days["2026-11-12"]["trips"]]
        assert ids == ["1015J00001C1", "1015J00002C3"]

    def test_trip_has_line_shape_destination_and_ordered_stops(self, schedule):
        trip = schedule.days["2026-11-12"]["trips"][0]
        assert trip == {
            "id": "1015J00001C1",
            "line": "C1",
            "shape": "10_C1",
            "to": "10000",
            "stops": [
                ["17000", 19920, 19920],
                ["18000", 20400, 20460],
                ["10000", 21000, 21000],
            ],
        }

    def test_trips_past_midnight_stay_in_their_service_day(self, schedule):
        trip = schedule.days["2026-11-12"]["trips"][1]
        assert trip["stops"][-1] == ["35001", 89580, 89580]

    def test_day_file_carries_its_utc_base(self, schedule):
        day = schedule.days["2026-11-12"]
        assert day["date"] == "2026-11-12"
        assert day["baseUtc"] == utc(2026, 11, 11, 23, 0)
        assert day["services"] == ["1015J"]

    def test_index_gives_first_train_and_last_arrival_of_each_day(self, schedule):
        first = index_entry(schedule.days["2026-11-12"])
        base = utc(2026, 11, 11, 23, 0)
        assert first == {
            "date": "2026-11-12",
            "services": ["1015J"],
            "trips": 2,
            "firstDeparture": base + parse_time("05:32:00"),
            "firstStop": "17000",
            "lastArrival": base + parse_time("24:53:00"),
            "periods": [
                [base + parse_time("05:32:00"), base + parse_time("05:50:00"), "17000"],
                [base + parse_time("23:59:00"), base + parse_time("24:53:00"), "18000"],
            ],
        }

    def test_night_trains_listed_on_the_next_day_make_their_own_period(self, schedule):
        # Renfe lists some trains after midnight on the next service day (00:04, not 24:04).
        # Between them and the first morning train there is no service.
        base = utc(2026, 11, 12, 23, 0)
        entry = index_entry(schedule.days["2026-11-13"])
        assert entry["firstDeparture"] == base + parse_time("00:04:00")
        assert entry["periods"] == [
            [base + parse_time("00:04:00"), base + parse_time("01:00:00"), "35001"],
            [base + parse_time("06:00:00"), base + parse_time("06:20:00"), "17000"],
        ]

    def test_overlapping_trips_share_a_period(self):
        day = {"date": "2026-11-12", "baseUtc": 0, "services": ["S"], "trips": [
            {"stops": [["A", 100, 100], ["B", 300, 300]]},
            {"stops": [["C", 200, 200], ["D", 500, 500]]},
            {"stops": [["E", 500, 500], ["F", 600, 600]]},
            {"stops": [["G", 900, 900], ["H", 950, 950]]},
        ]}
        assert index_entry(day)["periods"] == [[100, 600, "A"], [900, 950, "G"]]

    def test_stops_only_include_those_used_by_madrid_trips(self, schedule):
        assert schedule.stops == {
            "10000": {"name": "Principe Pio", "lat": 40.4214, "lon": -3.7206},
            "17000": {"name": "Madrid-Chamartin", "lat": 40.472, "lon": -3.6826},
            "18000": {"name": "Madrid-Atocha Cercanias", "lat": 40.4066, "lon": -3.6893},
            "35001": {"name": "Aranjuez", "lat": 40.0361, "lon": -3.607},
        }

    def test_reads_an_unpacked_folder_too(self, tmp_path):
        folder = tmp_path / "gtfs"
        folder.mkdir()
        for name, text in gtfs_files().items():
            (folder / name).write_text(text)
        assert sorted(build_schedule(load_gtfs(folder)).days) == ["2026-11-12", "2026-11-13"]


class TestBrokenGtfs:
    def test_missing_table(self, tmp_path):
        files = gtfs_files()
        del files["stop_times.txt"]
        with pytest.raises(GtfsError, match="stop_times"):
            load_gtfs(make_zip(tmp_path / "gtfs.zip", files))

    def test_not_a_zip(self, tmp_path):
        broken = tmp_path / "gtfs.zip"
        broken.write_text("<html>Service unavailable</html>")
        with pytest.raises(GtfsError):
            load_gtfs(broken)

    def test_no_madrid_trips(self, tmp_path):
        routes = [
            ["route_id", "route_short_name", "route_long_name", "route_type", "route_color", "route_text_color"],
            ["20T0001C1", "C1", "Not Madrid", "2", "000000", "FFFFFF"],
        ]
        with pytest.raises(GtfsError, match="Madrid"):
            build_schedule(load_gtfs(make_zip(tmp_path / "gtfs.zip", gtfs_files(routes=routes))))

    def test_unknown_stop(self, tmp_path):
        stops = [["stop_id", "stop_name", "stop_lat", "stop_lon", "wheelchair_boarding"], ["17000", "Madrid-Chamartin", "40.4720", "-3.6826", "1"]]
        with pytest.raises(GtfsError, match="stop"):
            build_schedule(load_gtfs(make_zip(tmp_path / "gtfs.zip", gtfs_files(stops=stops))))

    def test_times_going_backwards(self, tmp_path):
        files = gtfs_files()
        rows = [line.split(",") for line in files["stop_times.txt"].splitlines()]
        rows[1][1] = "05:20:00".ljust(12)  # second stop of trip 1 arrives before the first one
        rows[1][2] = "05:20:00".ljust(12)
        files["stop_times.txt"] = "\n".join(",".join(row) for row in rows) + "\n"
        with pytest.raises(GtfsError, match="1015J00001C1"):
            build_schedule(load_gtfs(make_zip(tmp_path / "gtfs.zip", files)))


class TestIncompleteTrips:
    """Renfe's GTFS has a few Madrid trips with no stop times or only one (0.5 % on 08/11/2026)."""

    def with_trip_stops(self, tmp_path, extra_trips: int, stops_each: int):
        files = gtfs_files()
        trips = [line.split(",") for line in files["trips.txt"].splitlines()]
        stop_times = [line.split(",") for line in files["stop_times.txt"].splitlines()]
        for i in range(extra_trips):
            trip_id = f"1015J9{i:04d}C8b"
            trips.append([c.ljust(12) for c in ["10T0001C1", "1015J", trip_id, "", "1", trip_id, "10_C1"]])
            for n in range(stops_each):
                stop_times.append([c.ljust(12) for c in [trip_id, "06:00:00", "06:00:00", "17000", f"{n + 1:03d}"]])
        files["trips.txt"] = "\n".join(",".join(row) for row in trips) + "\n"
        files["stop_times.txt"] = "\n".join(",".join(row) for row in stop_times) + "\n"
        return load_gtfs(make_zip(tmp_path / "gtfs.zip", files))

    def test_trips_with_fewer_than_two_stops_are_left_out_and_counted(self, tmp_path):
        # The tiny test GTFS has 3 Madrid trips, so allow a large share here.
        schedule = build_schedule(self.with_trip_stops(tmp_path, extra_trips=1, stops_each=1), max_incomplete_share=0.5)
        ids = [trip["id"] for trip in schedule.days["2026-11-12"]["trips"]]
        assert "1015J90000C8b" not in ids
        assert schedule.incomplete == ["1015J90000C8b"]

    def test_too_many_incomplete_trips_reject_the_whole_gtfs(self, tmp_path):
        with pytest.raises(GtfsError, match="incomplete"):
            build_schedule(self.with_trip_stops(tmp_path, extra_trips=3, stops_each=0))


class TestKeepPublishedDays:
    def published(self, day: str, trips: int) -> dict:
        return {"date": day, "baseUtc": 0, "trips": [{"id": f"old{i}"} for i in range(trips)]}

    def test_today_and_yesterday_stay_as_published_and_new_days_come_from_the_new_gtfs(self):
        new = {"2026-11-12": {"date": "2026-11-12", "trips": ["new"]}, "2026-11-13": {"date": "2026-11-13", "trips": ["new"]}}
        published = {
            "2026-11-10": self.published("2026-11-10", 1),
            "2026-11-11": self.published("2026-11-11", 2),
            "2026-11-12": self.published("2026-11-12", 3),
        }
        merged = keep_published_days(new, published, today=date(2026, 11, 12))
        assert sorted(merged) == ["2026-11-11", "2026-11-12", "2026-11-13"]
        assert merged["2026-11-11"] == published["2026-11-11"]
        assert merged["2026-11-12"] == published["2026-11-12"]
        assert merged["2026-11-13"] == new["2026-11-13"]

    def test_without_a_published_today_the_new_one_is_used(self):
        new = {"2026-11-12": {"date": "2026-11-12", "trips": ["new"]}}
        assert keep_published_days(new, {}, today=date(2026, 11, 12)) == new

    def test_new_days_before_yesterday_are_dropped(self):
        new = {"2026-11-08": {"date": "2026-11-08"}, "2026-11-12": {"date": "2026-11-12"}}
        assert sorted(keep_published_days(new, {}, today=date(2026, 11, 12))) == ["2026-11-12"]


class TestWrite:
    def test_writes_day_files_stops_and_index(self, schedule, tmp_path):
        out = tmp_path / "schedule"
        fingerprint = write_schedule(schedule, schedule.days, out, generated_at=utc(2026, 11, 12, 4, 0))
        assert sorted(p.name for p in out.iterdir()) == ["2026-11-12.json", "2026-11-13.json", "index.json", "stops.json"]
        index = json.loads((out / "index.json").read_text())
        assert index["v"] == 1
        assert index["fingerprint"] == fingerprint
        assert [day["date"] for day in index["days"]] == ["2026-11-12", "2026-11-13"]
        assert json.loads((out / "2026-11-12.json").read_text()) == schedule.days["2026-11-12"]
        assert json.loads((out / "stops.json").read_text()) == {"v": 1, "stops": schedule.stops}

    def test_fingerprint_depends_on_content_not_on_build_time(self, schedule, tmp_path):
        a = write_schedule(schedule, schedule.days, tmp_path / "a", generated_at=1)
        b = write_schedule(schedule, schedule.days, tmp_path / "b", generated_at=2)
        fewer = {k: v for k, v in schedule.days.items() if k != "2026-11-13"}
        c = write_schedule(schedule, fewer, tmp_path / "c", generated_at=1)
        assert a == b
        assert a != c

    def test_fingerprint_covers_the_index_too(self, schedule, tmp_path, monkeypatch):
        import build

        before = write_schedule(schedule, schedule.days, tmp_path / "a", generated_at=1)
        monkeypatch.setattr(build, "service_periods", lambda day: [])
        after = write_schedule(schedule, schedule.days, tmp_path / "b", generated_at=1)
        assert before != after

    def test_index_uses_the_kept_days(self, schedule, tmp_path):
        kept = dict(schedule.days)
        kept["2026-11-11"] = {"date": "2026-11-11", "baseUtc": utc(2026, 11, 10, 23, 0), "services": ["1014X"], "trips": [
            {"id": "1014X1C1", "line": "C1", "shape": "10_C1", "to": "10000", "stops": [["17000", 20000, 20000], ["10000", 21000, 21000]]}
        ]}
        write_schedule(schedule, kept, tmp_path / "out", generated_at=1)
        index = json.loads((tmp_path / "out" / "index.json").read_text())
        assert index["days"][0] == {
            "date": "2026-11-11",
            "services": ["1014X"],
            "trips": 1,
            "firstDeparture": utc(2026, 11, 10, 23, 0) + 20000,
            "firstStop": "17000",
            "lastArrival": utc(2026, 11, 10, 23, 0) + 21000,
            "periods": [[utc(2026, 11, 10, 23, 0) + 20000, utc(2026, 11, 10, 23, 0) + 21000, "17000"]],
        }


@pytest.mark.skipif(not REAL_ZIP.exists(), reason="real Renfe GTFS not downloaded")
class TestRealGtfs:
    def test_every_madrid_trip_of_every_service_day_is_kept(self):
        import polars as pl

        gtfs = load_gtfs(REAL_ZIP)
        schedule = build_schedule(gtfs)
        madrid_trips = gtfs["trips"].filter(pl.col("trip_id").str.starts_with("10")).join(
            gtfs["routes"].filter(pl.col("route_type") == "2").select("route_id"), on="route_id"
        )
        kept = sum(len(day["trips"]) for day in schedule.days.values())
        assert kept + len(schedule.incomplete) == madrid_trips.height
        assert len(schedule.incomplete) < 0.01 * madrid_trips.height
        assert len(schedule.days) >= 28
        for day in schedule.days.values():
            assert len(day["trips"]) > 500
            for trip in day["trips"]:
                assert len(trip["stops"]) >= 2
                assert trip["line"].startswith("C")

"""Turn Renfe's static GTFS into the compact Madrid schedule the site uses.

Output (one folder, served as static files by the web Worker):

- `<date>.json`, one per service day: the Madrid Cercanías trips of that day,
  each with its line, shape, destination stop and its stops as
  [stop_id, arrival, departure]. Times are seconds from the start of the
  service day (noon minus 12 h, as GTFS defines it), and the file carries that
  start in UTC (`baseUtc`), so the browser never deals with clock changes.
- `stops.json`: name and position of every stop used by those trips.
- `index.json`: the days available, the first train and last arrival of each
  one (for "no service" notices) and a fingerprint of the content.

A new schedule applies from the next service day (RNF-12): today and
yesterday are kept exactly as they were published, if they were.

Usage:
    python3 tools/schedule/build.py --out workers/web/dist/schedule \
        [--gtfs path/or/url/to/fomento_transit.zip] \
        [--published https://mapa.maquetamadrid3d.workers.dev/schedule]
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import re
import shutil
import sys
import time
import urllib.error
import urllib.request
import zipfile
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import polars as pl

GTFS_URL = "https://ssl.renfe.com/ftransit/Fichero_CER_FOMENTO/fomento_transit.zip"
USER_AGENT = "maqueta-madrid-3d-schedule/1.0"
TIMEOUT_S = 120
MADRID = ZoneInfo("Europe/Madrid")
MADRID_PREFIX = "10"  # first two digits of route_id and trip_id in the Madrid area
RAIL_ROUTE_TYPE = "2"
TABLES = ("routes", "calendar", "trips", "stop_times", "stops")
WEEKDAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
FORMAT_VERSION = 1
TIME = re.compile(r"(\d{1,3}):(\d{2}):(\d{2})")


class GtfsError(Exception):
    """The GTFS cannot be turned into a schedule; the published one stays."""


# ---------------------------------------------------------------- reading


def load_gtfs(source: Path) -> dict[str, pl.DataFrame]:
    """Read the tables we need from a GTFS zip or folder, as trimmed text."""
    try:
        if source.is_dir():
            raw = {name: _read_file(source / f"{name}.txt") for name in TABLES}
        else:
            with zipfile.ZipFile(source) as archive:
                names = set(archive.namelist())
                raw = {
                    name: archive.read(f"{name}.txt") if f"{name}.txt" in names else None for name in TABLES
                }
    except zipfile.BadZipFile as error:
        raise GtfsError(f"not a GTFS zip: {error}") from error
    missing = [name for name, data in raw.items() if data is None]
    if missing:
        raise GtfsError(f"missing tables: {', '.join(missing)}")
    return {name: _read_table(name, data) for name, data in raw.items()}


def _read_file(path: Path) -> bytes | None:
    return path.read_bytes() if path.exists() else None


def _read_table(name: str, data: bytes) -> pl.DataFrame:
    try:
        df = pl.read_csv(io.BytesIO(data), infer_schema=False)
    except Exception as error:  # polars raises several kinds of parse errors
        raise GtfsError(f"{name}.txt cannot be read: {error}") from error
    # Renfe pads every field with spaces, column names included.
    df = df.rename({column: column.strip() for column in df.columns})
    return df.with_columns(pl.all().str.strip_chars())


# ---------------------------------------------------------------- times


def parse_time(text: str) -> int:
    """GTFS time (may pass 24:00) to seconds from the start of the service day."""
    match = TIME.fullmatch(text.strip())
    if not match:
        raise GtfsError(f"bad time {text!r}")
    hours, minutes, seconds = (int(part) for part in match.groups())
    if minutes > 59 or seconds > 59:
        raise GtfsError(f"bad time {text!r}")
    return hours * 3600 + minutes * 60 + seconds


def day_base_utc(day: date) -> int:
    """Start of a service day in Unix seconds: noon in Madrid minus 12 h.

    On the days the clocks change this is not midnight, and GTFS times are
    measured from it, so adding them to this base gives the right instant.
    """
    noon = datetime(day.year, day.month, day.day, 12, tzinfo=MADRID)
    return int(noon.timestamp()) - 12 * 3600


# ---------------------------------------------------------------- building


# Renfe's GTFS has a few trips with no stop times or only one (0.5 % of the
# Madrid ones on 08/11/2026). They cannot be placed and are left out; many of
# them would mean a broken file.
MAX_INCOMPLETE_SHARE = 0.05


@dataclass
class Schedule:
    days: dict[str, dict]
    stops: dict[str, dict]
    # Madrid trips left out for having fewer than two stops.
    incomplete: list[str]


def build_schedule(gtfs: dict[str, pl.DataFrame], max_incomplete_share: float = MAX_INCOMPLETE_SHARE) -> Schedule:
    routes = gtfs["routes"].filter(
        pl.col("route_id").str.starts_with(MADRID_PREFIX) & (pl.col("route_type") == RAIL_ROUTE_TYPE)
    )
    trips = gtfs["trips"].join(routes.select("route_id", "route_short_name"), on="route_id")
    if trips.is_empty():
        raise GtfsError("no Madrid Cercanías trips in the GTFS")

    dates = _service_dates(gtfs["calendar"].filter(pl.col("service_id").is_in(trips["service_id"].unique().to_list())))
    stop_times = (
        gtfs["stop_times"]
        .join(trips.select("trip_id"), on="trip_id")
        .with_columns(pl.col("stop_sequence").cast(pl.Int64, strict=False).alias("seq"))
        .sort("trip_id", "seq")
    )
    if stop_times["seq"].null_count():
        raise GtfsError("stop_sequence that is not a number")

    stops_table = {row["stop_id"]: row for row in gtfs["stops"].iter_rows(named=True)}
    by_trip: dict[str, list[list]] = {}
    for row in stop_times.iter_rows(named=True):
        stop_id = row["stop_id"]
        if stop_id not in stops_table:
            raise GtfsError(f"trip {row['trip_id']} uses unknown stop {stop_id}")
        by_trip.setdefault(row["trip_id"], []).append(
            [stop_id, parse_time(row["arrival_time"]), parse_time(row["departure_time"])]
        )

    days: dict[str, dict] = {}
    used_stops: set[str] = set()
    incomplete: list[str] = []
    for trip in trips.sort("trip_id").iter_rows(named=True):
        stops = by_trip.get(trip["trip_id"], [])
        if len(stops) < 2:
            incomplete.append(trip["trip_id"])
            continue
        _check_trip(trip["trip_id"], stops)
        used_stops.update(stop[0] for stop in stops)
        entry = {
            "id": trip["trip_id"],
            "line": trip["route_short_name"],
            "shape": trip["shape_id"] or None,
            "to": stops[-1][0],
            "stops": stops,
        }
        for day in dates.get(trip["service_id"], []):
            key = day.isoformat()
            if key not in days:
                days[key] = {"date": key, "baseUtc": day_base_utc(day), "services": [], "trips": []}
            if trip["service_id"] not in days[key]["services"]:
                days[key]["services"].append(trip["service_id"])
            days[key]["trips"].append(entry)

    if len(incomplete) > max_incomplete_share * trips.height:
        raise GtfsError(f"{len(incomplete)} of {trips.height} Madrid trips are incomplete")
    if not days:
        raise GtfsError("no service days for the Madrid trips")
    for day in days.values():
        day["services"].sort()
    stops = {
        stop_id: {
            "name": stops_table[stop_id]["stop_name"],
            "lat": float(stops_table[stop_id]["stop_lat"]),
            "lon": float(stops_table[stop_id]["stop_lon"]),
        }
        for stop_id in sorted(used_stops)
    }
    return Schedule(days=dict(sorted(days.items())), stops=stops, incomplete=incomplete)


def _service_dates(calendar: pl.DataFrame) -> dict[str, list[date]]:
    """Every date each service runs, from calendar.txt (Renfe has no calendar_dates)."""
    result: dict[str, list[date]] = {}
    for row in calendar.iter_rows(named=True):
        try:
            start = datetime.strptime(row["start_date"], "%Y%m%d").date()
            end = datetime.strptime(row["end_date"], "%Y%m%d").date()
        except ValueError as error:
            raise GtfsError(f"bad dates for service {row['service_id']}") from error
        day = start
        while day <= end:
            if row[WEEKDAYS[day.weekday()]] == "1":
                result.setdefault(row["service_id"], []).append(day)
            day += timedelta(days=1)
    return result


def _check_trip(trip_id: str, stops: list[list]) -> None:
    previous = -1
    for _, arrival, departure in stops:
        if arrival < previous or departure < arrival:
            raise GtfsError(f"trip {trip_id} goes back in time")
        previous = departure


# ---------------------------------------------------------------- publishing


def keep_published_days(new: dict[str, dict], published: dict[str, dict], today: date) -> dict[str, dict]:
    """Days from yesterday on; yesterday and today as published, if they were."""
    yesterday = (today - timedelta(days=1)).isoformat()
    today_key = today.isoformat()
    merged: dict[str, dict] = {}
    for key in sorted(set(new) | set(published)):
        if key < yesterday:
            continue
        if key <= today_key and key in published:
            merged[key] = published[key]
        elif key in new:
            merged[key] = new[key]
    return merged


def index_entry(day: dict) -> dict:
    first = min(day["trips"], key=lambda trip: trip["stops"][0][2])
    last_arrival = max(trip["stops"][-1][1] for trip in day["trips"])
    return {
        "date": day["date"],
        "services": day["services"],
        "trips": len(day["trips"]),
        "firstDeparture": day["baseUtc"] + first["stops"][0][2],
        "firstStop": first["stops"][0][0],
        "lastArrival": day["baseUtc"] + last_arrival,
        "periods": service_periods(day),
    }


def service_periods(day: dict) -> list[list]:
    """When some train of the day is running: [start, end, first stop], merged.

    Renfe lists some trains after midnight on the next service day (00:04
    instead of 24:04), so a day can start with a short night period and then
    have no trains until the morning. "No service" means outside every period.
    """
    trips = sorted(
        ((trip["stops"][0][2], trip["stops"][-1][1], trip["stops"][0][0]) for trip in day["trips"]),
        key=lambda trip: trip[0],
    )
    periods: list[list] = []
    for start, end, stop in trips:
        if periods and start <= periods[-1][1]:
            periods[-1][1] = max(periods[-1][1], end)
        else:
            periods.append([start, end, stop])
    return [[day["baseUtc"] + start, day["baseUtc"] + end, stop] for start, end, stop in periods]


def _dump(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


def fingerprint(stops: dict, days: dict[str, dict], index_days: list[dict]) -> str:
    """Hash of everything published except the build time, so any change redeploys."""
    content = {"v": FORMAT_VERSION, "stops": stops, "days": days, "index": index_days}
    return hashlib.sha256(_dump(content).encode()).hexdigest()[:16]


def write_schedule(schedule: Schedule, days: dict[str, dict], out: Path, generated_at: int) -> str:
    """Write the folder from scratch and return its fingerprint."""
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    for key, day in days.items():
        (out / f"{key}.json").write_text(_dump(day))
    (out / "stops.json").write_text(_dump({"v": FORMAT_VERSION, "stops": schedule.stops}))
    index_days = [index_entry(day) for _, day in sorted(days.items())]
    print_ = fingerprint(schedule.stops, days, index_days)
    index = {"v": FORMAT_VERSION, "fingerprint": print_, "generatedAt": generated_at, "days": index_days}
    (out / "index.json").write_text(_dump(index))
    return print_


# ---------------------------------------------------------------- network


def _get(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=TIMEOUT_S) as response:
        return response.read()


def fetch_published(base_url: str, today: date) -> tuple[dict[str, dict], str | None]:
    """Yesterday's and today's published days, and the published fingerprint."""
    try:
        index = json.loads(_get(f"{base_url}/index.json"))
    except (urllib.error.HTTPError, urllib.error.URLError, json.JSONDecodeError):
        return {}, None  # nothing published yet
    wanted = {(today - timedelta(days=1)).isoformat(), today.isoformat()}
    days = {}
    for entry in index.get("days", []):
        if entry["date"] in wanted:
            days[entry["date"]] = json.loads(_get(f"{base_url}/{entry['date']}.json"))
    return days, index.get("fingerprint")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build the compact Madrid schedule.")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--gtfs", default=GTFS_URL, help="zip path, folder or URL (default: Renfe)")
    parser.add_argument("--published", help="base URL of the published schedule, to keep today and yesterday")
    args = parser.parse_args(argv)

    today = datetime.now(MADRID).date()
    try:
        if args.gtfs.startswith("https://"):
            tmp = args.out.parent / "fomento_transit.zip"
            tmp.parent.mkdir(parents=True, exist_ok=True)
            tmp.write_bytes(_get(args.gtfs))
            gtfs_path = tmp
        else:
            gtfs_path = Path(args.gtfs)
        schedule = build_schedule(load_gtfs(gtfs_path))
    except (GtfsError, urllib.error.URLError, OSError) as error:
        print(f"Schedule not built, the published one stays: {error}", file=sys.stderr)
        return 1
    finally:
        if args.gtfs.startswith("https://"):
            (args.out.parent / "fomento_transit.zip").unlink(missing_ok=True)

    published, published_print = fetch_published(args.published, today) if args.published else ({}, None)
    days = keep_published_days(schedule.days, published, today)
    if today.isoformat() not in days:
        print(f"Schedule has no service day for today ({today}).", file=sys.stderr)
        return 1
    print_ = write_schedule(schedule, days, args.out, generated_at=int(time.time()))
    changed = print_ != published_print
    print(
        f"Schedule {print_}: {len(days)} days from {min(days)} to {max(days)}; "
        f"{len(schedule.incomplete)} incomplete trips left out; changed: {str(changed).lower()}."
    )
    if "GITHUB_OUTPUT" in os.environ:
        with open(os.environ["GITHUB_OUTPUT"], "a") as output:
            output.write(f"changed={str(changed).lower()}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())

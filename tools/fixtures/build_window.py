"""Cut a stretch of the Renfe capture into one small test sample (spec 002, task 7).

The raw feeds cover the whole country (~60 KB per publication), too much to
keep half an hour of them in the repository. The sample keeps, for every
publication, what the train logic reads of each Madrid train, exactly as Renfe
sent it, and the schedule of the trips involved:

- `snapshots`: `ts` (feed timestamp), `vehicles` as
  [trip, lat, lon, status, stop] and `delays` as
  [trip, delay in seconds or null, relationship, [skipped stops]]. `delays` is
  null when the trip feed was not stored for that moment.
- `schedule`: the service day, in the format of tools/schedule, with only
  those trips.

Usage:
    python3 tools/fixtures/build_window.py --start 2026-11-09T14:19 --minutes 30 \
        --out test/fixtures/renfe/madrid-20261109T1419Z-30min.json
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT), str(ROOT / "tools" / "schedule")]

from google.transit import gtfs_realtime_pb2 as rt  # noqa: E402

from analysis.feeds import decode, is_madrid  # noqa: E402
from build import build_schedule, load_gtfs  # noqa: E402

STATUS = rt.VehiclePosition.VehicleStopStatus
SKIPPED = rt.TripUpdate.StopTimeUpdate.SKIPPED


def feeds_between(capture: Path, feed: str, start: datetime, end: datetime) -> dict[int, rt.FeedMessage]:
    """Stored messages of a feed downloaded in [start, end], by feed timestamp."""
    messages = {}
    for path in sorted(capture.glob(f"*/*/{feed}-*.pb")):
        at = datetime.strptime(path.stem.rsplit("-", 1)[1], "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)
        if start <= at <= end:
            message = decode(path.read_bytes())
            messages.setdefault(message.header.timestamp, message)
    return messages


def vehicle_rows(message: rt.FeedMessage) -> list[list]:
    rows = []
    for entity in message.entity:
        vehicle = entity.vehicle
        trip = vehicle.trip.trip_id.strip()
        if not is_madrid(trip):
            continue
        placed = vehicle.HasField("position")
        rows.append([
            trip,
            round(vehicle.position.latitude, 6) if placed else None,
            round(vehicle.position.longitude, 6) if placed else None,
            STATUS.Name(vehicle.current_status),
            vehicle.stop_id.strip(),
        ])
    return rows


def delay_rows(message: rt.FeedMessage) -> list[list]:
    rows = []
    for entity in message.entity:
        update = entity.trip_update
        trip = update.trip.trip_id.strip()
        if not is_madrid(trip):
            continue
        skipped = [s.stop_id.strip() for s in update.stop_time_update if s.schedule_relationship == SKIPPED]
        relationship = rt.TripDescriptor.ScheduleRelationship.Name(update.trip.schedule_relationship)
        rows.append([trip, update.delay if update.HasField("delay") else None, relationship, skipped])
    return rows


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Cut a stretch of the Renfe capture into a test sample.")
    parser.add_argument("--start", required=True, help="UTC, for example 2026-11-09T14:19")
    parser.add_argument("--minutes", type=int, default=30)
    parser.add_argument("--day", help="service day (default: the date of --start)")
    parser.add_argument("--capture", type=Path, default=ROOT / "data" / "capture")
    parser.add_argument("--gtfs", type=Path, default=ROOT / "data" / "gtfs" / "download" / "fomento_transit.zip")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args(argv)

    start = datetime.fromisoformat(args.start).replace(tzinfo=timezone.utc)
    end = start + timedelta(minutes=args.minutes)
    positions = feeds_between(args.capture, "vehicle_positions", start, end)
    updates = feeds_between(args.capture, "trip_updates", start, end)
    if not positions:
        print("No positions stored in that stretch.", file=sys.stderr)
        return 1

    snapshots = []
    for ts, message in sorted(positions.items()):
        near = min(updates, key=lambda other: abs(other - ts), default=None)
        delays = delay_rows(updates[near]) if near is not None and abs(near - ts) <= 15 else None
        snapshots.append({"ts": ts, "vehicles": vehicle_rows(message), "delays": delays})

    seen = {row[0] for snapshot in snapshots for row in snapshot["vehicles"]}
    for snapshot in snapshots:
        if snapshot["delays"] is not None:
            snapshot["delays"] = [row for row in snapshot["delays"] if row[0] in seen]
    day = build_schedule(load_gtfs(args.gtfs)).days[args.day or start.date().isoformat()]
    day = {**day, "trips": [trip for trip in day["trips"] if trip["id"] in seen]}

    lines = ",\n".join(json.dumps(s, separators=(",", ":")) for s in snapshots)
    schedule = json.dumps(day, separators=(",", ":"))
    source = json.dumps("Origen de los datos: Renfe Operadora", ensure_ascii=False)
    args.out.write_text(f'{{"source":{source},\n"schedule":{schedule},\n"snapshots":[\n{lines}\n]}}\n')
    print(f"{len(snapshots)} snapshots, {len(day['trips'])} trips, {args.out.stat().st_size // 1024} KB")
    return 0


if __name__ == "__main__":
    sys.exit(main())

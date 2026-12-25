"""The schedule of a recorded day, in the format of the site, for tools/replay/replay.sh.

Usage:
    python3 tools/replay/schedule.py --day 2026-11-09 --out data/replay/site/schedule
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "schedule"))

from build import build_schedule, load_gtfs, write_schedule  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description="Build the schedule of a recorded day.")
    parser.add_argument("--day", required=True)
    parser.add_argument("--gtfs", type=Path, default=ROOT / "data" / "gtfs" / "download" / "fomento_transit.zip")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    schedule = build_schedule(load_gtfs(args.gtfs))
    if args.day not in schedule.days:
        print(f"The downloaded schedule does not have {args.day}.", file=sys.stderr)
        return 1
    day = schedule.days[args.day]
    write_schedule(schedule, {args.day: day}, args.out, generated_at=day["baseUtc"])
    print(f"Schedule of {args.day}: {len(day['trips'])} trips")
    return 0


if __name__ == "__main__":
    sys.exit(main())

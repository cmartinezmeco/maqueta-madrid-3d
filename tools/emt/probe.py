"""Probe the EMT API for a few lines: how many stops must be queried to see every bus.

For each direction of each line it queries the arrivals of every stop once,
saves the raw responses under data/emt/ (outside git) and prints a summary.

Usage: python3 tools/emt/probe.py 27 34
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

from emt import EmtClient, buses_by_stop, greedy_cover, lines_within_quota, load_env, parse_arrivals

REPO = Path(__file__).resolve().parents[2]
SAFETY = 2  # buses move while the sweep runs; fixed stops need room to spare


def probe_line(client: EmtClient, line: str, out: Path, stamp: str) -> list[dict]:
    results = []
    for direction in (1, 2):
        stops = client.line_stops(line, direction)
        sweep = {}
        for stop in stops:
            sweep[str(stop["stop"])] = client.arrivals(str(stop["stop"]), line)
        (out / f"sweep-line{line}-dir{direction}-{stamp}.json").write_text(json.dumps(sweep, ensure_ascii=False))
        seen = buses_by_stop(sweep)
        buses = set().union(*seen.values()) if seen else set()
        with_position = {(r["line"], r["bus"]) for b in sweep.values() for r in parse_arrivals(b) if r["lat"] is not None}
        cover = greedy_cover(seen)
        results.append({
            "line": line, "direction": direction, "stops": len(stops), "buses": len(buses),
            "with_position": len(with_position), "cover": len(cover), "fixed_estimate": SAFETY * len(cover),
        })
    return results


def main(lines: list[str]) -> None:
    client = EmtClient(load_env(REPO / ".env"))
    client.login()
    if client.app_login_code:
        print(f"App credentials rejected (code {client.app_login_code}); using the account quota")
    start_counter = client.api_counter
    out = REPO / "data" / "emt"
    out.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime())
    rows = [r for line in lines for r in probe_line(client, line, out, stamp)]
    for r in rows:
        print(f"line {r['line']} dir {r['direction']}: {r['stops']} stops, {r['buses']} buses "
              f"({r['with_position']} with position), cover {r['cover']} stops, fixed estimate {r['fixed_estimate']}")
    per_line = max(1, round(sum(r["fixed_estimate"] for r in rows) / len(lines)))
    quota = start_counter.get("dailyUse") or 0
    print(f"Calls per line and snapshot (both directions, estimate): {per_line}")
    for interval in (60, 120, 300):
        print(f"  quota {quota}/day, one snapshot every {interval} s -> {lines_within_quota(quota, per_line, interval)} lines")
    client.login()
    print(f"API counter: {start_counter.get('current')} -> {client.api_counter.get('current')} of {quota}")


if __name__ == "__main__":
    main(sys.argv[1:] or ["27"])

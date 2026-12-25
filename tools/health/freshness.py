"""Ingestion and freshness of a whole day, from the log in D1 (RNF-4 and the closing criteria of the v1).

The log keeps when each round ran and the time of the data it saved, so what a
visitor would have received at any moment can be worked out afterwards, without
a computer asking for 24 h. The log only lasts 8 days.

RNF-4: checking every 5 min, the positions are under 60 s old in 95 % of the
checks in which Renfe was publishing normally. An old one is Renfe's when every
round since the last good one ran and got an error or the same data again.

Usage (needs wrangler logged in; it only reads):
    python3 tools/health/freshness.py --day 2026-12-26
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from bisect import bisect_right
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SLOT_S = 20
CHECK_EVERY_S = 300
FRESH_S = 60
MIN_FRESH_SHARE = 0.95
MIN_DONE_SHARE = 0.99
# From the start of a round until its data can be read, with margin.
SAVED_AFTER_S = 3
# A round that starts this late has been missed.
LATE_S = 15


@dataclass(frozen=True)
class Round:
    at: float  # Unix seconds
    outcome: str
    source_ts: int | None


@dataclass(frozen=True)
class Check:
    at: float
    age: float | None
    renfe: bool  # old because Renfe was not publishing


def check_at(rounds: list[Round], at: float) -> Check:
    """What a visitor would have received at a moment. `rounds` in order."""
    seen = rounds[: bisect_right([r.at for r in rounds], at - SAVED_AFTER_S)]
    last = next((i for i in range(len(seen) - 1, -1, -1) if seen[i].outcome == "ok"), None)
    if last is None:
        return Check(at, None, False)
    age = at - seen[last].source_ts
    since = seen[last + 1 :]
    moments = [seen[last].at, *(r.at for r in since), at - SAVED_AFTER_S]
    on_time = all(b - a <= SLOT_S + LATE_S for a, b in zip(moments, moments[1:]))
    renfe = age >= FRESH_S and on_time and bool(since) and all(r.outcome in ("renfe_error", "unchanged") for r in since)
    return Check(at, age, renfe)


def checks(rounds: list[Round], start: float, end: float) -> list[Check]:
    count = int((end - start) // CHECK_EVERY_S)
    return [check_at(rounds, start + i * CHECK_EVERY_S) for i in range(count)]


def fresh_share(results: list[Check]) -> float:
    """Among the checks in which Renfe was publishing normally."""
    normal = [c for c in results if not c.renfe]
    return sum(c.age is not None and c.age < FRESH_S for c in normal) / len(normal) if normal else 0.0


def query(sql: str) -> list[dict]:
    out = subprocess.run(
        ["npx", "wrangler", "d1", "execute", "maqueta", "--remote", "--json", "--command", sql],
        cwd=ROOT / "workers" / "ingest", capture_output=True, text=True, check=True,
    ).stdout
    return json.loads(out)[0]["results"]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--day", required=True, help="UTC day, for example 2026-12-26")
    args = parser.parse_args()
    start = datetime.fromisoformat(args.day).replace(tzinfo=timezone.utc)
    end = min(start + timedelta(days=1), datetime.now(timezone.utc))
    complete = end == start + timedelta(days=1)
    since, until = start.timestamp(), end.timestamp()
    rows = query(
        "SELECT attempted_at_ms, positions_outcome, positions_source_ts, trips_outcome, alerts_outcome FROM ingest_log "
        f"WHERE attempted_at_ms >= {int((since - 600) * 1000)} AND attempted_at_ms < {int(until * 1000)} ORDER BY attempted_at_ms"
    )
    rounds = [Round(r["attempted_at_ms"] / 1000, r["positions_outcome"], r["positions_source_ts"]) for r in rows]
    inside = [r for r in rows if r["attempted_at_ms"] >= since * 1000]
    feeds = ("positions", "trips", "alerts")
    expected = int((until - since) // SLOT_S)
    own = sum(any(r[f"{feed}_outcome"] == "own_error" for feed in feeds) for r in inside)
    results = checks(rounds, since, until)
    ages = sorted(c.age for c in results if c.age is not None)
    share = fresh_share(results)

    print(f"{start:%d/%m/%Y %H:%M} to {end:%d/%m/%Y %H:%M} UTC{'' if complete else ' (NOT a whole day yet)'}")
    print(f"Attempts: {len(inside)} of {expected} ({len(inside) / expected:.2%}), {own} own failures")
    for feed in feeds:
        counts: dict[str, int] = {}
        for row in inside:
            counts[row[f"{feed}_outcome"]] = counts.get(row[f"{feed}_outcome"], 0) + 1
        print(f"  {feed}: {counts}")
    print(
        f"Freshness: {len(results)} checks, {share:.1%} under {FRESH_S} s, "
        f"{sum(c.renfe for c in results)} left out because Renfe was not publishing"
    )
    if ages:
        print(f"Age: median {ages[len(ages) // 2]:.0f} s, p95 {ages[int(len(ages) * 0.95)]:.0f} s, max {ages[-1]:.0f} s")
    for old in (c for c in results if c.age is None or c.age >= FRESH_S):
        moment = datetime.fromtimestamp(old.at, timezone.utc)
        print(f"  {moment:%H:%M} UTC: {'no data' if old.age is None else f'{old.age:.0f} s'}{' (Renfe)' if old.renfe else ''}")
    good = complete and len(inside) >= MIN_DONE_SHARE * expected and own == 0 and share >= MIN_FRESH_SHARE
    print("The day meets the criteria." if good else "The day does not meet the criteria, or is not over.")
    return 0 if good else 1


if __name__ == "__main__":
    sys.exit(main())

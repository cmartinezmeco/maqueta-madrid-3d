"""Unattended capture of the Renfe GTFS-RT feeds (Cercanías, whole country).

Every cycle downloads the three feeds, stores each new response untouched and
appends one line per attempt to data/capture/log.jsonl. Stop it with Ctrl+C and
start it again whenever you like: it carries on without overwriting anything.

Usage:
    python3 tools/capture/capture.py [--interval 15] [--root data/capture]
"""

from __future__ import annotations

import argparse
import hashlib
import shutil
import signal
import sys
import threading
import time
import urllib.error
import urllib.request
from collections import Counter
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import IO, Callable

from pbheader import read_header_timestamp
from store import (
    append_log,
    classify_result,
    estimate_daily_bytes,
    load_log_state,
    open_log,
    should_stop_for_disk,
    snapshot_path,
    write_atomic,
)

FEEDS = {
    "vehicle_positions": "https://gtfsrt.renfe.com/vehicle_positions.pb",
    "trip_updates": "https://gtfsrt.renfe.com/trip_updates.pb",
    "alerts": "https://gtfsrt.renfe.com/alerts.pb",
}
USER_AGENT = "maqueta-madrid-3d-capture/0.1"
REQUEST_TIMEOUT_S = 10
MAX_BODY_BYTES = 20 * 1024 * 1024
LOG_VERSION = 1
GB = 1024**3
REPO_ROOT = Path(__file__).resolve().parents[2]


@dataclass(frozen=True)
class FetchResult:
    status: int | None
    body: bytes
    error: str | None
    duration_ms: float


def fetch_url(url: str) -> FetchResult:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    start = time.perf_counter()
    try:
        with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT_S) as response:
            body = response.read(MAX_BODY_BYTES + 1)
            status = response.status
        error = "body too large" if len(body) > MAX_BODY_BYTES else None
        if error:
            body = b""
        return FetchResult(status, body, error, _elapsed_ms(start))
    except urllib.error.HTTPError as exc:
        return FetchResult(exc.code, b"", f"HTTP {exc.code}", _elapsed_ms(start))
    except (urllib.error.URLError, OSError, ValueError) as exc:
        reason = getattr(exc, "reason", exc)
        return FetchResult(None, b"", str(reason), _elapsed_ms(start))


def _elapsed_ms(start: float) -> float:
    return round((time.perf_counter() - start) * 1000, 1)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def _iso(when: datetime) -> str:
    return when.strftime("%Y-%m-%dT%H:%M:%SZ")


def run_cycle(
    feeds: dict[str, str],
    fetch: Callable[[str], FetchResult],
    root: Path,
    log: IO[str],
    last_hash: dict[str, str],
    now: Callable[[], datetime] = _utc_now,
    stats: Counter | None = None,
) -> int:
    """Download every feed once, store new content and log each attempt.

    Returns the number of bytes written to disk in this cycle.
    """
    stored_bytes = 0
    for feed, url in feeds.items():
        started_at = now()
        result = fetch(url)
        header_ts = read_header_timestamp(result.body) if result.body else None
        outcome = classify_result(result.status, len(result.body), header_ts, result.error)

        sha256 = changed = path = None
        if outcome == "ok":
            sha256 = hashlib.sha256(result.body).hexdigest()
            changed = sha256 != last_hash.get(feed)
            if changed:
                target = snapshot_path(root, feed, started_at)
                write_atomic(target, result.body)
                last_hash[feed] = sha256
                stored_bytes += len(result.body)
                path = str(target.relative_to(root))

        append_log(
            log,
            {
                "feed": feed,
                "started_at": _iso(started_at),
                "duration_ms": result.duration_ms,
                "result": outcome,
                "status": result.status,
                "bytes": len(result.body),
                "header_ts": header_ts,
                "sha256": sha256,
                "changed": changed,
                "path": path,
                "error": result.error,
            },
        )
        if stats is not None:
            key = "failed" if outcome != "ok" else ("new" if changed else "unchanged")
            stats[key] += 1
            stats["downloaded_bytes"] += len(result.body)
    return stored_bytes


def _say(message: str) -> None:
    # The terminal may be gone (window closed); the log on disk is what matters.
    try:
        stamp = datetime.now().strftime("%H:%M:%S")
        print(f"[{stamp}] {message}", flush=True)
    except OSError:
        pass


def _human(n: float) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return f"{n:.0f} {unit}" if unit == "B" else f"{n:.1f} {unit}"
        n /= 1024
    return f"{n:.1f} GB"


def _existing_bytes(root: Path) -> int:
    return sum(p.stat().st_size for p in root.rglob("*.pb"))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--root", type=Path, default=REPO_ROOT / "data" / "capture")
    parser.add_argument("--interval", type=float, default=15.0, help="seconds between cycles")
    parser.add_argument("--summary-every", type=float, default=600.0, help="seconds")
    parser.add_argument("--min-free-gb", type=float, default=2.0)
    args = parser.parse_args(argv)

    root: Path = args.root
    root.mkdir(parents=True, exist_ok=True)
    log_path = root / "log.jsonl"
    min_free = int(args.min_free_gb * GB)

    free = shutil.disk_usage(root).free
    if should_stop_for_disk(free, min_free):
        _say(f"Not enough free disk ({_human(free)}); need at least {_human(min_free)}.")
        return 1

    stop = threading.Event()
    stop_reason = {"value": "unknown"}

    def handle_signal(signum, _frame):
        if stop.is_set():
            raise KeyboardInterrupt  # second Ctrl+C: leave right away
        stop_reason["value"] = signal.Signals(signum).name
        _say("Stopping after the current cycle...")
        stop.set()

    for sig in (signal.SIGINT, signal.SIGTERM, getattr(signal, "SIGHUP", None)):
        if sig is not None:
            signal.signal(sig, handle_signal)

    last_hash = load_log_state(log_path)
    stats: Counter = Counter()
    stored_total = _existing_bytes(root)
    cycle_downloads: list[int] = []
    cycles = 0

    with open_log(log_path) as log:
        append_log(log, {"event": "start", "at": _iso(_utc_now()), "interval_s": args.interval, "log_version": LOG_VERSION})
        _say(f"Capturing {len(FEEDS)} feeds every {args.interval:g} s into {root}")
        _say(f"Already on disk: {_human(stored_total)}. Press Ctrl+C to stop.")

        next_tick = time.monotonic()
        last_summary = time.monotonic()
        while not stop.is_set():
            before = stats["downloaded_bytes"]
            stored_total += run_cycle(FEEDS, fetch_url, root, log, last_hash, stats=stats)
            cycles += 1
            cycle_downloads.append(stats["downloaded_bytes"] - before)

            if cycles == 3:
                daily = estimate_daily_bytes(cycle_downloads, args.interval)
                free = shutil.disk_usage(root).free
                _say(f"Estimated disk per full day: up to {_human(daily)} (free: {_human(free)}).")
                if daily > free - min_free:
                    _say("WARNING: free disk may not last a full day of capture.")

            free = shutil.disk_usage(root).free
            if should_stop_for_disk(free, min_free):
                stop_reason["value"] = "low_disk"
                _say(f"Free disk below {_human(min_free)}; stopping.")
                break

            if time.monotonic() - last_summary >= args.summary_every:
                last_summary = time.monotonic()
                _say(
                    f"new {stats['new']} · unchanged {stats['unchanged']} · "
                    f"failed {stats['failed']} · on disk {_human(stored_total)}"
                )

            # Fixed cadence; after a suspension or a slow cycle, just carry on (no catch-up).
            next_tick += args.interval
            delay = next_tick - time.monotonic()
            if delay < 0:
                next_tick = time.monotonic()
                delay = 0
            stop.wait(delay)

        append_log(log, {"event": "stop", "at": _iso(_utc_now()), "reason": stop_reason["value"]})

    _say(
        f"Stopped. new {stats['new']} · unchanged {stats['unchanged']} · "
        f"failed {stats['failed']} · on disk {_human(stored_total)}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())

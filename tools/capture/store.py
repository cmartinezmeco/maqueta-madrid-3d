"""Storage helpers for the capture: file layout, atomic writes and the attempt log."""

from __future__ import annotations

import json
import os
from datetime import datetime, timedelta
from pathlib import Path
from typing import IO

SECONDS_PER_DAY = 86_400


def snapshot_path(root: Path, feed: str, fetched_at: datetime) -> Path:
    """Where a snapshot is stored: <root>/YYYY-MM-DD/HH/<feed>-<UTC stamp>.pb (UTC)."""
    if fetched_at.utcoffset() != timedelta(0):
        raise ValueError("fetched_at must be an aware UTC datetime")
    return (
        root
        / fetched_at.strftime("%Y-%m-%d")
        / fetched_at.strftime("%H")
        / f"{feed}-{fetched_at.strftime('%Y%m%dT%H%M%SZ')}.pb"
    )


def classify_result(
    status: int | None, body_len: int, header_ts: int | None, error: str | None
) -> str:
    """Outcome of one download: ok, network_error, server_error, empty or unreadable."""
    if status is None:
        return "network_error"
    if status >= 400:
        return "server_error"
    if body_len == 0:
        return "empty"
    if header_ts is None:
        return "unreadable"
    return "ok"


def estimate_daily_bytes(cycle_bytes: list[int], interval_s: float) -> int:
    """Disk needed for a full day, assuming every cycle stores as much as the average one."""
    if not cycle_bytes:
        return 0
    average = sum(cycle_bytes) / len(cycle_bytes)
    return round(average * SECONDS_PER_DAY / interval_s)


def should_stop_for_disk(free_bytes: int, threshold_bytes: int) -> bool:
    return free_bytes < threshold_bytes


def write_atomic(path: Path, data: bytes) -> None:
    """Write to a temporary file and rename it, so a crash never leaves half a file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    with open(tmp, "wb") as fh:
        fh.write(data)
        fh.flush()
        os.fsync(fh.fileno())
    os.replace(tmp, path)


def open_log(path: Path) -> IO[str]:
    """Open the JSON Lines log for appending, sealing off a half-written last line."""
    path.parent.mkdir(parents=True, exist_ok=True)
    needs_newline = False
    if path.exists() and path.stat().st_size > 0:
        with open(path, "rb") as fh:
            fh.seek(-1, os.SEEK_END)
            needs_newline = fh.read(1) != b"\n"
    log = open(path, "a", encoding="utf-8")
    if needs_newline:
        log.write("\n")
        log.flush()
    return log


def append_log(log: IO[str], record: dict) -> None:
    log.write(json.dumps(record, separators=(",", ":")) + "\n")
    log.flush()
    os.fsync(log.fileno())


def load_log_state(path: Path) -> dict[str, str]:
    """Last stored content hash per feed, skipping lines that cannot be parsed."""
    last_hash: dict[str, str] = {}
    if not path.exists():
        return last_hash
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            try:
                record = json.loads(line)
            except json.JSONDecodeError:
                continue
            if record.get("result") == "ok" and record.get("sha256"):
                last_hash[record["feed"]] = record["sha256"]
    return last_hash

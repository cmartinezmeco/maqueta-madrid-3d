"""Builds the analysis tables from a capture folder, with a small on-disk cache.

Decoding every stored snapshot takes a while, so the tables are cached as
Parquet next to a note of the log size they were built from; a longer log
rebuilds them.
"""

from __future__ import annotations

import gzip
import json
from pathlib import Path

import polars as pl

from analysis.feeds import decode, is_madrid, madrid_bytes, position_rows
from analysis.metrics import load_log

TABLES = ("positions", "snapshots", "files")


def _build(root: Path, attempts: pl.DataFrame) -> dict[str, pl.DataFrame]:
    positions, snapshots, files = [], [], []
    stored = attempts.filter(pl.col("changed") & pl.col("path").is_not_null()).sort("started_at")
    for row in stored.iter_rows(named=True):
        data = (root / row["path"]).read_bytes()
        message = decode(data)
        files.append({
            "feed": row["feed"],
            "started_at": row["started_at"],
            "header_ts": message.header.timestamp or None,
            "bytes": len(data),
            "gzip_bytes": len(gzip.compress(data, 6)),
            "madrid_bytes": madrid_bytes(message),
        })
        if row["feed"] == "vehicle_positions":
            rows = position_rows(message)
            positions.extend(rows)
            snapshots.append({
                "header_ts": message.header.timestamp or None,
                "entities": len(rows),
                "madrid_count": sum(1 for r in rows if is_madrid(r["trip_id"])),
            })
    return {
        "positions": pl.DataFrame(positions, infer_schema_length=None),
        "snapshots": pl.DataFrame(snapshots).unique("header_ts", keep="first").sort("header_ts"),
        "files": pl.DataFrame(files),
    }


def build_tables(root: Path, cache_dir: Path) -> dict[str, pl.DataFrame]:
    root, cache_dir = Path(root), Path(cache_dir)
    log_path = root / "log.jsonl"
    attempts, events = load_log(log_path)
    stamp = {"log_bytes": log_path.stat().st_size}
    note = cache_dir / "cache.json"
    if note.exists() and json.loads(note.read_text()) == stamp and all(
        (cache_dir / f"{name}.parquet").exists() for name in TABLES
    ):
        tables = {name: pl.read_parquet(cache_dir / f"{name}.parquet") for name in TABLES}
    else:
        tables = _build(root, attempts)
        cache_dir.mkdir(parents=True, exist_ok=True)
        for name, df in tables.items():
            df.write_parquet(cache_dir / f"{name}.parquet")
        note.write_text(json.dumps(stamp))
    return {"attempts": attempts, "events": events, **tables}

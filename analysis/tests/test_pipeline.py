import json
import shutil
from pathlib import Path

from analysis.pipeline import build_tables

FIXTURES = Path(__file__).resolve().parents[2] / "test" / "fixtures" / "renfe"
FILES = {
    "vehicle_positions": "vehicle_positions-20261109T081808Z.pb",
    "trip_updates": "trip_updates-20261109T082642Z.pb",
    "alerts": "alerts-20261109T082627Z.pb",
}


def make_capture(root: Path) -> None:
    lines = [json.dumps({"event": "start", "at": "2026-11-09T08:18:00Z", "interval_s": 15})]
    for feed, name in FILES.items():
        shutil.copy(FIXTURES / name, root / name)
        lines.append(json.dumps({
            "feed": feed, "started_at": "2026-11-09T08:18:08Z", "duration_ms": 100.0, "result": "ok",
            "status": 200, "bytes": (root / name).stat().st_size, "header_ts": 1794212283, "sha256": "x",
            "changed": True, "path": name, "error": None,
        }))
    (root / "log.jsonl").write_text("\n".join(lines) + "\n")


def test_build_tables_from_a_small_capture(tmp_path):
    make_capture(tmp_path)
    tables = build_tables(tmp_path, tmp_path / "cache")
    assert tables["attempts"].height == 3
    assert tables["positions"].filter("madrid").height == 77
    snapshots = tables["snapshots"]
    assert snapshots.height == 1
    assert snapshots["madrid_count"][0] == 77
    files = tables["files"]
    assert set(files["feed"]) == set(FILES)
    assert (files["madrid_bytes"] < files["bytes"]).all()
    assert (files["gzip_bytes"] < files["bytes"]).all()


def test_cache_is_reused_and_refreshed(tmp_path):
    make_capture(tmp_path)
    first = build_tables(tmp_path, tmp_path / "cache")
    cached = list((tmp_path / "cache").glob("*.parquet"))
    assert cached
    second = build_tables(tmp_path, tmp_path / "cache")
    assert second["positions"].height == first["positions"].height


def test_exclude_windows_drops_rows_on_either_time_column():
    from datetime import datetime, timezone
    from zoneinfo import ZoneInfo

    import polars as pl

    from analysis.pipeline import exclude_windows

    utc = timezone.utc
    start, end = datetime(2026, 11, 9, 23, 0, tzinfo=utc), datetime(2026, 11, 10, 23, 0, tzinfo=utc)
    stamps = [datetime(2026, 11, 9, 22, 59, 59, tzinfo=utc), start, datetime(2026, 11, 10, 12, 0, tzinfo=utc), end]
    tables = {
        "attempts": pl.DataFrame({"started_at": stamps}),
        "snapshots": pl.DataFrame({"header_ts": [int(s.timestamp()) for s in stamps]}),
        "events": pl.DataFrame({"at": ["2026-11-10T08:00:00Z"]}),
    }
    kept = exclude_windows(tables, [(start, end)])
    assert kept["attempts"]["started_at"].to_list() == [stamps[0], end]
    assert kept["snapshots"]["header_ts"].to_list() == [int(stamps[0].timestamp()), int(end.timestamp())]
    assert kept["events"].height == 1
    # Windows given in Madrid time match the same instants as in UTC.
    madrid = ZoneInfo("Europe/Madrid")
    local = exclude_windows(tables, [(start.astimezone(madrid), end.astimezone(madrid))])
    assert local["attempts"].equals(kept["attempts"])

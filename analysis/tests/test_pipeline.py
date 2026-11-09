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

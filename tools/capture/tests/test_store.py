import json
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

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

GB = 1024**3


class SnapshotPathTest(unittest.TestCase):
    def test_layout_uses_utc_day_and_hour(self):
        when = datetime(2026, 11, 9, 23, 59, 58, tzinfo=timezone.utc)
        path = snapshot_path(Path("/data"), "vehicle_positions", when)
        self.assertEqual(
            path, Path("/data/2026-11-09/23/vehicle_positions-20261109T235958Z.pb")
        )

    def test_day_change_goes_to_new_folder(self):
        when = datetime(2026, 11, 10, 0, 0, 3, tzinfo=timezone.utc)
        path = snapshot_path(Path("/data"), "alerts", when)
        self.assertEqual(path, Path("/data/2026-11-10/00/alerts-20261110T000003Z.pb"))

    def test_rejects_naive_datetimes(self):
        with self.assertRaises(ValueError):
            snapshot_path(Path("/data"), "alerts", datetime(2026, 11, 9, 10, 0, 0))


class ClassifyResultTest(unittest.TestCase):
    def test_network_error(self):
        self.assertEqual(classify_result(None, 0, None, "timed out"), "network_error")

    def test_server_error(self):
        self.assertEqual(classify_result(503, 120, None, None), "server_error")
        self.assertEqual(classify_result(404, 0, None, None), "server_error")

    def test_empty_body(self):
        self.assertEqual(classify_result(200, 0, None, None), "empty")

    def test_unreadable_body(self):
        self.assertEqual(classify_result(200, 500, None, None), "unreadable")

    def test_ok(self):
        self.assertEqual(classify_result(200, 33703, 1794212283, None), "ok")


class EstimateTest(unittest.TestCase):
    def test_daily_estimate_from_cycle_sizes(self):
        # Three cycles of 100 KB every 15 s -> 5760 cycles a day.
        self.assertEqual(
            estimate_daily_bytes([100_000, 100_000, 100_000], 15), 576_000_000
        )

    def test_no_data_yet(self):
        self.assertEqual(estimate_daily_bytes([], 15), 0)

    def test_disk_threshold(self):
        self.assertTrue(should_stop_for_disk(1 * GB, 2 * GB))
        self.assertFalse(should_stop_for_disk(2 * GB, 2 * GB))
        self.assertFalse(should_stop_for_disk(50 * GB, 2 * GB))


class FilesTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_write_atomic_creates_folders_and_leaves_no_temp_file(self):
        target = self.root / "2026-11-09" / "08" / "alerts-x.pb"
        write_atomic(target, b"abc")
        self.assertEqual(target.read_bytes(), b"abc")
        self.assertEqual(list(target.parent.iterdir()), [target])

    def test_log_state_recovers_last_hash_per_feed(self):
        log_path = self.root / "log.jsonl"
        with open_log(log_path) as log:
            append_log(log, {"feed": "alerts", "result": "ok", "sha256": "a1"})
            append_log(log, {"feed": "trip_updates", "result": "ok", "sha256": "t1"})
            append_log(log, {"feed": "alerts", "result": "network_error"})
            append_log(log, {"feed": "alerts", "result": "ok", "sha256": "a2"})
            append_log(log, {"event": "stop"})
        state = load_log_state(log_path)
        self.assertEqual(state, {"alerts": "a2", "trip_updates": "t1"})

    def test_log_state_of_missing_file_is_empty(self):
        self.assertEqual(load_log_state(self.root / "nope.jsonl"), {})

    def test_corrupt_last_line_is_ignored_and_not_glued_to_next_record(self):
        log_path = self.root / "log.jsonl"
        log_path.write_text(
            json.dumps({"feed": "alerts", "result": "ok", "sha256": "a1"})
            + "\n"
            + '{"feed": "alerts", "result": "ok", "sha2'
        )
        self.assertEqual(load_log_state(log_path), {"alerts": "a1"})

        with open_log(log_path) as log:
            append_log(log, {"feed": "alerts", "result": "ok", "sha256": "a3"})

        lines = log_path.read_text().splitlines()
        self.assertEqual(len(lines), 3)
        self.assertEqual(json.loads(lines[2])["sha256"], "a3")
        self.assertEqual(load_log_state(log_path), {"alerts": "a3"})


if __name__ == "__main__":
    unittest.main()

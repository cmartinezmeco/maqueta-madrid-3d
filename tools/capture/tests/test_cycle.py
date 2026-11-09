import json
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

from capture import FetchResult, run_cycle
from store import open_log

FIXTURE = (
    Path(__file__).resolve().parents[3]
    / "test"
    / "fixtures"
    / "renfe"
    / "vehicle_positions-20261109T081808Z.pb"
)
FEEDS = {"vehicle_positions": "https://example.invalid/vp.pb"}


class FakeFetcher:
    def __init__(self, results):
        self.results = list(results)

    def __call__(self, url):
        return self.results.pop(0)


class RunCycleTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.body = FIXTURE.read_bytes()
        self.when = datetime(2026, 11, 9, 8, 18, 8, tzinfo=timezone.utc)

    def tearDown(self):
        self.tmp.cleanup()

    def records(self):
        lines = (self.root / "log.jsonl").read_text().splitlines()
        return [json.loads(line) for line in lines]

    def run_cycles(self, fetch, count, last_hash=None):
        last_hash = {} if last_hash is None else last_hash
        with open_log(self.root / "log.jsonl") as log:
            for i in range(count):
                run_cycle(
                    FEEDS,
                    fetch,
                    self.root,
                    log,
                    last_hash,
                    now=lambda i=i: self.when.replace(second=8 + i),
                )
        return last_hash

    def test_stores_new_content_and_marks_repeats_as_unchanged(self):
        ok = FetchResult(200, self.body, None, 120.0)
        self.run_cycles(FakeFetcher([ok, ok]), 2)

        first, second = self.records()
        self.assertEqual(first["result"], "ok")
        self.assertTrue(first["changed"])
        self.assertEqual(first["header_ts"], 1794212283)
        self.assertEqual(first["bytes"], len(self.body))
        self.assertEqual(first["started_at"], "2026-11-09T08:18:08Z")
        self.assertTrue((self.root / first["path"]).exists())

        self.assertEqual(second["result"], "ok")
        self.assertFalse(second["changed"])
        self.assertIsNone(second["path"])
        stored = list(self.root.rglob("*.pb"))
        self.assertEqual(len(stored), 1)

    def test_failure_is_logged_and_next_cycle_still_runs(self):
        fetch = FakeFetcher(
            [
                FetchResult(None, b"", "timed out", 10000.0),
                FetchResult(503, b"busy", None, 80.0),
                FetchResult(200, self.body, None, 120.0),
            ]
        )
        self.run_cycles(fetch, 3)
        results = [r["result"] for r in self.records()]
        self.assertEqual(results, ["network_error", "server_error", "ok"])
        self.assertEqual(self.records()[0]["error"], "timed out")

    def test_remembered_hash_after_restart_avoids_duplicate(self):
        ok = FetchResult(200, self.body, None, 120.0)
        last_hash = self.run_cycles(FakeFetcher([ok]), 1)
        # Simulate a restart: new process, state recovered from the log.
        self.run_cycles(FakeFetcher([ok]), 1, last_hash=dict(last_hash))
        self.assertEqual([r["changed"] for r in self.records()], [True, False])

    def test_returns_bytes_stored_in_cycle(self):
        ok = FetchResult(200, self.body, None, 120.0)
        last_hash = {}
        with open_log(self.root / "log.jsonl") as log:
            stored = run_cycle(FEEDS, FakeFetcher([ok]), self.root, log, last_hash, lambda: self.when)
            again = run_cycle(FEEDS, FakeFetcher([ok]), self.root, log, last_hash, lambda: self.when)
        self.assertEqual(stored, len(self.body))
        self.assertEqual(again, 0)


if __name__ == "__main__":
    unittest.main()
